import { useState } from 'react'
import { historySuggestion, matchingRatings, reviewerExamples, traits } from './reviewNotes'
import type { Rating, Review } from './review'

export function LayaHint({ item, reviews, trait, onTrait, onShown }: {
  item: string; reviews: Review[]; trait: string; onTrait: (trait: string) => void; onShown: () => void
}) {
  const [shown, setShown] = useState(false)
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState('')
  const [trained, setTrained] = useState(false)
  const examples = shown ? reviewerExamples(reviews, item) : []
  const counts = matchingRatings(examples, trait)
  const total = counts.Bad + counts.Average + counts.Good
  const suggested = historySuggestion(counts)

  async function ask() {
    setShown(true)
    setMessage('')
    setTrained(false)
    const history = reviewerExamples(reviews, item)
    if (history.some(row => row.features.some(feature => feature === trait))) onShown()
    const rows = history.slice(0, 240)
    if (rows.length < 60 || !['Bad', 'Average', 'Good'].every(label =>
      rows.filter(row => row.rating === label).length >= 8)) return
    setWorking(true)
    try {
      const response = await fetch('/api/laya-review', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-FrameDNA': 'review' },
        body: JSON.stringify({ trait, rows }), signal: AbortSignal.timeout(125_000),
      })
      const data: { suggestion?: { rating: Rating; reason: string }; error?: string } = await response.json()
      if (!response.ok) throw new Error(data.error)
      if (data.suggestion) {
        onShown()
        setTrained(true)
      }
      setMessage(data.suggestion ? `Laya suggests ${data.suggestion.rating}. ${data.suggestion.reason}` :
        'Laya’s model stayed uncertain on this trait.')
    } catch {
      setMessage('The local Laya model is unavailable. Your past ratings are shown above.')
    } finally {
      setWorking(false)
    }
  }
  return (
    <div className="laya-hint">
      <div className="archive-filters">
        <label>Design trait
          <select value={trait} disabled={working} onChange={event => {
            onTrait(event.target.value); setShown(false); setMessage('')
          }}>
            <option value="">Choose a trait</option>
            {traits.map(([value]) => <option key={value}>{value}</option>)}
          </select>
        </label>
        <button className="quiet" disabled={!trait || working} onClick={() => void ask()}>
          {working ? 'Checking with Laya…' : 'Ask Laya'}
        </button>
      </div>
      {shown && <div className="hint-result" role="status">
        <p>{total ? `Your ${total} similar ${total === 1 ? 'review' : 'reviews'}: ${counts.Good} Good, ${counts.Average} Average, ${counts.Bad} Bad.` :
          'No earlier independent ratings match this trait. Rate examples with design traits to build your history.'}</p>
        {suggested && !trained && <p>Consider <strong>{suggested}</strong> based on your past ratings.</p>}
        {message && <p>{message}</p>}
      </div>}
    </div>
  )
}
