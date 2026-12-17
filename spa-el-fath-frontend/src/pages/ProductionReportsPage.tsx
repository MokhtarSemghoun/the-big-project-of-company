import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, AlertTriangle, Download, Factory, Package, RefreshCw, Tags } from 'lucide-react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useApp } from '../app/AppProvider'
import { useTranslation } from '../hooks/useTranslation'
import { PageHeader } from '../components/ui/PageHeader'
import { localizedWorkshopName } from '../utils/format'
import { fetchCatalog } from '../services/production'
import {
  fetchBreakdown, fetchDetail, fetchRankings, fetchSummary, fetchTimeseries,
  type Granularity, type ReportFilters, type ReportMetrics, type ReportRow, type ReportSeriesPoint,
  type ReportSource,
} from '../services/productionReports'

const sourceName = (source: 'new' | 'legacy', label: (en: string, fr: string, ar: string) => string) =>
  source === 'new' ? label('New system', 'Système récent', 'النظام الجديد') : label('Legacy system', 'Ancien système', 'النظام القديم')

export default function ProductionReportsPage() {
  const { workshops, language, profile } = useApp()
  const { t } = useTranslation()
  const ar = language === 'ar', fr = language === 'fr'
  const label = useCallback((en: string, frText: string, arText: string) => (ar ? arText : fr ? frText : en), [ar, fr])
  const locale = ar ? 'ar-DZ' : fr ? 'fr-DZ' : 'en-US'
  const fmt = (value: number | null) => value == null ? '—' : new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(value)

  const [filters, setFilters] = useState<ReportFilters>({
    source: 'all', dateFrom: '', dateTo: '', workshopId: '', lineId: '', productId: '', referenceId: '', granularity: 'day',
  })
  const [summary, setSummary] = useState<Record<'new' | 'legacy', ReportMetrics> | null>(null)
  const [series, setSeries] = useState<ReportSeriesPoint[]>([])
  const [breakdown, setBreakdown] = useState<ReportSeriesPoint[]>([])
  const [rankings, setRankings] = useState<Record<string, ReportSeriesPoint[]>>({})
  const [detail, setDetail] = useState<{ rows: ReportRow[]; total: number }>({ rows: [], total: 0 })
  const [page, setPage] = useState(1)
  const [group, setGroup] = useState('product')
  const [lines, setLines] = useState<Array<{ id: string; code: string; name: string }>>([])
  const [products, setProducts] = useState<Array<{ id: string; code: string; name: string }>>([])
  const [references, setReferences] = useState<Array<{ id: string; code: string; name: string; productId: string }>>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  const laouateId = useMemo(() => workshops.find(w => /LAOUAT/i.test(`${w.name} ${w.nameEn} ${w.nameFr}`))?.id ?? '', [workshops])

  useEffect(() => {
    let cancelled = false
    const requestedWorkshop = profile?.role === 'workshop_head' ? undefined : (filters.workshopId || laouateId || undefined)
    void fetchCatalog(requestedWorkshop).then(catalog => {
      if (cancelled) return
      setLines(catalog.lines.map(l => ({ id: l.id, code: l.code, name: l.name })))
      setProducts(catalog.products.map(p => ({ id: p.id, code: p.code, name: p.name })))
      setReferences(catalog.references.map(r => ({ id: r.id, code: r.code, name: r.name, productId: r.productId })))
    }).catch(() => { if (!cancelled) { setLines([]); setProducts([]); setReferences([]) } })
    return () => { cancelled = true }
  }, [filters.workshopId, laouateId, profile?.role])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setLoading(true); setError('')
      try {
        const [s, ts, br, rk, dt] = await Promise.all([
          fetchSummary(filters),
          fetchTimeseries(filters),
          fetchBreakdown(filters, group),
          fetchRankings(filters, group === 'product' ? 'product' : 'line'),
          fetchDetail({ ...filters, source: filters.source === 'all' ? 'new' : filters.source }, filters.source === 'legacy' ? 'legacy' : 'new', page),
        ])
        if (cancelled) return
        setSummary(s); setSeries(ts); setBreakdown(br); setRankings(rk); setDetail(dt)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : label('Could not load production reports.', 'Impossible de charger les rapports.', 'تعذر تحميل تقارير الإنتاج.'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [filters, group, page, reload, label])

  const visibleSources: Array<'new' | 'legacy'> = useMemo(
    () => (filters.source === 'all' ? ['new', 'legacy'] : [filters.source]),
    [filters.source]
  )
  const chartData = useMemo(() => {
    const map = new Map<string, { period: string; new: number; legacy: number }>()
    for (const point of series) {
      const row = map.get(point.period) ?? { period: point.period, new: 0, legacy: 0 }
      row[point.source] = point.quantity
      map.set(point.period, row)
    }
    return [...map.values()].sort((a, b) => a.period.localeCompare(b.period))
  }, [series])

  const rankedGroups = useMemo(() => {
    const result: Array<{ source: string; title: string; rows: ReportSeriesPoint[] }> = []
    for (const source of visibleSources) {
      const rows = rankings[source] ?? []
      result.push({ source, title: label('Top', 'Meilleurs', 'الأفضل'), rows: rows.slice(0, 3) })
      result.push({ source, title: label('Lowest', 'Moins performants', 'الأقل'), rows: rows.slice(-3).reverse().filter(row => row.quantity > 0) })
    }
    return result
  }, [rankings, visibleSources, label])

  function patch(next: Partial<ReportFilters>) {
    setFilters(current => ({ ...current, ...next }))
    setPage(1)
  }

  function exportCsv() {
    const headers = [label('Source', 'Source', 'المصدر'), label('Date', 'Date', 'التاريخ'), t('workshop'), t('pwLine'), t('pwProduct'), t('pwReference'), t('pwQuantity'), t('pwWeight'), t('pwAccepted'), t('pwRejected')]
    const rows = detail.rows.map(row => [row.source, row.date, row.workshopName ?? '', row.lineName ?? '', row.product, row.referenceCode ?? '', String(row.quantity), row.weightKg == null ? '' : String(row.weightKg), row.accepted == null ? '' : String(row.accepted), row.rejected == null ? '' : String(row.rejected)])
    const csv = [headers, ...rows].map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a'); link.href = url; link.download = 'production-reports.csv'; link.click(); URL.revokeObjectURL(url)
  }

  return <section className="page-section">
    <PageHeader
      eyebrow="INDUSFLOW · PRODUCTION"
      title={label('Production reports', 'Rapports de production', 'تقارير الإنتاج')}
      description={label('Server-side aggregations from real MySQL records. Legacy and new production are always shown separately.', 'Agrégations serveur issues des données MySQL réelles. L’ancien et le nouveau système sont toujours présentés séparément.', 'تجميعات من خادم MySQL على بيانات حقيقية. يعرض النظامان القديم والجديد منفصلين دائمًا.')}
      action={<><button className="button button-secondary" onClick={() => setReload(value => value + 1)}><RefreshCw size={15} />{label('Refresh', 'Actualiser', 'تحديث')}</button><button className="button button-secondary" onClick={exportCsv} disabled={!detail.rows.length}><Download size={15} />{t('exportCsv')}</button></>}
    />

    <div className="analytics-filters panel">
      <label>{label('Data source', 'Source de données', 'مصدر البيانات')}<select value={filters.source} onChange={event => patch({ source: event.target.value as ReportSource })}><option value="all">{label('Both (separately)', 'Les deux (séparément)', 'كلاهما (منفصلان)')}</option><option value="new">{label('New system', 'Système récent', 'النظام الجديد')}</option><option value="legacy">{label('Legacy system', 'Ancien système', 'النظام القديم')}</option></select></label>
      <label>{label('From', 'Du', 'من')}<input type="date" value={filters.dateFrom} max={filters.dateTo || undefined} onChange={event => patch({ dateFrom: event.target.value })} /></label>
      <label>{label('To', 'Au', 'إلى')}<input type="date" value={filters.dateTo} min={filters.dateFrom || undefined} onChange={event => patch({ dateTo: event.target.value })} /></label>
      <label>{label('Granularity', 'Granularité', 'المستوى الزمني')}<select value={filters.granularity} onChange={event => patch({ granularity: event.target.value as Granularity })}><option value="day">{label('Daily', 'Journalier', 'يومي')}</option><option value="week">{label('Weekly', 'Hebdomadaire', 'أسبوعي')}</option><option value="month">{label('Monthly', 'Mensuel', 'شهري')}</option></select></label>
      <label>{t('workshop')}<select value={filters.workshopId} onChange={event => patch({ workshopId: event.target.value, lineId: '', productId: '', referenceId: '' })}><option value="">{t('allWorkshops')}</option>{workshops.map(w => <option key={w.id} value={w.id}>{localizedWorkshopName(w, language)}</option>)}</select></label>
      <label>{t('pwLine')}<select value={filters.lineId} onChange={event => patch({ lineId: event.target.value })} disabled={!lines.length}><option value="">{t('pwAll')}</option>{lines.map(line => <option key={line.id} value={line.id}>{line.code} — {line.name}</option>)}</select></label>
      <label>{t('pwProduct')}<select value={filters.productId} onChange={event => patch({ productId: event.target.value, referenceId: '' })}><option value="">{t('pwAll')}</option>{products.map(product => <option key={product.id} value={product.id}>{product.code} — {product.name}</option>)}</select></label>
      <label>{t('pwReference')}<select value={filters.referenceId} onChange={event => patch({ referenceId: event.target.value })}><option value="">{t('pwAll')}</option>{references.filter(ref => !filters.productId || ref.productId === filters.productId).map(ref => <option key={ref.id} value={ref.id}>{ref.code} — {ref.name}</option>)}</select></label>
    </div>

    <div className="operations-notice"><Activity size={18} /><div><strong>{label('No cross-system totals', 'Aucun total inter-systèmes', 'لا إجمالي مشترك بين النظامين')}</strong><p>{label('Legacy records carry no workshop line, product catalog or weight columns. Totals below stay separate; quality and weight are hidden when the source does not provide them.', 'Les anciennes saisies n’ont ni ligne, ni catalogue produit, ni poids. Les totaux restent séparés ; qualité et poids sont masqués quand la source ne les fournit pas.', 'السجلات القديمة بلا خط أو كتالوج منتجات أو وزن. تبقى الإجماليات منفصلة، وتُخفى الجودة والوزن عند غياب البيانات.')}</p></div></div>

    {loading && <div className="panel pw-state-panel"><RefreshCw className="pw-spin" size={22} /><strong>{label('Loading production reports…', 'Chargement des rapports…', 'جارٍ تحميل تقارير الإنتاج…')}</strong></div>}
    {error && <div className="panel pw-state-panel"><AlertTriangle size={22} /><strong>{error}</strong><button className="button button-primary" onClick={() => setReload(value => value + 1)}>{label('Retry', 'Réessayer', 'إعادة المحاولة')}</button></div>}

    {!loading && !error && summary && <>
      {visibleSources.map(source => {
        const metrics = summary[source]
        return <article className="panel" key={source}>
          <div className="panel-heading"><div><h2>{sourceName(source, label)}</h2><p>{label('Verified MySQL aggregation', 'Agrégation MySQL vérifiée', 'تجميع MySQL موثق')}</p></div><span className="status-pill">{source === 'new' ? 'NEW' : 'LEGACY'}</span></div>
          <div className="metrics-grid">
            <div className="metric-card"><span className="metric-icon"><Factory size={17} /></span><span className="metric-label">{label('Records', 'Enregistrements', 'السجلات')}</span><strong className="metric-value">{fmt(metrics.records)}</strong></div>
            <div className="metric-card"><span className="metric-icon"><Package size={17} /></span><span className="metric-label">{label('Total quantity', 'Quantité totale', 'إجمالي الكمية')}</span><strong className="metric-value">{fmt(metrics.quantity)}</strong></div>
            <div className="metric-card"><span className="metric-icon"><Activity size={17} /></span><span className="metric-label">{label('Total weight', 'Poids total', 'إجمالي الوزن')}</span><strong className="metric-value">{fmt(metrics.weightKg)}</strong><small>{metrics.weightKg == null ? label('Not provided by this source', 'Non fourni par cette source', 'غير متوفر في هذا المصدر') : 'kg'}</small></div>
            <div className="metric-card"><span className="metric-icon"><Tags size={17} /></span><span className="metric-label">{label('Quality', 'Qualité', 'الجودة')}</span><strong className="metric-value">{metrics.qualityPercent == null ? '—' : `${fmt(metrics.qualityPercent)}%`}</strong><small>{metrics.accepted == null ? label('Quality data unavailable', 'Données qualité indisponibles', 'بيانات الجودة غير متوفرة') : `${fmt(metrics.accepted)} / ${fmt(metrics.rejected)}`}</small></div>
          </div>
        </article>
      })}

      <article className="panel chart-panel">
        <div className="panel-heading"><div><h2>{label('Production over time', 'Évolution de la production', 'تطور الإنتاج')}</h2><p>{label('Separate series per source — never added together.', 'Séries séparées par source — jamais additionnées.', 'سلاسل منفصلة لكل مصدر — لا تُجمع.')}</p></div></div>
        {chartData.length ? <div className="chart-body"><ResponsiveContainer width="100%" height={260}><AreaChart data={chartData} margin={{ top: 12, right: 8, left: -18, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" /><XAxis dataKey="period" tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} /><YAxis tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} /><Tooltip /><Legend />{visibleSources.includes('new') && <Area type="monotone" dataKey="new" name={label('New system', 'Système récent', 'النظام الجديد')} fill="var(--accent)" stroke="var(--accent)" fillOpacity={0.25} />}{visibleSources.includes('legacy') && <Area type="monotone" dataKey="legacy" name={label('Legacy system', 'Ancien système', 'النظام القديم')} fill="#20a779" stroke="#20a779" fillOpacity={0.25} />}</AreaChart></ResponsiveContainer></div>
          : <div className="operations-empty"><Activity size={24} /><strong>{label('No production data for these filters', 'Aucune donnée pour ces filtres', 'لا توجد بيانات لهذه التصفية')}</strong></div>}
      </article>

      <article className="panel">
        <div className="panel-heading"><div><h2>{label('Breakdown & comparison', 'Répartition et comparaison', 'التفصيل والمقارنة')}</h2><p>{label('Grouped by the selected dimension, per source.', 'Regroupé par dimension, par source.', 'مجمّع حسب البعد المحدد لكل مصدر.')}</p></div><select value={group} onChange={event => setGroup(event.target.value)}><option value="product">{t('pwProduct')}</option><option value="line">{t('pwLine')}</option><option value="reference">{t('pwReference')}</option><option value="workshop">{t('workshop')}</option></select></div>
        {breakdown.length ? <div className="chart-body"><ResponsiveContainer width="100%" height={270}><BarChart data={breakdown.map(row => ({ name: `${row.source === 'new' ? 'N' : 'L'} · ${row.groupLabel ?? '—'}`, quantity: row.quantity }))} margin={{ top: 12, right: 8, left: -18, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" /><XAxis dataKey="name" tick={{ fill: 'var(--muted)', fontSize: 10 }} axisLine={false} tickLine={false} /><YAxis tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} /><Tooltip /><Bar dataKey="quantity" name={label('Quantity', 'Quantité', 'الكمية')} fill="var(--accent)" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
          : <div className="operations-empty"><Package size={24} /><strong>{label('No breakdown available', 'Aucune répartition disponible', 'لا توجد بيانات تفصيلية')}</strong></div>}
      </article>

      <div className="analytics-filters panel">
        {rankedGroups.map(item => <article className="panel" key={`${item.source}-${item.title}`}>
          <div className="panel-heading"><div><h2>{sourceName(item.source as 'new' | 'legacy', label)} · {item.title}</h2></div></div>
          <ul className="pw-summary">{item.rows.length ? item.rows.map(row => <li key={`${row.source}-${row.groupId}`}><span>{row.groupLabel ?? '—'}</span><strong>{fmt(row.quantity)}</strong></li>) : <li className="pw-muted">{label('No data', 'Aucune donnée', 'لا توجد بيانات')}</li>}</ul>
        </article>)}
      </div>

      <article className="panel">
        <div className="panel-heading"><div><h2>{label('Production detail', 'Détail de production', 'تفاصيل الإنتاج')}</h2><p>{label('Paginated records from the selected system.', 'Enregistrements paginés du système sélectionné.', 'سجلات مقسمة من النظام المحدد.')}</p></div><span className="status-pill">{detail.total}</span></div>
        <div className="operations-table-wrap"><table className="operations-table"><thead><tr>{[label('Source', 'Source', 'المصدر'), t('date'), t('workshop'), t('pwLine'), t('pwProduct'), t('pwReference'), t('pwQuantity'), t('pwWeight'), t('pwAccepted'), t('pwRejected')].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>
          {detail.rows.map(row => <tr key={`${row.source}-${row.id}`}><td><span className="status-pill">{row.source === 'new' ? 'NEW' : 'LEGACY'}</span></td><td>{row.date}</td><td>{row.workshopName ?? '—'}</td><td>{row.lineName ?? '—'}</td><td><strong>{row.product}</strong></td><td>{row.referenceCode ?? '—'}</td><td>{fmt(row.quantity)}</td><td>{fmt(row.weightKg)}</td><td>{fmt(row.accepted)}</td><td>{fmt(row.rejected)}</td></tr>)}
        </tbody></table></div>
        {!detail.rows.length && <div className="operations-empty"><Activity size={24} /><strong>{label('No records found', 'Aucun enregistrement', 'لا توجد سجلات')}</strong></div>}
        {detail.total > 50 && <div className="table-footer"><button className="button button-secondary" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>{label('Previous', 'Précédent', 'السابق')}</button><span>{page} / {Math.ceil(detail.total / 50)}</span><button className="button button-secondary" disabled={page * 50 >= detail.total} onClick={() => setPage(value => value + 1)}>{label('Next', 'Suivant', 'التالي')}</button></div>}
      </article>
    </>}
  </section>
}
