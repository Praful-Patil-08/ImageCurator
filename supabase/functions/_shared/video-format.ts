export const videoFormats = [
  { value: 'all', label: 'All videos' },
  { value: 'full', label: 'Full videos' },
  { value: 'shorts', label: 'Shorts' },
] as const

export type VideoFormat = (typeof videoFormats)[number]['value']
export type DetectedVideoFormat = Exclude<VideoFormat, 'all'> | 'unknown'

export function videoFormatLabel(format: VideoFormat = 'all') {
  return videoFormats.find(option => option.value === format)?.label ?? 'All videos'
}
