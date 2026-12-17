// Production workspace service backed by the live production API.
// All requests use the same cookie session as the rest of the application.
// Field mapping lives here so UI components never depend on backend naming.

const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') || 'http://localhost:3000'

export type ProductionLine = {
  id: string
  workshopId: string
  code: string
  name: string
  position: number
  active: boolean
  placeholder: boolean
}

export type WorkshopProduct = {
  id: string
  workshopId: string
  code: string
  name: string
  type: string
  active: boolean
  placeholder: boolean
}

export type ProductReference = {
  id: string
  productId: string
  code: string
  name: string
  weightKg: number | null
  active: boolean
  placeholder: boolean
}

export type ProductionMachine = {
  id: string
  code: string
  name: string
  workshopId: string
}

export type ProductionEntry = {
  id: string
  workshopId: string
  workshopName: string
  lineId: string | null
  lineName: string | null
  productId: string
  productName: string
  referenceId: string | null
  referenceCode: string | null
  quantity: number
  weightKg: number | null
  targetQuantity: number | null
  acceptedQuantity: number | null
  rejectedQuantity: number | null
  shift: 'day' | 'evening' | 'night'
  productionDate: string
  recordedAt: string
  note: string
}

export const PRODUCTION_DATA_SOURCE = 'api' as const

export type ApiErrorCode =
  | 'duplicate-code'
  | 'invalid-input'
  | 'not-found'
  | 'inactive-product'
  | 'reference-mismatch'
  | 'cross-workshop'
  | 'idempotency-conflict'
  | 'api-error'

export class ProductionApiError extends Error {
  code: ApiErrorCode
  status: number

  constructor(code: ApiErrorCode, message: string, status: number) {
    super(message)
    this.name = 'ProductionApiError'
    this.code = code
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    })
  } catch {
    throw new ProductionApiError('api-error', 'The production API is unavailable.', 0)
  }
  let result: { success?: boolean; data?: T; message?: string; code?: string } = {}
  try { result = await response.json() as typeof result } catch { /* non-JSON error */ }
  if (!response.ok || result.success === false) {
    const code = (result.code ?? 'api-error') as ApiErrorCode
    throw new ProductionApiError(code, result.message ?? 'The production request failed.', response.status)
  }
  return result.data as T
}

const text = (value: unknown) => (typeof value === 'string' ? value : String(value ?? ''))
const active = (value: unknown) => Number(value) === 1 || value === true
const nullableNumber = (value: unknown) => (value === null || value === undefined || value === '' ? null : Number(value))

function mapLine(row: Record<string, unknown>): ProductionLine {
  return {
    id: text(row.id), workshopId: text(row.workshop_id), code: text(row.code), name: text(row.name),
    position: Number(row.position ?? 0), active: active(row.is_active), placeholder: false,
  }
}

function mapProduct(row: Record<string, unknown>): WorkshopProduct {
  return {
    id: text(row.id), workshopId: text(row.workshop_id), code: text(row.product_code ?? row.code),
    name: text(row.product_name ?? row.name), type: text(row.product_type ?? row.type) || 'standard',
    active: active(row.is_active), placeholder: false,
  }
}

function mapReference(row: Record<string, unknown>): ProductReference {
  return {
    id: text(row.id), productId: text(row.product_id), code: text(row.reference_code ?? row.code),
    name: text(row.reference_name ?? row.name), weightKg: nullableNumber(row.weight),
    active: active(row.is_active), placeholder: false,
  }
}

function mapEntry(row: Record<string, unknown>): ProductionEntry {
  return {
    id: text(row.id),
    workshopId: text(row.workshopId ?? row.workshop_id),
    workshopName: text(row.workshopName ?? row.workshop_name),
    lineId: (row.lineId ?? row.line_id) == null ? null : text(row.lineId ?? row.line_id),
    lineName: (row.lineName ?? row.line_name) == null ? null : text(row.lineName ?? row.line_name),
    productId: text(row.productId ?? row.product_id),
    productName: text(row.productName ?? row.product_name),
    referenceId: (row.referenceId ?? row.reference_id) == null ? null : text(row.referenceId ?? row.reference_id),
    referenceCode: (row.referenceCode ?? row.reference_code) == null ? null : text(row.referenceCode ?? row.reference_code),
    quantity: Number(row.quantity),
    weightKg: nullableNumber(row.weightKg ?? row.weight),
    targetQuantity: nullableNumber(row.targetQuantity ?? row.target_quantity),
    acceptedQuantity: nullableNumber(row.acceptedQuantity ?? row.accepted_quantity),
    rejectedQuantity: nullableNumber(row.rejectedQuantity ?? row.rejected_quantity),
    shift: (row.shift === 'evening' || row.shift === 'night' ? row.shift : 'day') as ProductionEntry['shift'],
    productionDate: text(row.productionDate ?? row.production_date).split('T')[0],
    recordedAt: text(row.recordedAt ?? row.recorded_at ?? row.created_at),
    note: text(row.note ?? row.notes),
  }
}

export function isLaouateWorkshop(name: string | null | undefined): boolean {
  return typeof name === 'string' && name.toUpperCase().includes('LAOUAT')
}

export async function fetchCatalog(workshopId?: string): Promise<{
  lines: ProductionLine[]
  products: WorkshopProduct[]
  references: ProductReference[]
}> {
  const suffix = workshopId ? `?workshop_id=${encodeURIComponent(workshopId)}` : ''
  const data = await request<{ lines: Record<string, unknown>[]; products: Record<string, unknown>[]; references: Record<string, unknown>[] }>(`/api/production/catalog${suffix}`)
  return {
    lines: (data.lines ?? []).map(mapLine),
    products: (data.products ?? []).map(mapProduct),
    references: (data.references ?? []).map(mapReference),
  }
}

export async function fetchMachines(workshopId: string): Promise<ProductionMachine[]> {
  const rows = await request<Record<string, unknown>[]>(`/api/production/machines?workshop_id=${encodeURIComponent(workshopId)}`)
  return rows.map(row => ({
    id: text(row.id), code: text(row.code), name: text(row.name), workshopId: text(row.workshop_id),
  }))
}

export async function fetchLineProducts(lineId: string): Promise<WorkshopProduct[]> {
  const rows = await request<Record<string, unknown>[]>(`/api/production/lines/${encodeURIComponent(lineId)}/products`)
  return rows.map(mapProduct)
}

export async function createLine(input: { workshopId: string; code: string; name: string }): Promise<ProductionLine> {
  const row = await request<Record<string, unknown>>('/api/production/lines', {
    method: 'POST',
    body: JSON.stringify({ workshop_id: input.workshopId, code: input.code, name: input.name }),
  })
  return mapLine(row)
}

export async function updateLine(id: string, input: { code?: string; name?: string; active?: boolean }): Promise<void> {
  await request(`/api/production/lines/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.active !== undefined ? { is_active: input.active ? 1 : 0 } : {}),
    }),
  })
}

export async function createProduct(input: { workshopId: string; code: string; name: string; type?: string; lineId?: string | null }): Promise<WorkshopProduct> {
  const row = await request<Record<string, unknown>>('/api/production/workshop-products', {
    method: 'POST',
    body: JSON.stringify({
      workshop_id: input.workshopId, product_code: input.code,
      product_name: input.name, product_type: input.type,
      ...(input.lineId ? { line_id: input.lineId } : {}),
    }),
  })
  return mapProduct(row)
}

export async function updateProduct(id: string, input: { code?: string; name?: string; active?: boolean }): Promise<void> {
  await request(`/api/production/workshop-products/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({
      ...(input.code !== undefined ? { product_code: input.code } : {}),
      ...(input.name !== undefined ? { product_name: input.name } : {}),
      ...(input.active !== undefined ? { is_active: input.active ? 1 : 0 } : {}),
    }),
  })
}

export async function createReference(input: { productId: string; code: string; name: string; weightKg: number | null }): Promise<ProductReference> {
  const row = await request<Record<string, unknown>>('/api/production/references', {
    method: 'POST',
    body: JSON.stringify({
      product_id: input.productId, reference_code: input.code,
      reference_name: input.name, weight: input.weightKg,
    }),
  })
  return mapReference(row)
}

export async function updateReference(id: string, input: { code?: string; name?: string; weightKg?: number | null; active?: boolean }): Promise<void> {
  await request(`/api/production/references/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({
      ...(input.code !== undefined ? { reference_code: input.code } : {}),
      ...(input.name !== undefined ? { reference_name: input.name } : {}),
      ...(input.weightKg !== undefined ? { weight: input.weightKg } : {}),
      ...(input.active !== undefined ? { is_active: input.active ? 1 : 0 } : {}),
    }),
  })
}

export async function listEntries(): Promise<ProductionEntry[]> {
  const rows = await request<Record<string, unknown>[]>('/api/production/entries')
  return rows.map(mapEntry)
}

export async function recordEntry(input: {
  workshopId: string
  workshopName: string
  lineId: string | null
  machineId: string | null
  productId: string
  quantity: number
  weightKg: number | null
  targetQuantity: number | null
  acceptedQuantity: number | null
  rejectedQuantity: number | null
  shift: 'day' | 'evening' | 'night'
  productionDate: string
  recordedAt: string
  note: string
}): Promise<ProductionEntry> {
  const row = await request<Record<string, unknown>>('/api/production/entries', {
    method: 'POST',
    body: JSON.stringify({
      idempotency_key: crypto.randomUUID(),
      workshop_id: input.workshopId,
      product_id: input.productId,
      line_id: input.lineId,
      machine_id: input.machineId,
      quantity: input.quantity,
      weight: input.weightKg,
      target_quantity: input.targetQuantity,
      accepted_quantity: input.acceptedQuantity,
      rejected_quantity: input.rejectedQuantity,
      shift: input.shift,
      recorded_at: input.recordedAt,
      note: input.note,
    }),
  })
  return mapEntry(row)
}
