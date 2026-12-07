import { useCallback, useEffect, useRef, useState } from 'react'
import { loadReviews, ReviewConflict, saveReview } from './account'
import type { Draft } from './account'
import type { Review } from './review'
import { previousReview } from './review'

export function useAccountReviews(userId?: string) {
  const [reviews, setReviews] = useState<Review[]>([])
  const [loading, setLoading] = useState(Boolean(userId))
  const [loaded, setLoaded] = useState(!userId)
  const [working, setWorking] = useState(false)
  const [status, setStatus] = useState('')
  const storageKey = userId ? `framedna.pending.${userId}` : undefined
  const [pending, setPending] = useState<Draft | null>(() => {
    try {
      return storageKey ? JSON.parse(localStorage.getItem(storageKey) ?? 'null') : null
    } catch {
      return null
    }
  })
  const lock = useRef(false)

  const refresh = useCallback(async () => {
    if (!userId) return
    setLoading(true)
    try {
      setReviews(await loadReviews())
      setLoaded(true)
    } catch (error) {
      setLoaded(false)
      setStatus(error instanceof Error ? error.message : 'Could not load your reviews.')
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => { void refresh() }, [refresh])

  function clear() {
    setPending(null)
    try {
      if (storageKey) localStorage.removeItem(storageKey)
    } catch {
      // A stale browser entry can safely retry its existing request ID.
    }
  }

  async function submit(draft: Draft) {
    if (lock.current || !storageKey || !loaded) return false
    lock.current = true
    setWorking(true)
    setPending(draft)
    let recoverable = true
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft))
    } catch {
      recoverable = false
    }
    setStatus('Saving to your account…')
    try {
      const review = await saveReview(draft)
      setReviews(previous => previous.some(item => item.seq === review.seq) ? previous :
        [...previous, review].sort((a, b) => a.seq! - b.seq!))
      setStatus('Saved to your account.')
      clear()
      return true
    } catch (error) {
      if (error instanceof ReviewConflict) {
        clear()
        await refresh()
        setStatus('This review changed on another device. Check the saved rating before editing again.')
      } else {
        setStatus(recoverable ? 'Rating pending. Retry when you’re connected.' :
          'Rating pending in this tab. Keep it open and retry when connected.')
      }
      return false
    } finally {
      lock.current = false
      setWorking(false)
    }
  }

  function write(item: string, choice: Review['choice'], reason = '') {
    if (pending || working) return
    const previous = previousReview(reviews, item)?.seq ?? null
    void submit({ request: crypto.randomUUID(), item, choice, reason, previous })
  }

  return { reviews, loading, loaded, working, pending, status, refresh, write, submit }
}
