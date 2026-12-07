import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addCreatorBatch, currentRatings, hasFreshSource, mergeCreatorQueue, queueStatus, readQueue, record, revisitSkipped, samples, selectedQueue, undo } from '../src/review.ts'
import { historySuggestion, matchingRatings, noteTraits, ratingNote, reviewerExamples } from '../src/reviewNotes.ts'

test('skipping and undo keep skipped artwork out of rating totals', () => {
  const original = { queue: samples, reviews: [] }
  const skipped = record(original, samples[0], 'Skip')
  const rated = record(skipped, samples[1], 'Good')
  assert.equal(queueStatus(rated).rated, 1)
  assert.equal(queueStatus(rated).skipped, 1)
  assert.equal(queueStatus(rated).next[0].id, samples[2].id)
  assert.deepEqual(undo(rated), skipped)
  const revisit = revisitSkipped(rated)
  assert.equal(queueStatus(revisit).next[0].id, samples[0].id)
  assert.equal(queueStatus(revisit).counts.Good, 1)
})

test('imports deduplicate normalized HTTPS image URLs', () => {
  const first = { title: '  First ', url: 'https://example.test/a.jpg' }
  const second = { title: 'Other title', url: 'https://example.test/a.jpg#frame' }
  assert.deepEqual(readQueue([first, second]), [{ ...first, title: 'First', id: first.url }])
  assert.throws(() => readQueue([{ title: 'Invalid', url: 'data:image/png,abc' }]), /HTTPS/)
})

test('12,000-item queues only return two pending items', () => {
  const queue = readQueue(Array.from({ length: 12000 }, (_, i) =>
    ({ title: `Item ${i}`, url: `https://example.test/${i}.jpg` })))
  const reviews = queue.slice(0, -2).map(item => ({ item: item.id, choice: 'Average', at: '' }))
  const result = queueStatus({ queue, reviews })
  assert.equal(result.rated, 11998)
  assert.deepEqual(result.next, queue.slice(-2))
})

test('My Reviews uses the latest rating and hides reversals', () => {
  const reviews = [
    { item: 'one', choice: 'Bad', at: '2026-12-05' },
    { item: 'two', choice: 'Average', at: '2026-12-06' },
    { item: 'one', choice: 'Good', reason: 'Clear focal point', at: '2026-12-07' },
    { item: 'two', choice: null, at: '2026-12-07' },
  ]
  assert.deepEqual(currentRatings(reviews), [reviews[2]])
  assert.equal(hasFreshSource('2026-11-08T12:00:00Z', Date.parse('2026-12-07T12:00:00Z')), false)
})

test('switching the creator and domain preserves the library and independent ratings', () => {
  const fixture = [{ id: 'a1', channelId: 'a', categoryId: '10' }, { id: 'a2', channelId: 'a', categoryId: '28' },
    { id: 'b1', channelId: 'b', categoryId: '28' }]
  const queue = mergeCreatorQueue(fixture, [fixture[1]], 'a')
  assert.deepEqual(queue.map(item => item.id), ['b1', 'a2'])
  assert.deepEqual(selectedQueue({ queue, selection: { channelId: 'a', categoryId: '28' } }), [fixture[1]])
})

test('narrowing the time period keeps older previews in the review archive', () => {
  const old = { id: 'old', channelId: 'a', publishedAt: '2023-06-01' }
  const recent = { id: 'recent', channelId: 'a', publishedAt: '2025-06-01' }
  const gone = { id: 'gone', channelId: 'a', publishedAt: '2025-08-01' }
  const publishedFrom = '2024-12-07'
  const queue = mergeCreatorQueue([old, recent, gone], [recent], 'a', publishedFrom)
  assert.deepEqual(queue, [old, recent])
  assert.deepEqual(selectedQueue({ queue, selection: { channelId: 'a', publishedFrom } }), [recent])
})

test('appending a batch preserves old reviews and queues each thumbnail once', () => {
  const one = { id: 'one', title: 'First', url: 'https://example.test/one' }
  const two = { id: 'two', title: 'Second', url: 'https://example.test/two' }
  const previous = { queue: [two], reviews: [{ item: 'one', choice: 'Good', at: '2026-12-01' }] }
  const selection = { channelId: 'creator', title: 'Creator', categoryId: '', categoryTitle: '' }
  const first = addCreatorBatch(previous, selection, { queue: [one], nextCursor: 'more', fetchedAt: '' })
  assert.deepEqual(selectedQueue(first).map(item => item.id), ['one'])
  const second = addCreatorBatch(first, first.selection, { queue: [one, two], nextCursor: null, fetchedAt: '' },
    first.selection.batch.ids)
  const queue = selectedQueue(second)
  assert.deepEqual(queue.map(item => item.id), ['one', 'two'])
  assert.equal(queueStatus({ ...second, queue }).next[0].id, 'two')
  assert.equal(second.selection.batch.cursor, null)
})

test('Laya evidence reflects each reviewer’s current independent ratings', () => {
  assert.deepEqual(noteTraits('No clear focal point; readable text'), ['no clear focal point', 'legible text'])
  const rows = [
    { item: 'a', choice: 'Bad', reason: 'Clear focal point', at: '2026-12-04' },
    { item: 'a', choice: 'Good', reason: 'Clear focal point', at: '2026-12-05' },
    { item: 'b', choice: 'Average', reason: ratingNote('', 'one focal point', true), at: '2026-12-06' },
    { item: 'current', choice: 'Bad', reason: 'Clear focal point', at: '2026-12-07' },
  ]
  assert.deepEqual(matchingRatings(reviewerExamples(rows, 'current'), 'one focal point'),
    { Bad: 0, Average: 0, Good: 1 })
  assert.equal(historySuggestion({ Bad: 0, Average: 0, Good: 1 }), undefined)
  assert.equal(historySuggestion({ Bad: 1, Average: 1, Good: 4 }), 'Good')
})
