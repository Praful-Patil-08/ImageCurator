import { createClient, FunctionsHttpError } from '@supabase/supabase-js'
import type { LookbackYears } from '../supabase/functions/_shared/period.ts'
import type { VideoFormat } from '../supabase/functions/_shared/video-format.ts'
import type { Review, Thumbnail } from './review'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const account = url && key ? createClient(url, key) : null

export type Draft = {
  request: string
  item: string
  choice: Review['choice']
  reason: string
  previous: number | null
}

type Row = { id: number; item_id: string; choice: Review['choice']; reason: string; created_at: string }
function mapReview(row: Row): Review {
  return { seq: row.id, item: row.item_id, choice: row.choice, reason: row.reason, at: row.created_at }
}

export async function loadReviews() {
  if (!account) return []
  const reviews: Review[] = []
  let cursor = 0
  for (;;) {
    const { data, error } = await account.from('review_events')
      .select('id,item_id,choice,reason,created_at').gt('id', cursor).order('id').limit(500)
    if (error) throw new Error(error.message)
    if (!data.length) return reviews
    reviews.push(...data.map(mapReview))
    cursor = data[data.length - 1].id
  }
}

export class ReviewConflict extends Error {}

export async function saveReview(draft: Draft) {
  if (!account) throw new Error('Account storage is unavailable.')
  const { data, error } = await account.rpc('save_review', {
    p_request_id: draft.request, p_item_id: draft.item, p_choice: draft.choice,
    p_reason: draft.reason, p_previous_id: draft.previous,
  }).single()
  if (error?.code === 'PT409') throw new ReviewConflict(error.message)
  if (error) throw new Error(error.message)
  return mapReview(data as Row)
}

export type Creator = { id: string; title: string; handle?: string }
export type Category = { id: string; title: string }
type Import = {
  queue: Thumbnail[]; fetchedAt: string; unavailable: number; channel: Creator
  years?: LookbackYears; publishedFrom?: string
}
type CreatorBatch = Omit<Import, 'unavailable'> & { nextCursor: string | null; format?: VideoFormat }

async function discover<T>(query: URLSearchParams): Promise<T> {
  if (account) {
    const { data, error } = await account.functions.invoke<T>(`import-mkbhd?${query}`)
    if (error instanceof FunctionsHttpError) {
      const body = await error.context.json().catch(() => null)
      throw new Error(body?.error || body?.message || 'The YouTube importer could not complete.')
    }
    if (error || !data) throw new Error('The YouTube importer is unavailable. Check that the function is deployed.')
    return data
  }
  const response = await fetch(`/api/mkbhd?${query}`, { method: 'POST', headers: { 'X-FrameDNA': 'import' } })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) throw new Error(body?.error || 'Start the local dev server to import from YouTube.')
  return body
}

export const searchCreators = (query: string) => discover<Creator[]>(new URLSearchParams({ action: 'search', value: query }))
export const listCategories = () => discover<Category[]>(new URLSearchParams({ action: 'categories' }))
export async function fetchCreatorBatch(creator: string, years: LookbackYears, category: string, format: VideoFormat, cursor?: string) {
  const result = await discover<CreatorBatch>(new URLSearchParams({
    action: 'batch', value: creator, years: String(years), category, format, ...(cursor ? { cursor } : {}),
  }))
  if ((result.format ?? 'all') !== format) throw new Error('The deployed importer needs an update to filter video formats.')
  return result
}
