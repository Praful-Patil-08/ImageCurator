import { useEffect, useRef, useState } from 'react'
import { listCategories, searchCreators } from './account'
import type { Category, Creator } from './account'
import type { Selection } from './review'
import { defaultYears, lookbackYears, periodLabel } from '../supabase/functions/_shared/period.ts'
import type { LookbackYears } from '../supabase/functions/_shared/period.ts'
import { videoFormatLabel, videoFormats } from '../supabase/functions/_shared/video-format.ts'
import type { VideoFormat } from '../supabase/functions/_shared/video-format.ts'

export function Discover({ onImport, onImportList, onResume, importing, blocked, active, progress }: {
  onImport: (selection: Selection) => Promise<void>
  onImportList: (file: File) => Promise<void>
  onResume: () => void
  importing: boolean
  blocked: boolean
  active?: Selection
  progress: { rated: number; total: number; remaining: number; hasMore: boolean }
}) {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<Creator[] | undefined>(() => active
    ? [{ id: active.channelId, title: active.title }] : undefined)
  const [categories, setCategories] = useState<Category[]>([])
  const [chosen, setChosen] = useState(active?.channelId ?? '')
  const [category, setCategory] = useState(active?.categoryId ?? '')
  const [years, setYears] = useState<LookbackYears>(active?.years ?? defaultYears)
  const [format, setFormat] = useState<VideoFormat>(active?.format ?? 'all')
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const [categoryError, setCategoryError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let active = true
    listCategories().then(items => { if (active) setCategories(items) })
      .catch(() => { if (active) setCategoryError('Categories are unavailable. You can still import all domains.') })
    return () => { active = false }
  }, [])
  const creator = result?.find(item => item.id === chosen)
  const knownCategory = categories.find(item => item.id === category)
  const categoryTitle = knownCategory?.title ?? (active?.categoryId === category ? active.categoryTitle : '')
  const canResume = !!creator && (progress.remaining > 0 || progress.hasMore) && active?.channelId === creator.id &&
    active.categoryId === category && (active.years ?? defaultYears) === years && (active.format ?? 'all') === format
  const unavailable = importing || blocked
  return (
    <main className="archive discover">
      <div className="section-header"><div><h1>Discover creators</h1><p>Build a review queue from public uploads in your chosen time period.</p></div></div>
      <form className="archive-filters" onSubmit={async event => {
        event.preventDefault()
        if (searching || importing || !query.trim()) return
        setError('')
        setResult(undefined)
        setChosen('')
        setSearching(true)
        try {
          const items = await searchCreators(query.trim())
          setResult(items)
          if (items.length === 1) setChosen(items[0].id)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : 'Search failed.')
        } finally {
          setSearching(false)
        }
      }}>
        <label className="creator-query">Creator name or @handle
          <input type="search" value={query} maxLength={120} required
            disabled={importing} onChange={event => setQuery(event.target.value)} placeholder="e.g. Marques Brownlee" />
        </label>
        <label>Domain
          <select value={category} onChange={event => setCategory(event.target.value)} disabled={importing}>
            <option value="">All categories</option>
            {category && !knownCategory && categoryTitle && <option value={category}>{categoryTitle}</option>}
            {categories.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <label>Time period
          <select value={years} disabled={importing} onChange={event => {
            const value = event.target.value
            setYears(lookbackYears.find(year => String(year) === value) ?? defaultYears)
          }}>
            {lookbackYears.map(year => <option key={year} value={year}>{periodLabel(year)}</option>)}
          </select>
        </label>
        <label>Video format
          <select value={format} onChange={event => {
            const value = event.target.value
            setFormat(videoFormats.find(option => option.value === value)?.value ?? 'all')
          }} disabled={importing}>
            {videoFormats.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <button className="quiet" disabled={searching || importing}>{searching ? 'Searching…' : 'Search YouTube'}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {result?.length === 0 && <p role="status">No channels matched. Try the creator’s exact @handle.</p>}
      {!!result?.length && <div className="archive-filters">
        <label>Creator channel
          <select value={chosen} onChange={event => setChosen(event.target.value)} disabled={importing}>
            <option value="">Choose a channel</option>
            {result.map(item => <option key={item.id} value={item.id}>{item.title}{item.handle ? ` (${item.handle})` : ''}</option>)}
          </select>
        </label>
      </div>}
      {categoryError && <p role="status">{categoryError}</p>}
      {creator && (
        <section className="queue-confirmation" aria-labelledby="queue-confirmation-title">
          <h2 id="queue-confirmation-title">Confirm your queue</h2>
          <dl>
            <div><dt>Creator</dt><dd><a href={`https://www.youtube.com/channel/${creator.id}`} target="_blank" rel="noreferrer">{creator.title}</a></dd></div>
            <div><dt>Domain</dt><dd>{categoryTitle || 'All categories'}</dd></div>
            <div><dt>Time period</dt><dd>{periodLabel(years)}</dd></div>
            <div><dt>Video format</dt><dd>{videoFormatLabel(format)}</dd></div>
          </dl>
          {canResume && <p>{progress.rated} of {progress.total} rated · {progress.remaining} ready to review</p>}
          <div className="archive-actions">
            <button className="quiet primary" disabled={unavailable} onClick={() => {
              void onImport({ channelId: creator.id, title: creator.title, categoryId: category, categoryTitle, years, format })
            }}>{importing ? 'Importing…' : 'Import this'}</button>
            {canResume && <button className="quiet" disabled={unavailable} onClick={onResume}>Resume review</button>}
          </div>
        </section>
      )}
      <div className="discover-options">
        <button className="text-button" disabled={unavailable} onClick={() => file.current?.click()}>Import JSON list</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={event => {
          const selected = event.target.files?.[0]
          event.target.value = ''
          if (selected) void onImportList(selected)
        }} />
      </div>
    </main>
  )
}
