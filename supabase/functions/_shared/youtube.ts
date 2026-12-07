import { defaultYears, lookbackYears } from './period.ts'
import type { LookbackYears } from './period.ts'
import { videoFormats } from './video-format.ts'
import type { DetectedVideoFormat, VideoFormat } from './video-format.ts'

export const mkbhdChannelId = 'UCBJycsmduvYEL83R_U4JriQ'
const api = 'https://www.googleapis.com/youtube/v3/'

type Image = { url: string; width?: number; height?: number }
type Video = {
  id: string
  snippet: { title: string; publishedAt: string; channelId: string; channelTitle: string; categoryId: string; thumbnails: Record<string, Image> }
  status: { privacyStatus: string }
  contentDetails?: { duration?: string }
  player?: { embedWidth?: string; embedHeight?: string }
}
type UploadsPage = { nextPageToken?: string; items: { contentDetails: { videoId: string; videoPublishedAt?: string } }[] }
const batchSize = 5

export function cutoff(now: Date, years: LookbackYears = defaultYears) {
  const start = new Date(now)
  const month = start.getUTCMonth()
  start.setUTCFullYear(start.getUTCFullYear() - years)
  if (start.getUTCMonth() !== month) start.setUTCDate(0)
  return start.toISOString()
}

function youtubeGet(key: string, fetcher: typeof fetch) {
  async function get<T>(path: string, params: Record<string, string>): Promise<T> {
    if (!key) throw new Error('Set YOUTUBE_API_KEY in the server environment and restart it.')
    let response
    try {
      response = await fetcher(`${api}${path}?${new URLSearchParams(params)}`, {
        headers: { 'x-goog-api-key': key },
        signal: AbortSignal.timeout(12_000),
      })
    } catch {
      throw new Error('YouTube could not be reached. Try the import again.')
    }
    if (response.status === 400 || response.status === 403) {
      throw new Error('YouTube refused the request. Check that Data API v3 is enabled, the key is valid, and quota is available.')
    }
    if (!response.ok) throw new Error('YouTube could not complete the import. Try again.')
    return response.json()
  }
  return get
}

const channelPattern = /^UC[\w-]{22}$/
type Get = ReturnType<typeof youtubeGet>

async function creatorUploads(get: Get, creator: string) {
  if (!channelPattern.test(creator)) throw new Error('Select a valid YouTube channel.')
  const { items } = await get<{ items: { snippet: { title: string }; contentDetails: { relatedPlaylists: { uploads: string } } }[] }>(
    'channels', { part: 'contentDetails,snippet', id: creator,
      fields: 'items(snippet/title,contentDetails/relatedPlaylists/uploads)' },
  )
  const playlistId = items[0]?.contentDetails.relatedPlaylists.uploads
  if (!playlistId) throw new Error('The creator’s uploads playlist is unavailable.')
  return { playlistId, channel: { id: creator, title: items[0]?.snippet?.title ?? creator } }
}

function uploadsPage(get: Get, playlistId: string, token?: string) {
  return get<UploadsPage>('playlistItems', {
    part: 'contentDetails', playlistId, maxResults: '50',
    fields: 'nextPageToken,items/contentDetails(videoId,videoPublishedAt)',
    ...(token ? { pageToken: token } : {}),
  })
}

function videoDetails(get: Get, ids: string[]) {
  return get<{ items: Video[] }>('videos', {
    part: 'snippet,status,contentDetails,player', id: ids.join(','), maxWidth: '1000', maxHeight: '1000',
    fields: 'items(id,snippet(title,publishedAt,channelId,channelTitle,categoryId,thumbnails),status/privacyStatus,contentDetails/duration,player(embedWidth,embedHeight))',
  })
}

function periodContains(date: string, lower: number, upper: number) {
  const published = Date.parse(date)
  return published >= lower && published <= upper
}

function classifyVideo(video: Video): DetectedVideoFormat {
  if (video.snippet.thumbnails?.shortsAspectRatio?.url) return 'shorts'
  const parts = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(video.contentDetails?.duration ?? '')
  if (!parts) return 'unknown'
  const [, days = '0', hours = '0', minutes = '0', seconds = '0'] = parts
  const duration = Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
  if (duration <= 0) return 'unknown'
  const limit = video.snippet.publishedAt.slice(0, 10) >= '2024-10-15' ? 180 : 60
  if (duration > limit) return 'full'
  const width = Number(video.player?.embedWidth)
  const height = Number(video.player?.embedHeight)
  if (!(width > 0 && height > 0)) return 'unknown'
  return width <= height ? 'shorts' : 'full'
}

function thumbnail(video: Video, creator: string, lower: number, upper: number, fetchedAt: string) {
  const { snippet, status } = video
  if (status.privacyStatus !== 'public' || snippet.channelId !== creator ||
      !periodContains(snippet.publishedAt, lower, upper)) return
  const format = classifyVideo(video)
  const images = Object.values(snippet.thumbnails ?? {})
    .filter(image => image.url.startsWith('https://')).sort((a, b) => (b.width ?? 0) - (a.width ?? 0))
  const portrait = format === 'shorts'
    ? images.filter(candidate => candidate.width && candidate.height && candidate.width < candidate.height) : []
  const variants = portrait.length ? portrait : images
  const custom = format === 'shorts' ? snippet.thumbnails?.shortsAspectRatio : undefined
  const image = custom?.url.startsWith('https://') ? custom :
    variants.find(candidate => (candidate.width ?? 0) <= 1280) ?? variants[0]
  if (!image) return
  return {
    id: `youtube:${video.id}`, title: snippet.title, url: image.url,
    smallUrl: (image === custom ? portrait : variants).find(candidate => (candidate.width ?? 0) <= 480)?.url,
    publishedAt: snippet.publishedAt,
    channelId: creator, channelTitle: snippet.channelTitle, categoryId: snippet.categoryId, fetchedAt, format,
  }
}

export async function searchCreators(key: string, query: string, fetcher = fetch) {
  const get = youtubeGet(key, fetcher)
  const term = query.trim()
  if (!term || term.length > 120) throw new Error('Enter a creator name, handle, or channel ID.')
  if (channelPattern.test(term) || term.startsWith('@')) {
    const { items } = await get<{ items: { id: string; snippet: { title: string; customUrl?: string } }[] }>(
      'channels', { part: 'snippet', ...(term.startsWith('@') ? { forHandle: term } : { id: term }),
        fields: 'items(id,snippet(title,customUrl))' },
    )
    return items.map(item => ({ id: item.id, title: item.snippet.title, handle: item.snippet.customUrl }))
  }
  const { items } = await get<{ items: { id: { channelId: string }; snippet: { channelTitle: string } }[] }>(
    'search', { part: 'snippet', type: 'channel', q: term, maxResults: '12',
      fields: 'items(id/channelId,snippet/channelTitle)' },
  )
  return items.map(item => ({ id: item.id.channelId, title: item.snippet.channelTitle, handle: undefined }))
}

export async function listCategories(key: string, fetcher = fetch) {
  const get = youtubeGet(key, fetcher)
  const { items } = await get<{ items: { id: string; snippet: { title: string; assignable: boolean } }[] }>(
    'videoCategories', { part: 'snippet', regionCode: 'IN', fields: 'items(id,snippet(title,assignable))' },
  )
  return items.filter(item => item.snippet.assignable).map(item => ({ id: item.id, title: item.snippet.title }))
}

export async function importCreator(
  key: string, fetcher = fetch, now = new Date(), creator = mkbhdChannelId, years: LookbackYears = defaultYears,
) {
  const get = youtubeGet(key, fetcher)
  const { playlistId, channel } = await creatorUploads(get, creator)
  const start = cutoff(now, years)
  const end = now.toISOString()
  const lower = Date.parse(start)
  const upper = now.getTime()
  const ids = new Set<string>()
  const visited = new Set<string>()
  let token: string | undefined
  do {
    const page = await uploadsPage(get, playlistId, token)
    for (const { contentDetails: item } of page.items) {
      if (!item.videoPublishedAt || periodContains(item.videoPublishedAt, lower, upper)) ids.add(item.videoId)
    }
    token = page.nextPageToken
    if (token && visited.has(token)) throw new Error('YouTube returned a repeated page. Retry the import.')
    if (token) visited.add(token)
  } while (token)

  const list = [...ids]
  const queue = []
  for (let i = 0; i < list.length; i += 50) {
    const { items } = await videoDetails(get, list.slice(i, i + 50))
    for (const video of items) {
      const preview = thumbnail(video, creator, lower, upper, end)
      if (preview) queue.push(preview)
    }
  }
  queue.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id))
  return { queue, fetchedAt: end, publishedFrom: start, years, unavailable: ids.size - queue.length, channel }
}

type BatchCursor = { asOf: number; page: string; offset: number }

function readCursor(input: string, now: number): BatchCursor {
  try {
    if (input.length <= 1024) {
      const value = JSON.parse(input)
      if (Number.isSafeInteger(value.asOf) && value.asOf <= now && value.asOf > now - 29 * 86400_000 &&
          typeof value.page === 'string' && value.page.length < 700 &&
          Number.isInteger(value.offset) && value.offset >= 0 && value.offset < 50) return value
    }
  } catch { /* Invalid cursors are never forwarded upstream. */ }
  throw new Error('This queue needs refreshing. Re-import it from Discover.')
}

export function batchedCreatorImporter(key: string, fetcher = fetch, clock = () => new Date()) {
  const request = youtubeGet(key, fetcher)
  const cache = new Map<string, { data: Promise<unknown>; expires: number }>()
  const get: Get = async <T>(path: string, params: Record<string, string>) => {
    const id = `${path}?${new URLSearchParams(params)}`
    const existing = cache.get(id)
    if (existing && existing.expires > Date.now()) return existing.data as Promise<T>
    const data = request<T>(path, params)
    if (cache.size >= 48) cache.delete(cache.keys().next().value!)
    cache.set(id, { data, expires: Date.now() + 5 * 60_000 })
    try { return await data } catch (error) {
      if (cache.get(id)?.data === data) cache.delete(id)
      throw error
    }
  }

  return async (creator: string, years: LookbackYears, category = '', cursor?: string, format: VideoFormat = 'all') => {
    const now = clock()
    const point = cursor ? readCursor(cursor, now.getTime()) : { asOf: now.getTime(), page: '', offset: 0 }
    const start = cutoff(new Date(point.asOf), years)
    const lower = Date.parse(start)
    const fetchedAt = now.toISOString()
    const { playlistId, channel } = await creatorUploads(get, creator)
    const queue: NonNullable<ReturnType<typeof thumbnail>>[] = []
    const visited = new Set<string>()
    let next: BatchCursor | null = point
    // Bound the wait on sparse categories while retaining a continuation for later pages.
    for (let scanned = 0; scanned < 3 && next && queue.length < batchSize; scanned++) {
      const position: BatchCursor = next
      if (visited.has(position.page)) throw new Error('YouTube repeated a page. Retry the queue.')
      visited.add(position.page)
      const page = await uploadsPage(get, playlistId, position.page || undefined)
      const entries = page.items.slice(position.offset)
      const ids = [...new Set(page.items.flatMap(({ contentDetails }) =>
        !contentDetails.videoPublishedAt || periodContains(contentDetails.videoPublishedAt, lower, point.asOf)
          ? [contentDetails.videoId] : []))]
      const videos = ids.length ? await videoDetails(get, ids) : { items: [] }
      const byId = new Map(videos.items.map(video => [video.id, video]))
      let offset = position.offset
      for (const { contentDetails } of entries) {
        offset++
        const video = byId.get(contentDetails.videoId)
        if (!video || category && video.snippet.categoryId !== category) continue
        const preview = thumbnail(video, creator, lower, point.asOf, fetchedAt)
        if (preview && (format === 'all' || preview.format === format) && !queue.some(item => item.id === preview.id)) {
          queue.push(preview)
        }
        if (queue.length === batchSize) break
      }
      next = offset < page.items.length ? { ...position, offset } :
        page.nextPageToken ? { asOf: point.asOf, page: page.nextPageToken, offset: 0 } : null
    }
    return { queue, fetchedAt, publishedFrom: start, years, channel, format, nextCursor: next ? JSON.stringify(next) : null }
  }
}

function cachedCreatorImporter(key: string) {
  const active = new Map<string, ReturnType<typeof importCreator>>()
  const cached = new Map<string, { value: Awaited<ReturnType<typeof importCreator>>; until: number }>()
  return async (creator = mkbhdChannelId, years: LookbackYears = defaultYears) => {
    const cacheKey = `${creator}:${years}`
    const entry = cached.get(cacheKey)
    if (entry && Date.now() < entry.until) return entry.value
    const running = active.get(cacheKey)
    if (running) return running
    if (active.size >= 4) throw new Error('Too many imports are running. Try again shortly.')
    const promise = importCreator(key, fetch, new Date(), creator, years).then(value => {
      if (cached.size >= 24) cached.delete(cached.keys().next().value!)
      cached.set(cacheKey, { value, until: Date.now() + 5 * 60_000 })
      return value
    }).finally(() => { active.delete(cacheKey) })
    active.set(cacheKey, promise)
    return promise
  }
}

export function discovery(key: string) {
  const runImport = cachedCreatorImporter(key)
  const loadBatch = batchedCreatorImporter(key)
  let categories: Promise<Awaited<ReturnType<typeof listCategories>>> | undefined
  let expires = 0
  return (action: string | null, value: string | null, period: string | null = null, category = '', cursor?: string, format = 'all') => {
    if (action === 'search') return searchCreators(key, value ?? '')
    if (action === 'categories') {
      if (!categories || expires <= Date.now()) {
        expires = Date.now() + 60 * 60_000
        categories = listCategories(key).catch(error => {
          categories = undefined
          throw error
        })
      }
      return categories
    }
    if (!action || action === 'import' || action === 'batch') {
      const years = period === null ? defaultYears : lookbackYears.find(year => String(year) === period)
      if (years === undefined) throw new Error('Choose a time period from one to five years.')
      if (action === 'batch') {
        const selected = videoFormats.find(option => option.value === format)
        if (!selected) throw new Error('Choose a video format in Discover.')
        return loadBatch(value || mkbhdChannelId, years, category, cursor, selected.value)
      }
      return runImport(value || undefined, years)
    }
    throw new Error('Unknown discovery request.')
  }
}
