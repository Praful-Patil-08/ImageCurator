import { useMemo, useState } from 'react'
import { currentRatings, ratings, sourceLink } from './review'
import type { Rating, Session } from './review'

const pageSize = 24
const displayDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function ReviewArchive({ session, onEdit, blocked, onRefresh, importing }: {
  session: Session
  onEdit: (item: string, choice: Rating, reason: string) => void
  blocked: boolean
  onRefresh: () => void
  importing: boolean
}) {
  const [rating, setRating] = useState('All')
  const [creator, setCreator] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<string>()
  const [choice, setChoice] = useState<Rating>('Average')
  const [reason, setReason] = useState('')
  const thumbnails = useMemo(() => new Map(session.queue.map(item => [item.id, item])), [session.queue])
  const reviews = useMemo(() => currentRatings(session.reviews), [session.reviews])
  const creators = useMemo(() => {
    const known = new Map<string, string>()
    for (const review of reviews) {
      const item = thumbnails.get(review.item)
      if (item?.channelId && item.channelTitle) known.set(item.channelId, item.channelTitle)
    }
    return [...known].sort((a, b) => a[1].localeCompare(b[1]))
  }, [reviews, thumbnails])
  const query = search.trim().toLowerCase()
  const matches = reviews.filter(review => (rating === 'All' || review.choice === rating) &&
    (!creator || thumbnails.get(review.item)?.channelId === creator) &&
    `${thumbnails.get(review.item)?.title ?? review.item} ${review.reason ?? ''}`.toLowerCase().includes(query))
  const currentPage = Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1))
  const selectedReview = reviews.find(review => review.item === selected)

  return (
    <main className="archive">
      <div className="section-header"><div><h1>My Reviews</h1><p>{reviews.length} rated thumbnails</p></div>
        {reviews.some(review => sourceLink(review.item) && !thumbnails.has(review.item)) &&
          <button className="quiet" disabled={blocked || importing} onClick={onRefresh}>Find creator previews</button>}
      </div>
      <div className="archive-filters">
        <label>Rating <select value={rating} onChange={event => { setRating(event.target.value); setPage(0) }}>
          <option>All</option>{ratings.map(value => <option key={value}>{value}</option>)}
        </select></label>
        {creators.length > 0 && <label>Creator <select value={creator} onChange={event => { setCreator(event.target.value); setPage(0) }}>
          <option value="">All creators</option>
          {creators.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
        </select></label>}
        <label>Search title or reason <input type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(0) }} /></label>
      </div>
      {selectedReview && (
        <section className="review-detail" aria-labelledby="detail-title">
          <div className="section-header">
            <div><h2 id="detail-title">{thumbnails.get(selectedReview.item)?.title || 'Saved review'}</h2></div>
            <button className="quiet" onClick={() => setSelected(undefined)}>Close details</button>
          </div>
          <form className="archive-filters" onSubmit={event => {
            event.preventDefault()
            onEdit(selectedReview.item, choice, reason)
          }}>
            <label>Rating <select value={choice} onChange={event => setChoice(event.target.value as Rating)}>
              {ratings.map(value => <option key={value}>{value}</option>)}
            </select></label>
            <label>Reason <input value={reason} maxLength={240} onChange={event => setReason(event.target.value)} /></label>
            <button className="quiet" type="submit" disabled={blocked || choice === selectedReview.choice && reason === (selectedReview.reason ?? '')}>Save changes</button>
          </form>
          <h3>Rating history</h3>
          <ol>{session.reviews.filter(event => event.item === selectedReview.item).reverse().map((event, index) => (
            <li key={event.seq ?? index}>{event.choice ?? 'Undone'} · {displayDate.format(new Date(event.at))}
              {event.reason && <p>{event.reason}</p>}</li>
          ))}</ol>
        </section>
      )}
      {matches.length ? (
        <ul className="archive-grid">
          {matches.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(review => {
            const item = thumbnails.get(review.item)
            const link = sourceLink(review.item)
            return (
              <li key={review.item}>
                <div className="archive-image">
                  {item ? <img src={item.smallUrl || item.url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                    : <span>Preview unavailable</span>}
                </div>
                <div className="archive-meta"><strong>{review.choice}</strong><time dateTime={review.at}>{displayDate.format(new Date(review.at))}</time></div>
                <h2>{item?.title ?? (link ? `YouTube video ${review.item.slice(8)}` : 'Saved thumbnail')}</h2>
                {review.reason && <p>{review.reason}</p>}
                <div className="archive-actions">
                  <button className="text-button" onClick={() => {
                    setSelected(review.item); setChoice(review.choice); setReason(review.reason ?? '')
                  }}>Review details</button>
                  {link && <a href={link} target="_blank" rel="noreferrer">YouTube</a>}
                </div>
              </li>
            )
          })}
        </ul>
      ) : <p className="archive-empty">{reviews.length ? 'No reviews match those filters.' : 'Rate a thumbnail to see it here.'}</p>}
      {matches.length > pageSize && <div className="archive-actions">
        <button className="quiet" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Previous</button>
        <span>Page {currentPage + 1} of {Math.ceil(matches.length / pageSize)}</span>
        <button className="quiet" disabled={(currentPage + 1) * pageSize >= matches.length} onClick={() => setPage(currentPage + 1)}>Next</button>
      </div>}
    </main>
  )
}
