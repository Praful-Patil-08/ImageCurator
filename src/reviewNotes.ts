import { currentRatings } from './review.ts'
import type { Rating, Review } from './review.ts'

export const traits = [
  ['one focal point', /\b(?:single|one|clear|strong) focal point\b/i],
  ['several focal points', /\b(?:several|multiple|competing) focal points?\b/i],
  ['no clear focal point', /\b(?:no clear|no|weak) focal point\b/i],
  ['legible text', /\b(?:legible text|readable (?:text|type|typography))\b/i],
  ['hard-to-read text', /\b(?:hard.to.read text|unreadable text|poor typography)\b/i],
  ['no text', /\bno text\b/i],
  ['sparse layout', /\b(?:sparse layout|minimal layout|clean composition)\b/i],
  ['moderately filled layout', /\bmoderately filled layout\b/i],
  ['dense layout', /\b(?:dense layout|cluttered composition|cluttered layout)\b/i],
  ['strong separation', /\b(?:strong separation|good contrast|strong contrast)\b/i],
  ['weak separation', /\b(?:weak separation|weak contrast|low contrast)\b/i],
] as const

const groups = [[2, 1, 0], [4, 5, 3], [8, 7, 6], [10, 9]]
const assisted = '[Laya seen]'

export function noteTraits(note: string) {
  return groups.flatMap(group => {
    const match = group.find(index => traits[index][1].test(note))
    return match === undefined ? [] : [traits[match][0]]
  })
}

export function ratingNote(reason: string, trait: string, sawHint: boolean) {
  const prefix = [sawHint ? assisted : '', trait && !noteTraits(reason).some(value => value === trait) ? trait : '']
    .filter(Boolean).join(' · ')
  return [prefix, reason.trim()].filter(Boolean).join(' · ').slice(0, 240)
}

export function reviewerExamples(reviews: Review[], item: string) {
  return currentRatings(reviews).flatMap(review => {
    if (review.item === item || review.reason?.startsWith(assisted)) return []
    const features = noteTraits(review.reason ?? '')
    return features.length ? [{ features, rating: review.choice }] : []
  })
}

export function matchingRatings(examples: ReturnType<typeof reviewerExamples>, trait: string) {
  const counts: Record<Rating, number> = { Bad: 0, Average: 0, Good: 0 }
  for (const example of examples) if (example.features.some(feature => feature === trait)) counts[example.rating]++
  return counts
}

export function historySuggestion(counts: Record<Rating, number>) {
  const total = counts.Bad + counts.Average + counts.Good
  return (['Bad', 'Average', 'Good'] as const).find(label => counts[label] >= 3 && counts[label] * 3 >= total * 2)
}
