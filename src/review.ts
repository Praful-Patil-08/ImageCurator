import type { LookbackYears } from '../supabase/functions/_shared/period.ts'
import type { DetectedVideoFormat, VideoFormat } from '../supabase/functions/_shared/video-format.ts'

export const ratings = ['Bad', 'Average', 'Good'] as const
export type Rating = (typeof ratings)[number]
export type Thumbnail = {
  id: string; title: string; url: string; smallUrl?: string; publishedAt?: string
  channelId?: string; channelTitle?: string; categoryId?: string; fetchedAt?: string; format?: DetectedVideoFormat
}
export type Review = { item: string; choice: Rating | 'Skip' | null; at: string; reason?: string; seq?: number }
export type Selection = {
  channelId: string; title: string; categoryId: string; categoryTitle: string
  years?: LookbackYears; publishedFrom?: string; format?: VideoFormat
  batch?: { ids: string[]; cursor: string | null }
}
export type Session = { queue: Thumbnail[]; reviews: Review[]; fetchedAt?: string; selection?: Selection }

export function selectedQueue(session: Session) {
  const selected = session.selection
  if (selected?.batch) {
    const byId = new Map(session.queue.map(item => [item.id, item]))
    return selected.batch.ids.flatMap(id => {
      const item = byId.get(id)
      return item ? [item] : []
    })
  }
  const start = selected?.publishedFrom ? Date.parse(selected.publishedFrom) : -Infinity
  return selected ? session.queue.filter(item => item.channelId === selected.channelId &&
    (!selected.categoryId || item.categoryId === selected.categoryId) &&
    (!selected.format || selected.format === 'all' || item.format === selected.format) &&
    (start === -Infinity || Date.parse(item.publishedAt ?? '') >= start)) : session.queue
}

export function addCreatorBatch(
  session: Session, selection: Selection,
  result: { queue: Thumbnail[]; fetchedAt: string; publishedFrom?: string; nextCursor: string | null },
  previousIds: string[] = [],
): Session {
  const library = new Map(session.queue.map(item => [item.id, item]))
  for (const item of result.queue) {
    library.set(item.id, {
      ...item,
      channelId: item.channelId ?? selection.channelId,
      channelTitle: item.channelTitle ?? selection.title,
      fetchedAt: item.fetchedAt ?? result.fetchedAt,
    })
  }
  if (library.size > 12000) throw new Error('This browser collection can hold up to 12,000 thumbnails.')
  return {
    ...session,
    queue: [...library.values()],
    selection: { ...selection, publishedFrom: result.publishedFrom,
      batch: { ids: [...new Set([...previousIds, ...result.queue.map(item => item.id)])], cursor: result.nextCursor } },
  }
}

export function mergeCreatorQueue(previous: Thumbnail[], incoming: Thumbnail[], channelId: string, publishedFrom?: string) {
  const start = publishedFrom ? Date.parse(publishedFrom) : -Infinity
  const retained = previous.filter(item => item.channelId !== channelId ||
    Date.parse(item.publishedAt ?? '') < start)
  const unique = new Map(retained.map(item => [item.id, item]))
  for (const item of incoming) unique.set(item.id, item)
  return [...unique.values()]
}

export const samples: Thumbnail[] = [
  ['low-tide', 'Low Tide'], ['after-hours', 'After Hours'], ['red-shift', 'Red Shift'],
  ['soft-focus', 'Soft Focus'], ['night-drive', 'Night Drive'], ['white-noise', 'White Noise'],
].map(([id, title]) => ({ id: `sample:${id}`, title, url: `/samples/${id}.webp` }))

export function readQueue(input: unknown): Thumbnail[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > 12000) {
    throw new Error('Import a JSON array with 1 to 12,000 thumbnail entries.')
  }
  const entries = new Map<string, Thumbnail>()
  for (const [index, row] of input.entries()) {
    if (!row || typeof row.title !== 'string' || !row.title.trim() || typeof row.url !== 'string') {
      throw new Error(`Entry ${index + 1} needs a title and an image URL.`)
    }
    let url: URL
    try {
      url = new URL(row.url)
    } catch {
      throw new Error(`Entry ${index + 1} needs a valid HTTPS image URL.`)
    }
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new Error(`Entry ${index + 1} needs a valid HTTPS image URL.`)
    }
    url.hash = ''
    if (!entries.has(url.href)) {
      entries.set(url.href, { id: url.href, title: row.title.trim(), url: url.href })
    }
  }
  return [...entries.values()]
}

export function queueStatus(session: Session) {
  const choices = new Map(session.reviews.map(review => [review.item, review.choice]))
  const counts: Record<Rating, number> = { Bad: 0, Average: 0, Good: 0 }
  let skipped = 0
  const next: Thumbnail[] = []
  for (const item of session.queue) {
    const choice = choices.get(item.id)
    if (!choice && next.length < 2) next.push(item)
    if (choice === 'Skip') skipped++
    else if (choice) counts[choice]++
  }
  return { counts, skipped, next, rated: counts.Bad + counts.Average + counts.Good }
}

export function record(session: Session, item: Thumbnail, choice: Review['choice'], reason?: string): Session {
  return { ...session, reviews: [...session.reviews, { item: item.id, choice, reason, at: new Date().toISOString() }] }
}

export function undo(session: Session): Session {
  return { ...session, reviews: session.reviews.slice(0, -1) }
}

export function revisitSkipped(session: Session): Session {
  const latest = new Map(session.reviews.map(review => [review.item, review.choice]))
  return { ...session, reviews: session.reviews.filter(review => latest.get(review.item) !== 'Skip') }
}

export function currentRatings(reviews: Review[]) {
  return [...new Map(reviews.map(review => [review.item, review])).values()]
    .filter((review): review is Review & { choice: Rating } => review.choice !== null && review.choice !== 'Skip')
    .sort((a, b) => b.at.localeCompare(a.at))
}

export function hasFreshSource(fetchedAt: string | undefined, now = Date.now()) {
  const fetched = Date.parse(fetchedAt ?? '')
  return fetched <= now && now - fetched < 29 * 24 * 60 * 60 * 1000
}

export function sourceLink(id: string) {
  return id.startsWith('youtube:') ? `https://www.youtube.com/watch?v=${encodeURIComponent(id.slice(8))}` : null
}

export function previousReview(reviews: Review[], item: string, before = reviews.length) {
  for (let index = before - 1; index >= 0; index--) {
    if (reviews[index].item === item) return reviews[index]
  }
}
