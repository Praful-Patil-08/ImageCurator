import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { account, fetchCreatorBatch } from './account'
import { Discover } from './Discover'
import { LayaHint } from './LayaHint'
import { ratingNote } from './reviewNotes'
import { ReviewArchive } from './ReviewArchive'
import { useAccountReviews } from './useAccountReviews'
import { addCreatorBatch, currentRatings, hasFreshSource, previousReview, queueStatus, ratings, readQueue, record, revisitSkipped, samples, selectedQueue, sourceLink } from './review'
import type { Rating, Selection, Session, Thumbnail } from './review'
import { defaultYears, periodLabel } from '../supabase/functions/_shared/period.ts'
import { videoFormatLabel } from '../supabase/functions/_shared/video-format.ts'
import './styles.css'

const storageKey = 'framedna.local-review.v1'
const dataPreferenceKey = 'framedna.save-data'
const shortcuts = { Bad: '←', Average: '↑', Good: '→' }
const choicesByKey = new Map<string, Rating | 'Skip'>([
  ['ArrowLeft', 'Bad'], ['ArrowUp', 'Average'], ['ArrowRight', 'Good'], [' ', 'Skip'],
])

function loadSession(userId?: string): Session {
  try {
    const key = userId ? `${storageKey}.${userId}` : storageKey
    const raw = localStorage.getItem(key)
    if (raw) {
      const parsed: Session = JSON.parse(raw)
      if (Array.isArray(parsed.queue) && Array.isArray(parsed.reviews)) {
        const fresh = parsed.queue.filter(item => !sourceLink(item.id) || hasFreshSource(item.fetchedAt ?? parsed.fetchedAt))
        if (fresh.length !== parsed.queue.length) {
          parsed.queue = fresh
          try { localStorage.setItem(key, JSON.stringify(parsed)) } catch { /* Still use the filtered queue. */ }
        }
        return parsed
      }
    }
  } catch {
    // The sample queue also works when browser storage is unavailable.
  }
  return { queue: samples, reviews: [] }
}

function loadDataPreference() {
  try {
    const preference = localStorage.getItem(dataPreferenceKey)
    if (preference !== null) return preference === 'true'
  } catch {
    // A device preference can still apply when browser storage is unavailable.
  }
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true
}

function Preview({ item, previewUrl, ready, onReady, onRate }: {
  item: Thumbnail
  previewUrl: string
  ready: boolean
  onReady: (ready: boolean) => void
  onRate: (rating: Rating) => void
}) {
  const [failed, setFailed] = useState(false)
  const [useOriginal, setUseOriginal] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const start = useRef<{ id: number; x: number; y: number } | null>(null)

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (failed || event.pointerType === 'mouse' || !event.isPrimary) return
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    const origin = start.current
    if (!origin || origin.id !== event.pointerId) return
    start.current = null
    const x = event.clientX - origin.x
    const y = event.clientY - origin.y
    if (Math.abs(x) > 64 && Math.abs(x) > Math.abs(y) * 1.3) onRate(x < 0 ? 'Bad' : 'Good')
    else if (y < -64 && -y > Math.abs(x) * 1.3) onRate('Average')
  }

  return (
    <div className="preview">
      {failed ? (
        <div className="preview-message" role="status">
          <p>Thumbnail couldn’t load.</p>
          <button className="quiet" onClick={() => { setFailed(false); setAttempt(attempt + 1) }}>Retry image</button>
        </div>
      ) : (
        <div className="image-surface" onPointerDown={begin} onPointerUp={end}
          onPointerCancel={() => { start.current = null }} onLostPointerCapture={() => { start.current = null }}>
          {!ready && <span className="image-loading" role="status">Loading thumbnail…</span>}
          <img key={attempt} src={useOriginal ? item.url : previewUrl} alt={item.title} draggable={false}
            referrerPolicy="no-referrer" fetchPriority="high"
            onLoad={() => onReady(true)} onError={() => {
              onReady(false)
              if (!useOriginal && previewUrl !== item.url) setUseOriginal(true)
              else setFailed(true)
            }} />
        </div>
      )}
    </div>
  )
}

function ReviewDesk({ userId }: { userId?: string }) {
  const [local, setSession] = useState(() => loadSession(userId))
  const cloud = useAccountReviews(userId)
  const session = useMemo(() => userId ? { ...local, reviews: cloud.reviews } : local, [cloud.reviews, local, userId])
  const [readyId, setReadyId] = useState<string>()
  const [notice, setNotice] = useState('')
  const [view, setView] = useState<'review' | 'archive' | 'discover'>(() => (
    local.queue.length > 0 && (local.selection || local.reviews.length ||
      local.queue.some(item => !item.id.startsWith('sample:'))) ? 'review' : 'discover'
  ))
  const [draft, setDraft] = useState({ item: '', text: '' })
  const [observation, setObservation] = useState({ item: '', trait: '', hintSeen: false })
  const [importing, setImporting] = useState(false)
  const [saveData, setSaveData] = useState(loadDataPreference)
  const [smallScreen, setSmallScreen] = useState(() => matchMedia('(max-width: 520px)').matches)
  const [visible, setVisible] = useState(() => !document.hidden)
  const [loadingBatch, setLoadingBatch] = useState(false)
  const [batchError, setBatchError] = useState('')
  const batchFlight = useRef(false)
  const latest = useRef(local)
  const title = useRef<HTMLHeadingElement>(null)
  const activeQueue = useMemo(() => selectedQueue(session), [session])
  const { next, counts, rated, skipped } = useMemo(() => queueStatus({ ...session, queue: activeQueue }), [activeQueue, session])
  const [current, upcoming] = next
  const reason = draft.item === current?.id ? draft.text : ''
  const lightweight = smallScreen || saveData
  const previewUrl = current ? (lightweight ? current.smallUrl ?? current.url : current.url) : ''
  const previewKey = `${current?.id ?? ''}:${previewUrl}`
  const ready = previewKey === readyId
  const total = activeQueue.length
  const remaining = total - rated - skipped
  const nextCursor = session.selection?.batch?.cursor
  const isSample = activeQueue.every(item => item.id.startsWith('sample:'))
  const blocked = cloud.loading || !cloud.loaded || cloud.working || !!cloud.pending
  const last = session.reviews.at(-1)
  const canUndo = !blocked && !!last?.choice

  useEffect(() => {
    if (view === 'review') title.current?.focus()
  }, [view])

  useEffect(() => {
    const layout = matchMedia('(max-width: 520px)')
    const resize = () => setSmallScreen(layout.matches)
    const visibility = () => setVisible(!document.hidden)
    layout.addEventListener('change', resize)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      layout.removeEventListener('change', resize)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])

  function openDiscover() {
    if (!importing) setNotice('')
    setView('discover')
  }

  function changeDataPreference(checked: boolean) {
    setSaveData(checked)
    try {
      localStorage.setItem(dataPreferenceKey, String(checked))
    } catch {
      setNotice('Save data applies until this tab closes.')
    }
  }

  const save = useCallback((updated: Session, message?: string) => {
    latest.current = updated
    try {
      localStorage.setItem(userId ? `${storageKey}.${userId}` : storageKey,
        JSON.stringify(userId ? { ...updated, reviews: [] } : updated))
    } catch {
      setNotice('Browser storage is unavailable. Export your ratings before closing this tab.')
      setSession(updated)
      return
    }
    setSession(updated)
    if (message !== undefined) setNotice(message)
  }, [userId])

  useEffect(() => {
    function expire() {
      const currentSession = latest.current
      const fresh = currentSession.queue.filter(item => !sourceLink(item.id) || hasFreshSource(item.fetchedAt ?? currentSession.fetchedAt))
      if (fresh.length !== currentSession.queue.length) {
        save({ ...currentSession, queue: fresh }, 'Re-import the creator to load current previews.')
      }
    }
    const timer = window.setInterval(expire, 60_000)
    window.addEventListener('focus', expire)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', expire) }
  }, [save])

  const act = useCallback((choice: Rating | 'Skip') => {
    if (!current || blocked || (choice !== 'Skip' && !ready)) return
    const match = observation.item === current.id
    const note = choice === 'Skip' ? '' : ratingNote(reason, match ? observation.trait : '', match && observation.hintSeen)
    if (userId) {
      cloud.write(current.id, choice, note)
    } else {
      setReadyId(undefined)
      save(record(latest.current, current, choice, note),
        choice === 'Skip' ? 'Skipped. You can revisit it later.' : `Saved ${choice} to this browser.`)
    }
    setDraft({ item: '', text: '' })
    setObservation({ item: '', trait: '', hintSeen: false })
  }, [blocked, cloud, current, observation, ready, reason, save, userId])

  const undoLast = useCallback(() => {
    if (!canUndo || !last) return
    const earlier = previousReview(session.reviews, last.item, session.reviews.length - 1)
    if (userId) cloud.write(last.item, earlier?.choice ?? null, earlier?.reason ?? '')
    else save({ ...latest.current, reviews: [...session.reviews, {
      item: last.item, choice: earlier?.choice ?? null, reason: earlier?.reason, at: new Date().toISOString(),
    }] }, 'Last action undone.')
  }, [canUndo, cloud, last, save, session.reviews, userId])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (view !== 'review') return
      const target = event.target
      if (event.defaultPrevented || event.repeat || (target instanceof HTMLElement &&
        (target.isContentEditable || target.closest('input, textarea, select, dialog')))) return
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        undoLast()
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        const choice = choicesByKey.get(event.key)
        if (!choice || (choice === 'Skip' && target instanceof HTMLElement && target.closest('button'))) return
        event.preventDefault()
        act(choice)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [act, undoLast, view])

  useEffect(() => {
    if (view !== 'review' || !ready || saveData || !visible || !upcoming) return
    const image = new Image()
    image.fetchPriority = 'low'
    image.referrerPolicy = 'no-referrer'
    image.src = lightweight ? upcoming.smallUrl ?? upcoming.url : upcoming.url
  }, [lightweight, ready, saveData, upcoming, view, visible])

  const loadNextBatch = useCallback(async () => {
    const selection = latest.current.selection
    const batch = selection?.batch
    if (!selection || !batch?.cursor || batchFlight.current) return
    batchFlight.current = true
    setBatchError('')
    setLoadingBatch(true)
    try {
      const result = await fetchCreatorBatch(selection.channelId, selection.years ?? defaultYears, selection.categoryId,
        selection.format ?? 'all', batch.cursor)
      if (latest.current.selection !== selection) return
      if (result.nextCursor === batch.cursor) throw new Error('YouTube returned the same batch. Try again.')
      save(addCreatorBatch(latest.current, selection, result, batch.ids))
    } catch (error) {
      if (latest.current.selection === selection) {
        setBatchError(error instanceof Error ? error.message : 'Could not load the next batch.')
      }
    } finally {
      batchFlight.current = false
      setLoadingBatch(false)
    }
  }, [save])

  useEffect(() => {
    if (view === 'review' && visible && cloud.loaded && !importing && nextCursor && !batchError && !loadingBatch &&
        remaining <= (saveData ? 0 : 2)) void loadNextBatch()
  }, [batchError, cloud.loaded, importing, loadNextBatch, loadingBatch, nextCursor, remaining, saveData, view, visible])

  async function importYoutube(selection: Selection) {
    if (importing || blocked) return
    setImporting(true)
    setNotice(`Fetching ${selection.title} uploads…`)
    try {
      const years = selection.years ?? defaultYears
      const result = await fetchCreatorBatch(selection.channelId, years, selection.categoryId, selection.format ?? 'all')
      if (!result.queue.length && !result.nextCursor) {
        setNotice(`No matching thumbnails for ${selection.title}. Try changing the domain, time period, or video format.`)
        return
      }
      setBatchError('')
      save(addCreatorBatch(latest.current, { ...selection, years }, result), '')
      setView('review')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The import failed.')
    } finally {
      setImporting(false)
    }
  }

  async function reopenSkipped() {
    if (!userId) {
      const relevant = new Set(activeQueue.map(item => item.id))
      const scoped = revisitSkipped({ ...local, reviews: local.reviews.filter(review => relevant.has(review.item)) })
      const reopened = new Set(scoped.reviews)
      save({ ...local, reviews: local.reviews.filter(review => !relevant.has(review.item) || reopened.has(review)) },
        'Skipped thumbnails returned to the queue.')
      return
    }
    const events = new Map(session.reviews.map(event => [event.item, event]))
    for (const item of activeQueue) {
      const event = events.get(item.id)
      if (event?.choice !== 'Skip') continue
      const ok = await cloud.submit({ item: item.id, choice: null, reason: '',
        previous: event.seq ?? null, request: crypto.randomUUID() })
      if (!ok) break
    }
  }

  function editReview(item: string, choice: Rating, note: string) {
    if (blocked) return
    if (userId) cloud.write(item, choice, note.trim())
    else save({ ...latest.current, reviews: [...session.reviews, {
      item, choice, reason: note.trim(), at: new Date().toISOString(),
    }] }, 'Review updated.')
  }

  async function importQueue(selected: File) {
    if (importing || blocked) return
    setImporting(true)
    try {
      if (selected.size > 8 * 1024 * 1024) throw new Error('Choose a JSON file smaller than 8 MB.')
      const imported = readQueue(JSON.parse(await selected.text()))
      const existing = latest.current
      const known = new Set(existing.queue.map(item => item.id))
      const additions = imported.filter(item => !known.has(item.id))
      if (!additions.length) throw new Error('Those thumbnails are already in your queue.')
      const replace = !existing.reviews.length && existing.queue.every(item => item.id.startsWith('sample:'))
      const queue = replace ? additions : [...existing.queue, ...additions]
      if (queue.length > 12000) throw new Error('The local queue can hold up to 12,000 thumbnails.')
      if (replace) setReadyId(undefined)
      save({ ...existing, queue, selection: undefined }, `Imported ${additions.length} ${additions.length === 1 ? 'thumbnail' : 'thumbnails'}.`)
      setView('review')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The queue could not be imported.')
    } finally {
      setImporting(false)
    }
  }

  function exportRatings() {
    const urls = new Map(session.queue.map(item => [item.id, item]))
    const rows = currentRatings(session.reviews)
      .map(review => ({ ...urls.get(review.item), id: review.item, rating: review.choice,
        reason: review.reason ?? '', reviewed_at: review.at }))
    const url = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'framedna-ratings.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div className="shell">
      <header className="top">
        <div className="wordmark"><span className="mark" aria-hidden="true" />FrameDNA<span className="product">Curator</span></div>
        <nav className="top-actions" aria-label="Workspace">
          <button className="text-button" aria-current={view === 'discover' ? 'page' : undefined} onClick={openDiscover}>Discover</button>
          <button className="text-button" aria-current={view === 'review' ? 'page' : undefined} onClick={() => setView('review')}>Review</button>
          <button className="text-button" aria-current={view === 'archive' ? 'page' : undefined} onClick={() => setView('archive')}>My Reviews</button>
          {userId && <button className="text-button" onClick={() => void account?.auth.signOut()}>Sign out</button>}
        </nav>
      </header>
      {(cloud.status || cloud.loading || cloud.pending || !cloud.loaded) &&
        <div className="sync-status" role="status">
          <span>{cloud.loading ? 'Loading saved reviews…' : cloud.status || (cloud.pending ? 'A rating is waiting to sync.' : '')}</span>
          {cloud.pending && !cloud.working && cloud.loaded &&
            <button className="quiet" onClick={() => cloud.pending && void cloud.submit(cloud.pending)}>Retry save</button>}
          {!cloud.loaded && !cloud.loading && <button className="quiet" onClick={() => void cloud.refresh()}>Retry loading</button>}
        </div>}
      {view !== 'review' && notice && <p className="sync-status" role="status">{notice}</p>}
      {view === 'discover' ? <Discover onImport={importYoutube} onImportList={importQueue}
        onResume={() => { setNotice(''); setView('review') }} importing={importing} blocked={blocked}
        active={session.selection} progress={{ rated, total, remaining, hasMore: !!nextCursor }} /> :
        view === 'archive' ? <ReviewArchive session={session} onEdit={editReview} blocked={blocked}
          onRefresh={openDiscover} importing={importing} /> : <main className="workspace">
        <section className="review" aria-labelledby="page-title">
          <div className="section-header">
            <div>
              <h1 id="page-title" ref={title} tabIndex={-1}>Thumbnail review</h1>
              <p>{session.selection ? [session.selection.title, session.selection.categoryTitle || 'All categories',
                periodLabel(session.selection.years), videoFormatLabel(session.selection.format)].join(' · ') :
                isSample && total ? 'Sample artwork' : 'Review queue'}</p>
            </div>
          </div>
          {current ? (
            <>
              <Preview key={previewKey} item={current} previewUrl={previewUrl} ready={ready}
                onReady={value => setReadyId(value ? previewKey : undefined)} onRate={act} />
              <div className="caption">
                <div><h2 aria-live="polite">{current.title}</h2>
                  {sourceLink(current.id) && <a href={sourceLink(current.id)!} target="_blank" rel="noreferrer">View on YouTube</a>}
                </div>
                <span>{nextCursor ? `#${rated + skipped + 1} · ${total} loaded` : `${Math.min(rated + skipped + 1, total)} / ${total}`}</span>
              </div>
              <div className="ratings" aria-label="Rate the design" role="group">
                {ratings.map(rating => (
                  <button className="rating" key={rating} disabled={!ready || blocked} onClick={() => act(rating)}>
                    <kbd aria-hidden="true">{shortcuts[rating]}</kbd>{rating}
                  </button>
                ))}
              </div>
            </>
          ) : nextCursor ? (
            <div className="queue-end" role="status">
              <h2>{batchError ? 'Couldn’t load thumbnails' : 'Finding the next thumbnails…'}</h2>
              {batchError && <p>{batchError}</p>}
              {batchError && <div className="archive-actions">
                <button className="quiet" onClick={() => void loadNextBatch()}>Retry batch</button>
                <button className="quiet" onClick={openDiscover}>Back to Discover</button>
              </div>}
            </div>
          ) : (
            <section className="queue-end" aria-labelledby="queue-end-title">
              <h2 id="queue-end-title">{!total ? 'Queue empty' : skipped ? 'End of this pass' : 'Queue complete'}</h2>
              <p>{!total ? 'Choose a creator in Discover.' : skipped ? `${skipped} skipped ${skipped === 1 ? 'thumbnail' : 'thumbnails'} to revisit.` : `You rated all ${total} thumbnails in this queue.`}</p>
              <div className="archive-actions">
                {skipped > 0 && <button className="quiet" disabled={blocked} onClick={() => void reopenSkipped()}>Revisit skipped</button>}
                {total > 0 && <button className="quiet" onClick={() => { setNotice(''); setView('archive') }}>See my reviews</button>}
                <button className="quiet primary" onClick={openDiscover}>Discover another creator</button>
              </div>
            </section>
          )}
          <div className="toolbar">
            {current && <button className="text-button" disabled={blocked} onClick={() => act('Skip')}>Skip <kbd>Space</kbd></button>}
            <button className="text-button" disabled={!canUndo} onClick={undoLast}>Undo <kbd>Ctrl / ⌘ Z</kbd></button>
            <span className="notice" role="status">{notice}</span>
          </div>
          {current && batchError && nextCursor && <p className="sync-status" role="status">
            {batchError} <button className="quiet" onClick={() => void loadNextBatch()}>Retry batch</button>
          </p>}
          {current && <>
            <label className="review-reason">Reason <input value={reason} maxLength={240}
              placeholder="Optional" onChange={event => setDraft({ item: current.id, text: event.target.value })} /></label>
            <LayaHint key={current.id} item={current.id} reviews={session.reviews}
              trait={observation.item === current.id ? observation.trait : ''}
              onTrait={trait => setObservation(previous => ({
                item: current.id, trait, hintSeen: previous.item === current.id && previous.hintSeen,
              }))}
              onShown={() => setObservation(previous => ({ ...previous, item: current.id, hintSeen: true }))} />
          </>}
        </section>
        <aside className="session" aria-labelledby="session-title">
          <h2 id="session-title">This session</h2>
          <div className="tally"><strong>{rated}</strong><span>{nextCursor ? `rated · ${total} loaded` : `of ${total} rated`}</span></div>
          <dl className="breakdown">
            {(['Good', 'Average', 'Bad'] as const).map(rating => <div key={rating}><dt>{rating}</dt><dd>{counts[rating]}</dd></div>)}
            <div><dt>Skipped</dt><dd>{skipped}</dd></div>
          </dl>
          <div className="session-actions">
            <label><input type="checkbox" checked={saveData} onChange={event => changeDataPreference(event.target.checked)} /> Save data</label>
            <button className="quiet" disabled={!rated} onClick={exportRatings}>Export ratings</button>
          </div>
          <p className="session-note">{userId ? 'Reviews are saved to your account.' : 'Reviews are saved in this browser.'}</p>
        </aside>
      </main>}
    </div>
  )
}

function AccountDesk() {
  const [user, setUser] = useState<string | null | undefined>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    const { data } = account!.auth.onAuthStateChange((_, session) => setUser(session?.user.id ?? null))
    return () => data.subscription.unsubscribe()
  }, [])
  if (user) return <ReviewDesk key={user} userId={user} />
  if (user === undefined) return <main className="shell"><p role="status">Checking your account…</p></main>
  return (
    <main className="shell sign-in">
      <h1>Sign in to FrameDNA</h1>
      <form onSubmit={async event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        setBusy(true)
        setMessage('')
        try {
          const { error } = await account!.auth.signInWithPassword({
            email: String(fields.get('email')), password: String(fields.get('password')),
          })
          if (error) setMessage(error.message)
        } catch {
          setMessage('Could not connect. Try again.')
        } finally {
          setBusy(false)
        }
      }}>
        <label>Email <input name="email" type="email" required autoComplete="username" /></label>
        <label>Password <input name="password" type="password" required autoComplete="current-password" /></label>
        <button className="quiet" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      {message && <p role="alert">{message}</p>}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(account ? <AccountDesk /> : <ReviewDesk />)
