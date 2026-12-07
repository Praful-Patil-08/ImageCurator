import assert from 'node:assert/strict'
import { test } from 'node:test'
import { batchedCreatorImporter, mkbhdChannelId as channelId, cutoff, discovery, importCreator, searchCreators } from '../supabase/functions/_shared/youtube.ts'

test('imports public MKBHD uploads across pages and rechecks publication date', async () => {
  const now = new Date('2026-12-07T12:00:00Z')
  const recent = '2025-01-02T10:00:00Z'
  const old = '2024-12-01T10:00:00Z'
  const calls = []
  const entry = (videoId, videoPublishedAt) => ({ contentDetails: { videoId, videoPublishedAt } })
  const video = (id, privacyStatus, publishedAt, owner = channelId) => ({
    id,
    snippet: {
      title: id, publishedAt, channelId: owner, channelTitle: 'Creator', categoryId: '28',
      thumbnails: { high: { url: 'https://i.ytimg.com/high', width: 480 }, maxres: { url: 'https://i.ytimg.com/max', width: 1280 } },
    },
    status: { privacyStatus },
  })
  const mock = async (input, request) => {
    const url = new URL(input)
    assert.doesNotMatch(input, /secret-value/)
    assert.equal(request.headers['x-goog-api-key'], 'secret-value')
    calls.push(url.pathname)
    if (url.pathname.endsWith('/channels')) {
      assert.equal(url.searchParams.get('id'), channelId)
      return Response.json({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'uploads' } } }] })
    }
    if (url.pathname.endsWith('/playlistItems')) {
      return Response.json(url.searchParams.get('pageToken') === 'next'
        ? { items: [entry('keep', recent), entry('private', recent), entry('other', recent)] }
        : { nextPageToken: 'next', items: [entry('keep', recent), entry('old-known', old), entry('old-unknown')] })
    }
    assert.deepEqual(url.searchParams.get('id').split(','), ['keep', 'old-unknown', 'private', 'other'])
    return Response.json({ items: [
      video('keep', 'public', recent), video('old-unknown', 'public', old),
      video('private', 'private', recent), video('other', 'public', recent, 'other-channel'),
    ] })
  }
  const result = await importCreator('secret-value', mock, now)
  assert.equal(calls.length, 4)
  assert.deepEqual(result.queue, [{ id: 'youtube:keep', title: 'keep', publishedAt: recent,
    url: 'https://i.ytimg.com/max', smallUrl: 'https://i.ytimg.com/high', channelId,
    channelTitle: 'Creator', categoryId: '28', fetchedAt: now.toISOString(), format: 'unknown' }])
  assert.equal(result.unavailable, 3)
  assert.equal(cutoff(new Date('2024-02-29T12:00:00Z')), '2022-02-28T12:00:00.000Z')
})

test('creator names search channels and exact handles use channel lookup', async () => {
  const byName = await searchCreators('key', 'Creator name', async input => {
    const url = new URL(input)
    assert.equal(url.searchParams.get('type'), 'channel')
    assert.equal(url.searchParams.get('q'), 'Creator name')
    return Response.json({ items: [{ id: { channelId }, snippet: { channelTitle: 'Creator name' } }] })
  })
  const byHandle = await searchCreators('key', '@creator', async input => {
    const url = new URL(input)
    assert.equal(url.searchParams.get('forHandle'), '@creator')
    return Response.json({ items: [{ id: channelId, snippet: { title: 'Creator name', customUrl: '@creator' } }] })
  })
  assert.equal(byName[0].id, byHandle[0].id)
  assert.equal(byHandle[0].handle, '@creator')
})

test('a four-year import includes older public uploads and uses an inclusive cutoff', async () => {
  const now = new Date('2026-12-07T12:00:00Z')
  const uploads = [
    { id: 'new', date: '2026-12-07T12:00:00Z' },
    { id: 'boundary', date: '2022-12-07T12:00:00Z' },
    { id: 'too-old', date: '2022-12-07T11:59:59.000Z' },
  ]
  const mock = async input => {
    const url = new URL(input)
    if (url.pathname.endsWith('/channels')) {
      return Response.json({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'uploads' } } }] })
    }
    if (url.pathname.endsWith('/playlistItems')) {
      return Response.json({ items: uploads.map(({ id, date }) => ({
        contentDetails: { videoId: id, videoPublishedAt: date },
      })) })
    }
    const ids = url.searchParams.get('id').split(',')
    return Response.json({ items: uploads.filter(({ id }) => ids.includes(id)).map(({ id, date }) => ({
      id, status: { privacyStatus: 'public' }, snippet: {
        channelId, title: id, publishedAt: date, thumbnails: { high: { url: 'https://i.ytimg.com/high', width: 480 } },
      },
    })) })
  }
  const short = await importCreator('key', mock, now, channelId)
  const long = await importCreator('key', mock, now, channelId, 4)
  assert.deepEqual(short.queue.map(item => item.id), ['youtube:new'])
  assert.deepEqual(long.queue.map(item => item.id), ['youtube:new', 'youtube:boundary'])
  assert.equal(long.publishedFrom, '2022-12-07T12:00:00.000Z')
  assert.throws(() => discovery('key')('import', channelId, '6'), /one to five years/)
})

test('missing credentials and rejected requests produce actionable errors', async () => {
  await assert.rejects(importCreator(''), /YOUTUBE_API_KEY/)
  await assert.rejects(importCreator('test', async () => new Response('', { status: 403 })), /refused/)
})

test('five-item batches reuse the first metadata page and continue on demand', async () => {
  const pages = []
  let details = 0
  const publishedAt = '2026-01-02T10:00:00Z'
  const lookup = async input => {
    const url = new URL(input)
    if (url.pathname.endsWith('/channels')) {
      return Response.json({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'uploads' } } }] })
    }
    if (url.pathname.endsWith('/playlistItems')) {
      const token = url.searchParams.get('pageToken')
      pages.push(token)
      const ids = token ? ['v8', 'v9', 'v10', 'v11'] : ['v0', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7']
      return Response.json({ ...(!token && { nextPageToken: 'next' }), items: ids.map(videoId =>
        ({ contentDetails: { videoId, videoPublishedAt: publishedAt } })) })
    }
    details++
    return Response.json({ items: url.searchParams.get('id').split(',').map(id => ({
      id, status: { privacyStatus: 'public' },
      snippet: { channelId, title: id, publishedAt, categoryId: id === 'v0' ? '10' : '28',
        thumbnails: { high: { width: 480, url: 'https://i.ytimg.com/high' } } },
    })) })
  }
  const load = batchedCreatorImporter('key', lookup, () => new Date('2026-12-07T12:00:00Z'))
  const one = await load(channelId, 2, '28')
  assert.deepEqual(one.queue.map(item => item.title), ['v1', 'v2', 'v3', 'v4', 'v5'])
  assert.deepEqual(pages, [null])
  assert.equal(details, 1)
  const two = await load(channelId, 2, '28', one.nextCursor)
  assert.deepEqual(two.queue.map(item => item.title), ['v6', 'v7', 'v8', 'v9', 'v10'])
  assert.deepEqual(pages, [null, 'next'])
  assert.equal(details, 2)
  const three = await load(channelId, 2, '28', two.nextCursor)
  assert.deepEqual(three.queue.map(item => item.title), ['v11'])
  assert.equal(three.nextCursor, null)
  assert.equal(details, 2)
  await assert.rejects(load(channelId, 2, '28', 'broken cursor'), /queue needs refreshing/)
})

test('video format uses duration, player dimensions, and the dedicated Shorts thumbnail', async () => {
  const landscape = { embedWidth: '1000', embedHeight: '562' }
  const portrait = { embedWidth: '562', embedHeight: '1000' }
  const custom = { url: 'https://i.ytimg.com/portrait.jpg', width: 900, height: 1600 }
  const cases = [
    { id: 'vertical', duration: 'PT1M31S', player: portrait },
    { id: 'landscape', duration: 'PT45S', player: landscape },
    { id: 'custom', duration: 'PT35S', shortsAspectRatio: custom },
    { id: 'long-portrait', duration: 'PT4M', player: portrait },
    { id: 'unclear', duration: 'PT30S' },
    { id: 'earlier-limit', duration: 'PT1M30S', player: portrait, date: '2024-10-01T00:00:00Z' },
  ]
  const lookup = async input => {
    const url = new URL(input)
    if (url.pathname.endsWith('/channels')) {
      return Response.json({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'uploads' } } }] })
    }
    if (url.pathname.endsWith('/playlistItems')) {
      return Response.json({ items: cases.map(video => ({ contentDetails: { videoId: video.id } })) })
    }
    assert.equal(url.searchParams.get('maxWidth'), '1000')
    assert.equal(url.searchParams.get('maxHeight'), '1000')
    return Response.json({ items: cases.map(video => ({
      id: video.id, status: { privacyStatus: 'public' }, contentDetails: { duration: video.duration }, player: video.player,
      snippet: { channelId, title: video.id, categoryId: '28', publishedAt: video.date ?? '2026-01-02T10:00:00Z',
        thumbnails: { high: { width: 480, height: 360, url: 'https://i.ytimg.com/high' },
          ...(video.shortsAspectRatio ? { shortsAspectRatio: video.shortsAspectRatio } : {}) } },
    })) })
  }
  const load = batchedCreatorImporter('key', lookup, () => new Date('2026-12-07T12:00:00Z'))
  const shorts = await load(channelId, 3, '28', undefined, 'shorts')
  assert.deepEqual(shorts.queue.map(item => item.title), ['vertical', 'custom'])
  assert.equal(shorts.queue[1].url, custom.url)
  assert.equal(shorts.queue[1].smallUrl, undefined)
  assert.equal(shorts.format, 'shorts')
  const full = await load(channelId, 3, '', undefined, 'full')
  assert.deepEqual(full.queue.map(item => item.title), ['landscape', 'long-portrait', 'earlier-limit'])
  const all = await load(channelId, 3)
  assert.equal(all.queue.find(item => item.title === 'unclear').format, 'unknown')
  assert.throws(() => discovery('key')('batch', channelId, '3', '', undefined, 'invalid'), /video format/)
})
