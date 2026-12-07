export const lookbackYears = [1, 2, 3, 4, 5] as const
export type LookbackYears = (typeof lookbackYears)[number]
export const defaultYears = 2

export function periodLabel(years: LookbackYears = defaultYears) {
  return years === 1 ? 'Past year' : `Past ${years} years`
}
