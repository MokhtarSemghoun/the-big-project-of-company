import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle, ClipboardList, Eye, Factory, Layers, PackagePlus, Pencil, Plus, RefreshCw,
  Ruler, Search, Tags, X,
} from 'lucide-react'
import { useApp } from '../app/AppProvider'
import { useTranslation } from '../hooks/useTranslation'
import { Modal } from '../components/ui/Modal'
import { PageHeader } from '../components/ui/PageHeader'
import { localizedWorkshopName } from '../utils/format'
import {
  ProductionApiError, createLine, createProduct, createReference,
  fetchCatalog, fetchLineProducts, fetchMachines, isLaouateWorkshop, listEntries, recordEntry, updateLine, updateProduct, updateReference,
  type ProductReference, type ProductionEntry, type ProductionLine, type ProductionMachine, type WorkshopProduct,
} from '../services/production'

type Tab = 'entry' | 'catalog' | 'log'
type Shift = 'day' | 'evening' | 'night'
type LoadStatus = 'loading' | 'ready' | 'error'
type CatalogueKind = 'line' | 'product' | 'reference'

type Catalogue = {
  lines: ProductionLine[]
  products: WorkshopProduct[]
  references: ProductReference[]
}

type Editor = {
  kind: CatalogueKind
  id: string | null
  code: string
  name: string
  type: string
  lineId: string | null
  weight: string
}

const today = () => {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const nowTime = () => {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const isLaouate = (workshop: { name: string; nameEn: string; nameFr: string }) =>
  isLaouateWorkshop(workshop.name) || isLaouateWorkshop(workshop.nameEn) || isLaouateWorkshop(workshop.nameFr)

const emptyForm = () => ({
  workshopId: '', lineId: '', machineId: '', productId: '',
  quantity: '1', weight: '', target: '', accepted: '', rejected: '',
  date: today(), time: nowTime(), shift: 'day' as Shift, note: '',
})

const emptyCatalogue = (): Catalogue => ({ lines: [], products: [], references: [] })

export default function ProductionWorkspacePage() {
  const { workshops, language, showToast } = useApp()
  const { t, isRtl } = useTranslation()
  const ar = language === 'ar'
  const fr = language === 'fr'
  const tx = (en: string, frText: string, arText: string) => (ar ? arText : fr ? frText : en)
  const fmt = (value: number) => new Intl.NumberFormat(ar ? 'ar-DZ' : fr ? 'fr-DZ' : 'en-US', { maximumFractionDigits: 3 }).format(value)
  const numOr = (value: string) => (value.trim() === '' ? null : Number(value))
  const arrow = isRtl ? '←' : '→'
  const locale = ar ? 'ar-DZ' : fr ? 'fr-DZ' : 'en-US'

  const [status, setStatus] = useState<LoadStatus>('loading')
  const [loadError, setLoadError] = useState('')
  const [tab, setTab] = useState<Tab>('entry')
  const [catalog, setCatalog] = useState<Catalogue>(emptyCatalogue)
  const [entries, setEntries] = useState<ProductionEntry[]>([])
  const [form, setForm] = useState(emptyForm)
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [editorError, setEditorError] = useState('')
  const [editorSaving, setEditorSaving] = useState(false)
  const [catalogError, setCatalogError] = useState('')
  const [selectedProductId, setSelectedProductId] = useState('')
  const [detail, setDetail] = useState<ProductionEntry | null>(null)
  const [search, setSearch] = useState('')
  const [workshopFilter, setWorkshopFilter] = useState('all')
  const [machines, setMachines] = useState<ProductionMachine[]>([])
const [lineProducts, setLineProducts] = useState<WorkshopProduct[]>([])
  const [shiftFilter, setShiftFilter] = useState<'all' | Shift>('all')

  const laouateWorkshop = useMemo(() => workshops.find(isLaouate), [workshops])
  const catalogueWorkshopId = laouateWorkshop?.id ?? ''

  function describeError(error: unknown, fallback: string) {
    if (error instanceof ProductionApiError) {
      if (error.code === 'duplicate-code') {
        return tx('This code is already used in the catalogue.', 'Ce code existe déjà dans le catalogue.', 'هذا الرمز مستخدم بالفعل في الكتالوج.')
      }
      if (error.code === 'not-found') {
        return tx('The selected record no longer exists.', 'L’élément sélectionné n’existe plus.', 'العنصر المحدد لم يعد موجودًا.')
      }
      if (error.code === 'inactive-product') {
        return tx('The selected product is inactive.', 'Le produit sélectionné est inactif.', 'المنتج المحدد غير نشط.')
      }
      if (error.code === 'reference-mismatch') {
        return tx('The reference does not belong to the selected product.', 'La référence n’appartient pas au produit sélectionné.', 'المرجع لا يتبع المنتج المحدد.')
      }
      if (error.code === 'cross-workshop') {
        return tx('You may only access your assigned workshop.', 'Vous ne pouvez accéder qu’à votre atelier.', 'يمكنك الوصول إلى ورشتك فقط.')
      }
      if (error.code === 'idempotency-conflict') {
        return tx('This request key was used for a different record.', 'Cette clé a déjà été utilisée pour un autre enregistrement.', 'تم استخدام هذا المفتاح لسجل آخر.')
      }
      return error.message || fallback
    }
    return fallback
  }

  const refresh = useCallback(async () => {
    const [nextCatalog, nextEntries] = await Promise.all([
      fetchCatalog(catalogueWorkshopId || undefined), listEntries(),
    ])
    setCatalog(nextCatalog)
    setEntries(nextEntries)
    setSelectedProductId(current => (
      nextCatalog.products.some(product => product.id === current) ? current : (nextCatalog.products[0]?.id ?? '')
    ))
  }, [catalogueWorkshopId])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setStatus('loading')
      try {
        await refresh()
        if (!cancelled) setStatus('ready')
      } catch (error) {
        if (cancelled) return
        setLoadError(error instanceof Error ? error.message : '')
        setStatus('error')
      }
    })()
    return () => { cancelled = true }
  }, [refresh])

  const selectedWorkshop = workshops.find(w => w.id === form.workshopId)
  const showLines = !!selectedWorkshop && isLaouate(selectedWorkshop)

  const activeProducts = useMemo(() => {
    if (!selectedWorkshop) return []
    if (isLaouate(selectedWorkshop)) {
      // When a production line is selected, show only products linked to that line.
      if (form.lineId) return lineProducts.filter(p => p.active)
      return catalog.products.filter(p => p.active)
    }
    return catalog.products.filter(p => p.active && p.workshopId === selectedWorkshop.id)
  }, [catalog.products, lineProducts, selectedWorkshop, form.lineId])

  const activeLine = catalog.lines.find(l => l.id === form.lineId) ?? null

  useEffect(() => {
    let cancelled = false
    if (!form.workshopId) return
    void fetchMachines(form.workshopId).then(rows => {
      if (!cancelled) setMachines(rows)
    }).catch(() => { if (!cancelled) setMachines([]) })
    return () => { cancelled = true }
  }, [form.workshopId])

  // Fetch products linked to the selected production line.
  useEffect(() => {
    let cancelled = false
    if (showLines && form.lineId) {
      void fetchLineProducts(form.lineId).then(rows => {
        if (!cancelled) setLineProducts(rows)
      }).catch(() => { if (!cancelled) setLineProducts([]) })
    } else {
      setLineProducts([])
    }
    return () => { cancelled = true }
  }, [showLines, form.lineId])

  // Reset product and reference when the line changes.
  useEffect(() => {
    setForm(current => ({ ...current, productId: '', weight: '' }))
  }, [form.lineId])

  function updateForm(patch: Partial<ReturnType<typeof emptyForm>>) {
    setForm(current => ({ ...current, ...patch }))
  }

  async function submitEntry(event: FormEvent) {
    event.preventDefault()
    setFormError('')
    if (!selectedWorkshop || !form.productId || !form.date) {
      setFormError(t('pwRequired'))
      return
    }
    if (showLines && !form.lineId) {
      setFormError(tx('Select a production line for LAOUATE.', 'Sélectionnez une ligne de production pour LAOUATE.', 'اختر خط إنتاج لـLAOUATE.'))
      return
    }
    if (!showLines && form.lineId) {
      setFormError(tx('Lines are only available in LAOUATE.', 'Les lignes sont réservées à LAOUATE.', 'الخطوط متاحة في LAOUATE فقط.'))
      return
    }
    const quantity = Number(form.quantity)
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setFormError(tx('Quantity must be a number greater than zero.', 'La quantité doit être supérieure à zéro.', 'يجب أن تكون الكمية أكبر من صفر.'))
      return
    }
    const target = numOr(form.target)
    const accepted = numOr(form.accepted)
    const rejected = numOr(form.rejected)
    if ([target, accepted, rejected].some(v => v !== null && (!Number.isFinite(v) || v < 0))) {
      setFormError(tx('Optional quantities must be zero or positive.', 'Les quantités facultatives doivent être positives.', 'الكميات الاختيارية يجب أن تكون صفرًا أو أكبر.'))
      return
    }
    if ((accepted ?? 0) + (rejected ?? 0) > quantity) {
      setFormError(t('pwInvalidQuality'))
      return
    }
    const weight = numOr(form.weight)
    if (weight !== null && (!Number.isFinite(weight) || weight <= 0)) {
      setFormError(tx('Weight must be a positive number.', 'Le poids doit être positif.', 'يجب أن يكون الوزن رقمًا موجبًا.'))
      return
    }
    if (form.date > today()) {
      setFormError(tx('Production date cannot be in the future.', 'La date ne peut pas être future.', 'لا يمكن أن يكون تاريخ الإنتاج في المستقبل.'))
      return
    }

    setSubmitting(true)
    let saved: ProductionEntry | null = null
    try {
      saved = await recordEntry({
        workshopId: selectedWorkshop.id,
        workshopName: selectedWorkshop.name,
        lineId: showLines && form.lineId ? form.lineId : null,
        machineId: form.machineId || null,
        productId: form.productId,
        quantity,
        weightKg: weight,
        targetQuantity: target,
        acceptedQuantity: accepted,
        rejectedQuantity: rejected,
        shift: form.shift,
        productionDate: form.date,
        recordedAt: `${form.date} ${form.time}:00`,
        note: form.note.trim(),
      })
    } catch (error) {
      setFormError(describeError(error, tx('Could not add this entry.', 'Impossible d’ajouter cette saisie.', 'تعذرت إضافة هذا الإدخال.')))
      setSubmitting(false)
      return
    }

    setForm(current => ({
      ...current,
      quantity: '1', weight: '', target: '', accepted: '', rejected: '', note: '',
    }))
    showToast(`${t('pwRecorded')} ${saved.quantity} × ${saved.productName}`)

    try {
      setEntries(await listEntries())
    } catch (error) {
      const message = describeError(error, tx('The entry was saved, but the log could not be refreshed.', 'L’entrée a été enregistrée, mais le journal n’a pas pu être actualisé.', 'تم حفظ الإدخال، لكن تعذر تحديث السجل.'))
      setFormError(message)
      showToast(message)
    } finally {
      setSubmitting(false)
    }
  }

  function openEditor(kind: CatalogueKind, row?: ProductionLine | WorkshopProduct | ProductReference) {
    setEditorError('')
    if (!row) {
      setEditor({ kind, id: null, code: '', name: '', type: '', lineId: null, weight: '' })
      return
    }
    setEditor({
      kind,
      id: row.id,
      code: row.code,
      name: row.name,
      type: kind === 'product' && 'type' in row ? String(row.type) : '',
      lineId: kind === 'product' ? null : null,
      weight: kind === 'reference' && 'weightKg' in row && row.weightKg != null ? String(row.weightKg) : '',
    })
  }

  async function saveEditor(event: FormEvent) {
    event.preventDefault()
    if (!editor) return
    setEditorError('')

    const weight = editor.weight.trim() === '' ? null : Number(editor.weight)
    if (editor.kind === 'reference' && weight !== null && (!Number.isFinite(weight) || weight <= 0)) {
      setEditorError(tx('Weight must be a positive number.', 'Le poids doit être positif.', 'يجب أن يكون الوزن رقمًا موجبًا.'))
      return
    }
    if (editor.kind === 'product' && !editor.id && !editor.lineId) {
      setEditorError(tx('Select a production line for this product.', 'Sélectionnez une ligne de production pour ce produit.', 'اختر خط إنتاج لهذا المنتج.'))
      return
    }

    setEditorSaving(true)
    try {
      if (editor.kind === 'line') {
        if (editor.id) await updateLine(editor.id, { code: editor.code, name: editor.name })
        else await createLine({ workshopId: catalogueWorkshopId, code: editor.code, name: editor.name })
      } else if (editor.kind === 'product') {
        if (editor.id) await updateProduct(editor.id, { code: editor.code, name: editor.name })
        else await createProduct({ workshopId: catalogueWorkshopId, code: editor.code, name: editor.name, type: editor.type, lineId: editor.lineId || null })
      } else if (editor.id) {
        await updateReference(editor.id, { code: editor.code, name: editor.name, weightKg: weight })
      } else {
        if (!selectedProductId) {
          setEditorError(t('pwNoProducts'))
          return
        }
        await createReference({ productId: selectedProductId, code: editor.code, name: editor.name, weightKg: weight })
      }
      await refresh()
      setEditor(null)
      showToast(t('pwMockSaved'))
    } catch (error) {
      setEditorError(describeError(error, tx('Could not save this entry.', 'Impossible d’enregistrer.', 'تعذر الحفظ.')))
    } finally {
      setEditorSaving(false)
    }
  }

  async function toggleActive(kind: CatalogueKind, row: ProductionLine | WorkshopProduct | ProductReference) {
    setCatalogError('')
    try {
      if (kind === 'line') await updateLine(row.id, { active: !row.active })
      else if (kind === 'product') await updateProduct(row.id, { active: !row.active })
      else await updateReference(row.id, { active: !row.active })
      await refresh()
      showToast(t('pwMockSaved'))
    } catch (error) {
      setCatalogError(describeError(error, tx('Could not change the status.', 'Impossible de changer le statut.', 'تعذر تغيير الحالة.')))
    }
  }

  const selectedProduct = catalog.products.find(p => p.id === selectedProductId) ?? null
  const selectedProductReferences = catalog.references.filter(r => r.productId === selectedProductId)

  const filteredEntries = useMemo(() => {
    const term = search.trim().toLowerCase()
    return entries.filter(row => {
      if (workshopFilter !== 'all' && row.workshopId !== workshopFilter) return false
      if (shiftFilter !== 'all' && row.shift !== shiftFilter) return false
      if (!term) return true
      return `${row.productName} ${row.referenceCode ?? ''} ${row.lineName ?? ''} ${row.workshopName}`
        .toLowerCase().includes(term)
    })
  }, [entries, search, workshopFilter, shiftFilter])

  const filtersActive = search !== '' || workshopFilter !== 'all' || shiftFilter !== 'all'
  const totalQuantity = filteredEntries.reduce((sum, row) => sum + row.quantity, 0)
  const totalWeight = filteredEntries.reduce((sum, row) => sum + (row.weightKg ?? 0), 0)
  const totalAccepted = filteredEntries.reduce((sum, row) => sum + (row.acceptedQuantity ?? 0), 0)
  const totalRejected = filteredEntries.reduce((sum, row) => sum + (row.rejectedQuantity ?? 0), 0)

  const flowSteps = [
    { label: t('pwWorkshop'), done: !!form.workshopId },
    { label: t('pwLine'), done: showLines ? !!form.lineId : showLines },
    { label: t('pwProduct'), done: !!form.productId },
  ]

  const editorTitle = !editor ? '' : editor.kind === 'line'
    ? (editor.id ? t('pwEditLine') : t('pwAddLine'))
    : editor.kind === 'product'
      ? tx('Add / edit product', 'Ajouter / modifier un produit', 'إضافة / تعديل منتج')
      : tx('Add / edit reference', 'Ajouter / modifier une référence', 'إضافة / تعديل مرجع')

  return <section className="page-section">
    <PageHeader
      eyebrow="INDUSFLOW · PRODUCTION"
      title={t('pwTitle')}
      description={t('pwSubtitle')}
      action={<><span className="status-pill pw-preview-pill"><AlertTriangle size={13} />{t('pwPreviewData')}</span><Link className="button button-secondary" to="/production">{tx('Legacy records', 'Enregistrements existants', 'السجلات الحالية')}</Link></>}
    />

    <div className="operations-notice"><AlertTriangle size={18} /><div><strong>{tx('Connected to the production API', 'Connecté à l’API de production', 'متصل بواجهة برمجة الإنتاج')}</strong><p>{tx('Catalogue changes and production entries are saved through the backend. The legacy production records screen and its data remain untouched.', 'Les modifications du catalogue et les saisies sont enregistrées via le backend. L’ancien écran et ses données restent inchangés.', 'تُحفظ تغييرات الكتالوج وسجلات الإنتاج عبر الخادم الخلفي. شاشة السجلات القديمة وبياناتها لم تُمس.')}</p></div></div>

    {status === 'error' && <div className="panel pw-state-panel">
      <AlertTriangle size={24} />
      <strong>{t('pwLoadFailed')}</strong>
      <p>{loadError || t('pwPreviewBanner')}</p>
      <button className="button button-primary" onClick={() => { setStatus('loading'); void refresh().then(() => setStatus('ready')).catch(() => setStatus('error')) }}><RefreshCw size={15} />{t('pwRetry')}</button>
    </div>}

    {status === 'loading' && <div className="panel pw-state-panel"><RefreshCw className="pw-spin" size={24} /><strong>{t('pwLoading')}</strong></div>}

    {status === 'ready' && <>
      <div className="panel pw-tabs-panel">
        <div className="operations-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'entry'} className={`operations-tab ${tab === 'entry' ? 'active' : ''}`} onClick={() => setTab('entry')}><ClipboardList size={15} />{t('pwTabEntry')}</button>
          <button type="button" role="tab" aria-selected={tab === 'catalog'} className={`operations-tab ${tab === 'catalog' ? 'active' : ''}`} onClick={() => setTab('catalog')}><Layers size={15} />{t('pwTabCatalog')}</button>
          <button type="button" role="tab" aria-selected={tab === 'log'} className={`operations-tab ${tab === 'log' ? 'active' : ''}`} onClick={() => setTab('log')}><Factory size={15} />{t('pwTabLog')}<b>{entries.length}</b></button>
        </div>
      </div>

      {tab === 'entry' && <div className="pw-grid">
        <form className="panel pw-form" onSubmit={submitEntry}>
          <div className="panel-heading"><div><h2>{t('pwTabEntry')}</h2><p>{t('pwWeightAuto')}</p></div></div>
          <div className="form-grid pw-form-body">
            {/* Primary fields — blue */}
            <label className="field-label field-label-primary">{t('pwWeight')}<input type="number" min="0" step="0.001" value={form.weight} onChange={event => updateForm({ weight: event.target.value })} placeholder={tx('From reference', 'Depuis la référence', 'من المرجع')} /></label>
            <label className="field-label field-label-primary">{t('pwQuantity')} *<input type="number" min="0.001" step="0.001" value={form.quantity} onChange={event => updateForm({ quantity: event.target.value })} /></label>
            <label className="field-label field-label-primary">{t('pwProduct')} *<select value={form.productId} disabled={!selectedWorkshop || !activeProducts.length} onChange={event => setForm(current => ({ ...current, productId: event.target.value, weight: '' }))}><option value="">{t('pwSelect')}</option>{activeProducts.map(product => <option key={product.id} value={product.id}>{product.code} — {product.name}</option>)}</select></label>

            {/* Remaining fields */}
            <label className="field-label">{t('pwWorkshop')} *<select value={form.workshopId} onChange={event => { const value = event.target.value; setForm(current => ({ ...current, workshopId: value, lineId: '', machineId: '', productId: '', weight: '' })); setMachines([]) }}><option value="">{t('pwSelect')}</option>{workshops.map(w => <option key={w.id} value={w.id}>{localizedWorkshopName(w, language)}</option>)}</select></label>
            <label className="field-label">{t('pwDate')} *<input type="date" value={form.date} max={today()} onChange={event => updateForm({ date: event.target.value })} /></label>
            <label className="field-label">{t('pwTime')} *<input type="time" value={form.time} onChange={event => updateForm({ time: event.target.value })} /></label>

            {showLines && <label className="field-label">{t('pwLine')} *<select value={form.lineId} onChange={event => updateForm({ lineId: event.target.value })}><option value="">{`${t('pwSelect')} (${t('pwOptional')})`}</option>{catalog.lines.filter(l => l.active).map(line => <option key={line.id} value={line.id}>{line.code} — {line.name}</option>)}</select></label>}

            {!!machines.length && <label className="field-label">{t('machine')} ({t('pwOptional')})<select value={form.machineId} onChange={event => updateForm({ machineId: event.target.value })}><option value="">{t('pwSelect')}</option>{machines.map(machine => <option key={machine.id} value={machine.id}>{machine.code} — {machine.name}</option>)}</select></label>}

            <label className="field-label">{t('pwShift')}<select value={form.shift} onChange={event => updateForm({ shift: event.target.value as Shift })}><option value="day">{t('pwShiftDay')}</option><option value="evening">{t('pwShiftEvening')}</option></select></label>

            <label className="field-label">{t('pwTarget')}<input type="number" min="0" step="0.001" value={form.target} onChange={event => updateForm({ target: event.target.value })} /></label>
            <label className="field-label">{t('pwAccepted')}<input type="number" min="0" step="0.001" value={form.accepted} onChange={event => updateForm({ accepted: event.target.value })} /></label>
            <label className="field-label">{t('pwRejected')}<input type="number" min="0" step="0.001" value={form.rejected} onChange={event => updateForm({ rejected: event.target.value })} /></label>
            <label className="field-label form-full">
              {t('pwNote')}
              <textarea
                rows={2}
                maxLength={500}
                value={form.note}
                onChange={event => updateForm({ note: event.target.value })}
              />
            </label>
            {formError && <p className="pw-error form-full"><AlertTriangle size={14} />{formError}</p>}
            <div className="form-actions form-full">
              <span className="pw-save-note">{tx('Saved to the database.', 'Enregistré dans la base de données.', 'يُحفظ في قاعدة البيانات.')}</span>
              <button type="button" className="button button-secondary" onClick={() => { setForm(emptyForm()); setFormError('') }}>{t('cancel')}</button>
              <button type="submit" className="button button-primary" disabled={submitting}><Plus size={15} />{submitting ? t('pwLoading') : t('pwRecord')}</button>
            </div>
          </div>
        </form>

        <aside className="pw-side">
          <article className="panel">
            <div className="panel-heading"><div><h2>{tx('Selection flow', 'Séquence de sélection', 'تسلسل الاختيار')}</h2></div></div>
            <ol className="pw-flow">
              {flowSteps.map((step, index) => <li key={step.label} className={step.done ? 'done' : ''}>
                <span>{index + 1}</span><strong>{step.label}</strong>{index < flowSteps.length - 1 && <em>{arrow}</em>}
              </li>)}
            </ol>
            <ul className="pw-summary">
              <li><span>{t('pwWorkshop')}</span><strong>{selectedWorkshop ? localizedWorkshopName(selectedWorkshop, language) : '—'}</strong></li>
              <li><span>{t('pwLine')}</span><strong>{showLines ? activeLine?.name ?? `${t('pwSelect')} (${t('pwOptional')})` : tx('Not applicable', 'Non applicable', 'غير مطبق')}</strong></li>
              <li><span>{t('pwProduct')}</span><strong>{catalog.products.find(p => p.id === form.productId)?.code ?? '—'}</strong></li>
            </ul>
          </article>
          <article className="panel pw-side-note">
            <Ruler size={18} />
            <div><strong>{tx('Lines apply to LAOUATE only', 'Les lignes concernent uniquement LAOUATE', 'الخطوط تخص LAOUATE فقط')}</strong><p>{t('pwLinesHint')}</p></div>
          </article>
        </aside>
      </div>}

      {tab === 'catalog' && <>
        {catalogError && <p className="pw-error"><AlertTriangle size={14} />{catalogError}</p>}
        <div className="pw-grid">
          <div className="pw-side">
            <article className="panel">
              <div className="panel-heading"><div><h2>{t('pwLines')}</h2><p>{t('pwLinesHint')}</p></div><button type="button" className="button button-secondary" onClick={() => openEditor('line')}><Plus size={14} />{t('pwAddLine')}</button></div>
              <ul className="pw-line-list">
                {catalog.lines.map(line => <li key={line.id} className={line.active ? '' : 'inactive'}>
                  <span className="pw-line-code">{line.code}</span>
                  <div><strong>{line.name}</strong><small>{line.active ? t('pwActive') : t('pwInactive')} · {line.position}</small></div>
                  <div className="pw-row-actions">
                    <button type="button" className="icon-button" title={t('edit')} onClick={() => openEditor('line', line)}><Pencil size={14} /></button>
                    <button type="button" className="pw-toggle" onClick={() => void toggleActive('line', line)}>{line.active ? t('pwDeactivate') : t('pwActivate')}</button>
                  </div>
                </li>)}
                {!catalog.lines.length && <li className="pw-muted">{tx('No lines defined yet.', 'Aucune ligne définie.', 'لا توجد خطوط معرّفة بعد.')}</li>}
              </ul>
            </article>

            <article className="panel">
              <div className="panel-heading"><div><h2>{t('pwProducts')}</h2><p>{laouateWorkshop ? localizedWorkshopName(laouateWorkshop, language) : t('pwCatalogDesc')}</p></div><button type="button" className="button button-secondary" onClick={() => openEditor('product')} disabled={!laouateWorkshop}><PackagePlus size={14} />{t('pwAddProduct')}</button></div>
              <ul className="pw-select-list">
                {catalog.products.map(product => <li key={product.id} className={`${product.id === selectedProductId ? 'active' : ''} ${product.active ? '' : 'inactive'}`}>
                  <button type="button" onClick={() => setSelectedProductId(product.id)}><strong>{product.code}</strong><span>{product.name}</span></button>
                  <div className="pw-row-actions">
                    <button type="button" className="icon-button" title={t('edit')} onClick={() => openEditor('product', product)}><Pencil size={14} /></button>
                    <button type="button" className="pw-toggle" onClick={() => void toggleActive('product', product)}>{product.active ? t('pwDeactivate') : t('pwActivate')}</button>
                  </div>
                </li>)}
                {!catalog.products.length && <li className="pw-muted">{t('pwNoProducts')}</li>}
              </ul>
            </article>
          </div>

          <article className="panel">
            <div className="panel-heading"><div><h2>{t('pwReferences')}{selectedProduct ? ` · ${selectedProduct.code}` : ''}</h2><p>{t('pwCatalogDesc')}</p></div><button type="button" className="button button-secondary" onClick={() => openEditor('reference')} disabled={!selectedProductId}><Plus size={14} />{t('pwAddReference')}</button></div>
            <div className="operations-table-wrap">
              <table className="operations-table">
                <thead><tr><th>{t('pwCode')}</th><th>{t('pwLabel')}</th><th>{t('pwWeight')}</th><th>{t('status')}</th><th>{t('actions')}</th></tr></thead>
                <tbody>
                  {selectedProductReferences.map(reference => <tr key={reference.id}>
                    <td><strong>{reference.code}</strong></td>
                    <td>{reference.name}</td>
                    <td>{reference.weightKg != null ? fmt(reference.weightKg) : '—'}</td>
                    <td><span className="status-pill">{reference.active ? t('pwActive') : t('pwInactive')}</span></td>
                    <td><div className="pw-row-actions">
                      <button type="button" className="icon-button" title={t('edit')} onClick={() => openEditor('reference', reference)}><Pencil size={14} /></button>
                      <button type="button" className="pw-toggle" onClick={() => void toggleActive('reference', reference)}>{reference.active ? t('pwDeactivate') : t('pwActivate')}</button>
                    </div></td>
                  </tr>)}
                </tbody>
              </table>
            </div>
            {!selectedProductReferences.length && <div className="operations-empty"><Tags size={24} /><strong>{t('pwNoReferences')}</strong><span>{t('pwCatalogDesc')}</span></div>}
          </article>
        </div>
      </>}

      {tab === 'log' && <>
        <div className="metrics-grid">
          <article className="metric-card"><span className="metric-icon"><ClipboardList size={18} /></span><span className="metric-label">{t('pwTotalRecords')}</span><strong className="metric-value">{fmt(filteredEntries.length)}</strong></article>
          <article className="metric-card"><span className="metric-icon"><PackagePlus size={18} /></span><span className="metric-label">{t('pwTotalQuantity')}</span><strong className="metric-value">{fmt(totalQuantity)}</strong></article>
          <article className="metric-card"><span className="metric-icon"><Ruler size={18} /></span><span className="metric-label">{t('pwTotalWeight')}</span><strong className="metric-value">{fmt(totalWeight)}</strong></article>
          <article className="metric-card"><span className="metric-icon"><Tags size={18} /></span><span className="metric-label">{t('pwAccepted')} / {t('pwRejected')}</span><strong className="metric-value">{fmt(totalAccepted)} / {fmt(totalRejected)}</strong></article>
        </div>

        <article className="panel">
          <div className="panel-heading">
            <div><h2>{t('pwTabLog')}</h2><p>{t('pwLogDesc')}</p></div>
            <div className="pw-filters">
              <div className="table-tools pw-search"><Search size={15} /><input aria-label={t('pwSearch')} value={search} onChange={event => setSearch(event.target.value)} placeholder={t('pwSearch')} /></div>
              <select aria-label={t('workshop')} value={workshopFilter} onChange={event => setWorkshopFilter(event.target.value)}>
                <option value="all">{t('allWorkshops')}</option>
                {workshops.map(w => <option key={w.id} value={w.id}>{localizedWorkshopName(w, language)}</option>)}
              </select>
              <select aria-label={t('pwShift')} value={shiftFilter} onChange={event => setShiftFilter(event.target.value as 'all' | Shift)}>
                <option value="all">{t('pwAll')}</option>
                <option value="day">{t('pwShiftDay')}</option>
                <option value="evening">{t('pwShiftEvening')}</option>
                <option value="night">{t('pwShiftNight')}</option>
              </select>
              {filtersActive && <button type="button" className="button button-secondary" onClick={() => { setSearch(''); setWorkshopFilter('all'); setShiftFilter('all') }}><X size={14} />{t('pwClearFilters')}</button>}
            </div>
          </div>
          <div className="operations-table-wrap">
            <table className="operations-table">
              <thead><tr>
                {[tx('Date & time', 'Date et heure', 'التاريخ والوقت'), t('pwShift'), t('pwWorkshop'), t('pwLine'), t('pwProduct'), t('pwReference'), t('pwQuantity'), t('pwWeight'), t('actions')].map(header => <th key={header}>{header}</th>)}
              </tr></thead>
              <tbody>
                {filteredEntries.map(entry => <tr key={entry.id}>
                  <td>{entry.recordedAt ? new Date(entry.recordedAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }) : String(entry.productionDate).split('T')[0]}</td>
                  <td>{entry.shift === 'day' ? t('pwShiftDay') : entry.shift === 'evening' ? t('pwShiftEvening') : t('pwShiftNight')}</td>
                  <td>{workshops.find(w => w.id === entry.workshopId) ? localizedWorkshopName(workshops.find(w => w.id === entry.workshopId)!, language) : entry.workshopName}</td>
                  <td>{entry.lineName ?? '—'}</td>
                  <td><strong>{entry.productName}</strong></td>
                  <td>{entry.referenceCode ?? '—'}</td>
                  <td>{fmt(entry.quantity)}</td>
                  <td>{entry.weightKg != null ? fmt(entry.weightKg) : '—'}</td>
                  <td><button type="button" className="icon-button" title={t('pwDetails')} onClick={() => setDetail(entry)}><Eye size={15} /></button></td>
                </tr>)}
              </tbody>
            </table>
          </div>
          {!filteredEntries.length && <div className="operations-empty"><Factory size={24} /><strong>{entries.length ? tx('No entries match the filters.', 'Aucune saisie ne correspond aux filtres.', 'لا توجد إدخالات مطابقة للتصفية.') : t('pwEmpty')}</strong><span>{t('pwLogDesc')}</span></div>}
        </article>
      </>}
    </>}

    {editor && <Modal title={editorTitle} onClose={() => setEditor(null)}>
      <form className="form-grid" onSubmit={saveEditor}>
        <label className="field-label">{t('pwCode')} *<input autoFocus value={editor.code} maxLength={50} onChange={event => setEditor({ ...editor, code: event.target.value })} /></label>
        <label className="field-label">{t('pwLabel')} *<input value={editor.name} maxLength={200} onChange={event => setEditor({ ...editor, name: event.target.value })} /></label>
        {editor.kind === 'product' && <label className="field-label form-full">{t('pwType')} *<input value={editor.type} maxLength={100} onChange={event => setEditor({ ...editor, type: event.target.value })} placeholder={tx('Plaque / Rouleau / ...', 'Plaque / Rouleau / ...', 'لوحة / لفة / …')} /></label>}
        {editor.kind === 'product' && <label className="field-label form-full">{t('pwLine')} *<select value={editor.lineId || ''} onChange={event => setEditor({ ...editor, lineId: event.target.value || null })}><option value="">{t('pwSelect')}</option>{catalog.lines.filter(l => l.active).map(line => <option key={line.id} value={line.id}>{line.code} — {line.name}</option>)}</select></label>}
        {editor.kind === 'reference' && <label className="field-label form-full">{t('pwWeight')}<input type="number" min="0" step="0.001" value={editor.weight} onChange={event => setEditor({ ...editor, weight: event.target.value })} placeholder={t('pwOptional')} /></label>}
        {editorError && <p className="pw-error form-full"><AlertTriangle size={14} />{editorError}</p>}
        <p className="pw-save-note form-full">{t('pwSaveTemporary')}</p>
        <div className="form-actions form-full">
          <button type="button" className="button button-secondary" onClick={() => setEditor(null)}>{t('cancel')}</button>
          <button type="submit" className="button button-primary" disabled={editorSaving}>{t('save')}</button>
        </div>
      </form>
    </Modal>}

    {detail && <Modal title={t('pwDetails')} onClose={() => setDetail(null)}>
      <dl className="pw-detail">
        <div><dt>{t('date')}</dt><dd>{String(detail.productionDate).split('T')[0]}</dd></div>
        <div><dt>{t('pwShift')}</dt><dd>{detail.shift === 'day' ? t('pwShiftDay') : detail.shift === 'evening' ? t('pwShiftEvening') : t('pwShiftNight')}</dd></div>
        <div><dt>{t('pwWorkshop')}</dt><dd>{workshops.find(w => w.id === detail.workshopId) ? localizedWorkshopName(workshops.find(w => w.id === detail.workshopId)!, language) : detail.workshopName}</dd></div>
        <div><dt>{t('pwLine')}</dt><dd>{detail.lineName ?? '—'}</dd></div>
        <div><dt>{t('pwProduct')}</dt><dd>{detail.productName}</dd></div>
        <div><dt>{t('pwReference')}</dt><dd>{detail.referenceCode ?? '—'}</dd></div>
        <div><dt>{t('pwQuantity')}</dt><dd>{fmt(detail.quantity)}</dd></div>
        <div><dt>{t('pwWeight')}</dt><dd>{detail.weightKg != null ? fmt(detail.weightKg) : '—'}</dd></div>
        <div><dt>{t('pwTarget')}</dt><dd>{detail.targetQuantity != null ? fmt(detail.targetQuantity) : '—'}</dd></div>
        <div><dt>{t('pwAccepted')}</dt><dd>{detail.acceptedQuantity != null ? fmt(detail.acceptedQuantity) : '—'}</dd></div>
        <div><dt>{t('pwRejected')}</dt><dd>{detail.rejectedQuantity != null ? fmt(detail.rejectedQuantity) : '—'}</dd></div>
        <div><dt>{tx('Recorded at', 'Enregistré le', 'وقت التسجيل')}</dt><dd>{new Date(detail.recordedAt).toLocaleString(locale)}</dd></div>
        <div className="form-full"><dt>{t('pwNote')}</dt><dd>{detail.note || '—'}</dd></div>
      </dl>
      <div className="form-actions">
        <button className="button button-secondary" onClick={() => setDetail(null)}>{t('pwClose')}</button>
      </div>
    </Modal>}

    <p className="pw-footnote">{tx('Data source: production API', 'Source de données : API de production', 'مصدر البيانات: واجهة الإنتاج')}</p>
  </section>
}
