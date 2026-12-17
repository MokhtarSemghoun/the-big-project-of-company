// Production reports API client. All figures are server-side MySQL aggregations;
// the frontend never estimates or combines systems by itself.

const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') || 'http://localhost:3000'

export type ReportSource = 'new' | 'legacy' | 'all'
export type Granularity = 'day' | 'week' | 'month'

export type ReportMetrics = {
  records: number
  quantity: number
  weightKg: number | null
  accepted: number | null
  rejected: number | null
  qualityPercent: number | null
}

export type ReportSeriesPoint = ReportMetrics & {
  source: 'new' | 'legacy'
  period: string
  groupId: string | null
  groupLabel: string | null
}

export type ReportRow = {
  source: 'new' | 'legacy'
  id: string
  date: string
  shift: string
  workshopId: string | null
  workshopName: string | null
  lineId: string | null
  lineName: string | null
  productId: string | null
  product: string
  referenceId: string | null
  referenceCode: string | null
  quantity: number
  weightKg: number | null
  accepted: number | null
  rejected: number | null
  target?: number
  createdAt: string
}

export type ReportFilters = {
  source: ReportSource
  dateFrom: string
  dateTo: string
  workshopId: string
  lineId: string
  productId: string
  referenceId: string
  granularity: Granularity
}

async function request<T>(path: string): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/api/production-reports${path}`, { credentials: 'include' })
  } catch {
    throw new Error('Production reports API is unavailable.')
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.success === false) throw new Error(body.message || `Report request failed (${response.status}).`)
  return body.data as T
}

function query(filters: ReportFilters, extra: Record<string, string | number> = {}): string {
  const params = new URLSearchParams({ source: filters.source })
  if (filters.dateFrom) params.set('date_from', filters.dateFrom)
  if (filters.dateTo) params.set('date_to', filters.dateTo)
  if (filters.workshopId) params.set('workshop_id', filters.workshopId)
  if (filters.lineId) params.set('line_id', filters.lineId)
  if (filters.productId) params.set('product_id', filters.productId)
  if (filters.referenceId) params.set('reference_id', filters.referenceId)
  for (const [key, value] of Object.entries(extra)) params.set(key, String(value))
  return `?${params.toString()}`
}

export async function fetchSummary(filters: ReportFilters): Promise<Record<'new' | 'legacy', ReportMetrics>> {
  const data = await request<Record<string, ReportMetrics>>(`/summary${query(filters)}`)
  return { new: data.new ?? emptyMetrics(), legacy: data.legacy ?? emptyMetrics() }
}

export async function fetchTimeseries(filters: ReportFilters): Promise<ReportSeriesPoint[]> {
  const data = await request<{ series: ReportSeriesPoint[] }>(`/timeseries${query(filters, { granularity: filters.granularity })}`)
  return data.series
}

export async function fetchBreakdown(filters: ReportFilters, group: string): Promise<ReportSeriesPoint[]> {
  const data = await request<{ rows: ReportSeriesPoint[] }>(`/breakdown${query(filters, { group })}`)
  return data.rows
}

export async function fetchRankings(filters: ReportFilters, group: 'line' | 'product'): Promise<Record<string, ReportSeriesPoint[]>> {
  const data = await request<{ perSource: Record<string, ReportSeriesPoint[]> }>(`/rankings${query(filters, { group })}`)
  return data.perSource
}

export async function fetchDetail(filters: ReportFilters, source: 'new' | 'legacy', page: number, pageSize = 50): Promise<{ rows: ReportRow[]; total: number }> {
  return request(`/detail${query({ ...filters, source }, { page, pageSize })}`)
}

export function emptyMetrics(): ReportMetrics {
  return { records: 0, quantity: 0, weightKg: null, accepted: null, rejected: null, qualityPercent: null }
}
