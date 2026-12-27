/** Справочные сроки никогда не меняют частоту сигналов недели. */
export type LayerKind = 'planting' | 'development' | 'harvest' | 'care' | 'observation'
export type CalendarLayer = {
  kind: LayerKind
  title: string
  start: string
  end: string
  precision: string
  condition?: string
  guidance?: string
  nutrients?: string[]
  variant?: string
  phase_id?: string
  issue_id?: string
  year_offset: number
  source_ref: string
  content_version: string
}
export type Availability = {
  issue_id: string
  week_start?: string
  can_open_issue: boolean
  has_description?: boolean
  can_open_advice: boolean
  reason:
    'available' | 'no_signal' | 'insufficient_data' | 'not_reviewed' | 'version_mismatch' | 'unavailable'
}
export type Issue = {
  issue_id: string
  title: string
  type: 'disease' | 'pest' | 'disorder'
  condition?: string
}
export type SubstanceEntry = {
  name: string
  kind: 'substance' | 'organism'
  issue_ids: string[]
}
export type Product = {
  product_id: string
  title: string
  form: string
  composition: string
  restrictions: string
  source: string
  instruction_url: string
  checked_at: string
}
export type ReviewedAdvice = {
  advice_id?: string
  revision?: number
  status: 'pending' | 'demo' | 'reviewed' | 'unavailable'
  reason: Availability['reason']
  checks: string[]
  actions: string[]
  active_substances: string[]
  sources: string[]
  products: Product[]
  note: string
}
export type IssueDetails = Issue & {
  summary?: string
  symptoms?: string[]
  sources?: string[]
  advice?: ReviewedAdvice
}
