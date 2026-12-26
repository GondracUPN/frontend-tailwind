import React, { useEffect, useMemo, useState } from 'react';
import { recargarAlEstarVisible } from '../../utils/vistaActiva';
import { Line } from 'react-chartjs-2';
import './chartSetup';
import CapitalPorPeriodo from './CapitalPorPeriodo';
import { getFinancialDashboard, invalidateAnalyticsCache } from '../../services/analytics';
import { BarraParte, CadaCienSoles, COLORES, evaluarNegocio, IrA, periodoLegible, solesCortos, Veredicto } from './guia';

const money = (value) => value == null ? 'No disponible' : Number(value).toLocaleString('es-PE', { style: 'currency', currency: 'PEN' });
const number = (value) => value == null ? 'No disponible' : Number(value).toLocaleString('es-PE', { maximumFractionDigits: 2 });
const percent = (value) => value == null ? 'No disponible' : `${Number(value).toFixed(2)}%`;
const localDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
// Agrupación automática: un mes (o rango corto) se ve por día; un año, por mes.
export const autoGroupBy = (from, to) => {
  if (!from || !to) return 'month';
  const days = (new Date(`${to}T00:00:00`) - new Date(`${from}T00:00:00`)) / 86400000;
  if (days <= 62) return 'day';
  return days <= 731 ? 'month' : 'year';
};
const CATEGORY_LABELS = { macbook: 'MacBook', iphone: 'iPhone', ipad: 'iPad', watch: 'Apple Watch', imac: 'iMac', macmini: 'Mac mini', airpods: 'AirPods', accesorios: 'Accesorios', otro: 'Otros' };
const label = (value) => CATEGORY_LABELS[value] || value || 'Sin categoría';
const SERIES = [
  ['purchases', 'Compras', COLORES.compras], ['income', 'Ventas', COLORES.ventas],
  ['cost', 'Costo de lo vendido', COLORES.costo], ['grossProfit', 'Ganancia bruta', COLORES.ganancia],
];
const columns = [
  ['category', 'Categoría'], ['purchased', 'Comprados'], ['sold', 'Vendidos'],
  ['income', 'Ingresos'], ['cost', 'Costo vendido'], ['grossProfit', 'Ganancia'],
  ['margin', 'Margen'], ['markup', 'Markup'], ['medianDays', 'Días en venderse'],
];

function Kpi({ title, value, tip, onClick, tone = 'slate', previous, current }) {
  const border = tone === 'good' ? 'border-emerald-200' : tone === 'bad' ? 'border-red-200' : 'border-slate-200';
  const change = current != null && previous != null ? Number(current) - Number(previous) : null;
  return <button type="button" onClick={onClick} className={`flex flex-col rounded-2xl border ${border} bg-white p-4 text-left shadow-sm hover:border-slate-400`}>
    <span className="text-sm font-medium text-slate-600">{title}</span>
    <strong className="mt-1 text-2xl tabular-nums text-slate-950">{value}</strong>
    <span className="mt-1.5 text-sm text-slate-500">{tip}</span>
    {change != null && <span className="mt-2 text-xs text-slate-600">{change > 0 ? '▲' : change < 0 ? '▼' : '='} {money(Math.abs(change))} {change > 0 ? 'más' : change < 0 ? 'menos' : ''} que en el período anterior ({money(previous)})</span>}
    <span className="mt-auto pt-2 text-xs font-medium text-blue-700">Ver registros</span>
  </button>;
}

function Section({ title, children, subtitle, id }) {
  return <section id={id} className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <div className="mb-4"><h3 className="text-lg font-semibold text-slate-950">{title}</h3>{subtitle && <p className="mt-1 max-w-3xl text-sm text-slate-500">{subtitle}</p>}</div>
    {children}
  </section>;
}

function Details({ title, rows, onClose }) {
  return <div className="fixed inset-0 z-[110] overflow-y-auto bg-slate-950/50 p-3 sm:p-8" role="dialog" aria-modal="true" aria-label={title}>
    <div className="mx-auto max-w-4xl rounded-2xl bg-white p-5 shadow-xl">
      <div className="mb-4 flex items-center justify-between gap-3"><h3 className="text-lg font-semibold">{title}</h3><button onClick={onClose} className="rounded-lg border px-3 py-2">Cerrar</button></div>
      {rows?.length ? <div className="max-h-[70vh] overflow-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead><tr className="border-b text-slate-500"><th className="p-2">Registro</th><th className="p-2">Fecha</th><th className="p-2">Unidades</th><th className="p-2">Ingreso</th><th className="p-2">Costo / capital</th><th className="p-2">Ganancia</th></tr></thead><tbody>{rows.map((row) => <tr key={`${row.id}-${row.productoId || ''}`} className="border-b"><td className="p-2">{row.name || `#${row.id}`}</td><td className="p-2">{row.date || row.purchaseDate || '—'}</td><td className="p-2">{number(row.units)}</td><td className="p-2">{row.income == null ? '—' : money(row.income)}</td><td className="p-2">{money(row.cost ?? row.capital)}</td><td className="p-2">{row.profit == null ? '—' : money(row.profit)}</td></tr>)}</tbody></table></div> : <p className="text-sm text-slate-500">No hay registros para este detalle.</p>}
    </div>
  </div>;
}

const UBICACION = { recogido: 'En Lima', disponible: 'En Lima', en_almacen: 'En Lima', en_eshopex: 'En Eshopex', comprado_sin_tracking: 'Sin tracking', comprado_en_camino: 'En camino' };

/** Productos que siguen sin vender, del más antiguo al más reciente. */
function StockSinVender({ titulo, filas, onClose }) {
  const ordenadas = [...filas].sort((a, b) => String(a.purchaseDate).localeCompare(String(b.purchaseDate)));
  const total = filas.some((fila) => fila.capital == null) ? null : filas.reduce((suma, fila) => suma + Number(fila.capital), 0);
  return <div className="fixed inset-0 z-[110] overflow-y-auto bg-slate-950/50 p-3 sm:p-8" role="dialog" aria-modal="true" aria-label={titulo}>
    <div className="mx-auto max-w-4xl rounded-2xl bg-white p-5 shadow-xl">
      <div className="mb-4 flex items-start justify-between gap-3"><div><h3 className="text-lg font-semibold">{titulo}</h3><p className="text-sm text-slate-600">{filas.length} {filas.length === 1 ? 'producto' : 'productos'} · Te costaron {money(total)}</p></div><button type="button" onClick={onClose} className="rounded-lg border px-3 py-2">Cerrar</button></div>
      <div className="max-h-[70vh] overflow-auto"><table className="w-full min-w-[600px] text-left text-sm">
        <thead><tr className="border-b text-slate-500"><th className="p-2">Producto</th><th className="p-2">Comprado</th><th className="p-2">Días sin vender</th><th className="p-2">Dónde está</th><th className="p-2">Unidades</th><th className="p-2">Costo</th></tr></thead>
        <tbody>{ordenadas.map((fila) => <tr key={fila.id} className="border-b"><td className="p-2">{fila.name || 'Producto'} <span className="text-slate-500">#{fila.id}</span></td><td className="p-2">{periodoLegible(fila.purchaseDate)}</td><td className="p-2">{fila.daysSincePurchase == null ? '—' : number(fila.daysSincePurchase)}</td><td className="p-2">{UBICACION[fila.status] || String(fila.status || '—').replace(/_/g, ' ')}</td><td className="p-2">{number(fila.units)}</td><td className="p-2">{money(fila.capital)}</td></tr>)}</tbody>
      </table></div>
    </div>
  </div>;
}

export default function FinancialDashboard({ view = 'resumen', detalle = true, conMeses = true, from, to, filters = {} }) {
  const [groupBy, setGroupBy] = useState('auto');
  const [periodPreset, setPeriodPreset] = useState('page');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [tipo, setTipo] = useState('');
  const [estado, setEstado] = useState('');
  const [advanced, setAdvanced] = useState({ gama: '', procesador: '', pantalla: '', ram: '', ssd: '', estadoTracking: '' });
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [budget, setBudget] = useState('');
  const [strategy, setStrategy] = useState('balanced');
  const [visible, setVisible] = useState(['income', 'cost', 'grossProfit']);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [detail, setDetail] = useState(null);
  const [sort, setSort] = useState(['grossProfit', -1]);
  const [price, setPrice] = useState({ cost: '', sale: '', commission: '', extra: '', target: '' });
  const [goalMonth, setGoalMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [goals, setGoals] = useState({ income: '', grossProfit: '', operatingResult: '', margin: '', inventoryCapital: '' });
  const goalsKey = `analysis-goals:v1:${data?.filters?.vendedor || filters.vendedor || 'general'}:${goalMonth}`;
  useEffect(() => {
    try { setGoals({ income: '', grossProfit: '', operatingResult: '', margin: '', inventoryCapital: '', ...JSON.parse(localStorage.getItem(goalsKey) || '{}') }); }
    catch { setGoals({ income: '', grossProfit: '', operatingResult: '', margin: '', inventoryCapital: '' }); }
  }, [goalsKey]);
  const updateGoal = (key, value) => {
    const next = { ...goals, [key]: value };
    setGoals(next);
    try { localStorage.setItem(goalsKey, JSON.stringify(next)); } catch {}
  };
  const range = useMemo(() => {
    if (periodPreset === 'page') return { from, to };
    if (periodPreset === 'all') return { from: undefined, to: undefined };
    if (periodPreset === 'custom') return { from: customFrom || undefined, to: customTo || undefined };
    const end = new Date();
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (periodPreset === '30d' ? 29 : 89));
    return { from: localDate(start), to: localDate(end) };
  }, [periodPreset, from, to, customFrom, customTo]);
  const effectiveGroupBy = groupBy === 'auto' ? autoGroupBy(range.from, range.to) : groupBy;
  const paramsKey = JSON.stringify({ ...filters, ...range, groupBy: effectiveGroupBy, tipo, estado, ...advanced, budget, strategy });
  useEffect(() => {
    const refresh = recargarAlEstarVisible('analisis', () => { invalidateAnalyticsCache(); setRetry((value) => value + 1); });
    window.addEventListener('ventas-updated', refresh);
    window.addEventListener('productos-updated', refresh);
    window.addEventListener('gastos-updated', refresh);
    return () => {
      refresh.cancelar();
      window.removeEventListener('ventas-updated', refresh);
      window.removeEventListener('productos-updated', refresh);
      window.removeEventListener('gastos-updated', refresh);
    };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    getFinancialDashboard(JSON.parse(paramsKey)).then((result) => { if (active) setData(result); })
      .catch((e) => { if (active) setError(e?.message || 'No se pudo cargar el análisis financiero.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [paramsKey, retry]);

  const summary = data?.summary || {};
  const hasRange = !!(range.from || range.to);
  // Un filtro activo siempre se ve, aunque la vista sea la sencilla.
  const filtrosActivos = periodPreset !== 'page' || !!tipo || !!estado || Object.values(advanced).some(Boolean);
  const evaluacion = useMemo(() => evaluarNegocio(data, localDate(new Date()).slice(0, 7), hasRange, { from: range.from, to: range.to, terminado: !!range.to && range.to < localDate(new Date()) }), [data, hasRange, range.from, range.to]);
  const series = useMemo(() => SERIES.filter(([key]) => (detalle ? visible.includes(key) : key === 'income' || key === 'grossProfit')), [detalle, visible]);
  const inventoryValue = summary.inventoryCapitalAtEnd !== undefined ? summary.inventoryCapitalAtEnd : summary.inventoryCapital;
  const periodPurchases = (data?.purchases || []).filter((row) => row.purchaseDate && (!range.from || row.purchaseDate >= range.from) && (!range.to || row.purchaseDate <= range.to));
  const sales = data?.sales || [];
  const inventory = data?.inventory?.records || [];
  const categories = useMemo(() => [...(data?.categories || [])].sort((a, b) => {
    const [key, direction] = sort;
    if (key === 'category') return direction * String(a.category).localeCompare(String(b.category));
    return direction * (Number(a[key] ?? -Infinity) - Number(b[key] ?? -Infinity));
  }), [data, sort]);
  // El backend ya incluye en 0 los períodos terminados sin movimientos.
  const evolutionRows = useMemo(() => data?.evolution || [], [data]);
  const chart = useMemo(() => ({
    labels: evolutionRows.map((row) => effectiveGroupBy === 'day' ? `${row.period.slice(8, 10)}/${row.period.slice(5, 7)}` : periodoLegible(row.period)),
    datasets: series.map(([key, name, color]) => ({ label: name, data: evolutionRows.map((row) => row[key]), borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: effectiveGroupBy === 'day' ? 0 : 4, pointHoverRadius: 6, cubicInterpolationMode: 'monotone', spanGaps: false })),
  }), [evolutionRows, effectiveGroupBy, series]);
  const mayorGanancia = Math.max(0, ...categories.map((row) => Number(row.grossProfit) || 0));
  const [stockSinVender, setStockSinVender] = useState(null);
  const show = (title, rows) => setDetail({ title, rows });
  const exportCategories = () => {
    const lines = [columns.map(([, title]) => title).join(';'), ...categories.map((row) => columns.map(([key]) => String(key === 'category' ? label(row.category) : row[key] ?? '').replaceAll(';', ',')).join(';'))];
    const blob = new Blob(['\uFEFF', lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `rentabilidad-${range.from || 'todo'}-${range.to || 'todo'}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const priceCost = Number(price.cost || 0), priceSale = Number(price.sale || 0);
  const extra = Number(price.commission || 0) + Number(price.extra || 0);
  const estimate = price.cost !== '' && price.sale !== '' ? priceSale - priceCost - extra : null;
  const target = Number(price.target || 0);
  const targetPrice = price.cost !== '' && target >= 0 && target < 100 ? (priceCost + extra) / (1 - target / 100) : null;

  if (loading && !data) return <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{Array.from({ length: 6 }, (_, index) => <div key={index} className="h-28 animate-pulse rounded-2xl bg-slate-200" />)}</div>;
  if (error) return <Section title="Análisis financiero"><p className="text-sm text-red-700">{error}</p><button className="mt-3 rounded-lg border px-3 py-2 text-sm" onClick={() => setRetry((value) => value + 1)}>Reintentar</button></Section>;
  if (!data) return null;

  return <div className="mb-6 space-y-5">
    {(detalle || filtrosActivos) && <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div><h2 className="text-lg font-semibold text-slate-950">{view === 'resumen' ? 'Resumen general' : view === 'economico' ? 'Capital e inversión' : 'Rentabilidad'}</h2><p className="text-sm text-slate-500">{hasRange ? `Del ${periodoLegible(range.from) || 'inicio'} al ${periodoLegible(range.to) || 'día de hoy'}` : 'Todo el historial'} · {data.filters?.vendedor || filters.vendedor || 'Ambos vendedores'}</p></div>
      <div className="flex flex-wrap gap-2 text-sm">
        <select aria-label="Período financiero" className="rounded-lg border border-slate-300 bg-white p-2 text-slate-900" value={periodPreset} onChange={(e) => setPeriodPreset(e.target.value)}><option value="page">Período de la página</option><option value="30d">Últimos 30 días</option><option value="90d">Últimos 90 días</option><option value="custom">Rango personalizado</option><option value="all">Todo</option></select>
        <select aria-label="Tipo de producto financiero" className="rounded-lg border border-slate-300 bg-white p-2 text-slate-900" value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="">Todos los tipos</option>{Object.entries(CATEGORY_LABELS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>
        <select aria-label="Estado financiero" className="rounded-lg border border-slate-300 bg-white p-2 text-slate-900" value={estado} onChange={(e) => setEstado(e.target.value)}><option value="">Todos los estados</option><option value="nuevo">Nuevo</option><option value="usado">Usado</option><option value="open box">Open box</option></select>
        <button onClick={() => setAdvancedOpen((open) => !open)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-700 hover:bg-slate-50">Más filtros</button>
        <button onClick={() => { setPeriodPreset('page'); setCustomFrom(''); setCustomTo(''); setTipo(''); setEstado(''); setAdvanced({ gama: '', procesador: '', pantalla: '', ram: '', ssd: '', estadoTracking: '' }); setGroupBy('auto'); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-700 hover:bg-slate-50">Restablecer filtros</button>
      </div>
    </div>}
    {periodPreset === 'custom' && <div className="flex flex-wrap gap-2 rounded-xl border bg-white p-3 text-xs"><label>Desde <input aria-label="Desde financiero" type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="ml-2 rounded-lg border p-2" /></label><label>Hasta <input aria-label="Hasta financiero" type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="ml-2 rounded-lg border p-2" /></label></div>}
    {advancedOpen && <div className="grid gap-2 rounded-2xl border bg-white p-3 sm:grid-cols-3 lg:grid-cols-6">{[['gama', 'Modelo / gama'], ['procesador', 'Procesador'], ['pantalla', 'Pantalla'], ['ram', 'RAM'], ['ssd', 'SSD'], ['estadoTracking', 'Tracking']].map(([key, title]) => <label key={key} className="text-xs text-slate-600">{title}<input className="mt-1 w-full rounded-lg border p-2 text-sm" value={advanced[key]} onChange={(e) => setAdvanced((current) => ({ ...current, [key]: e.target.value }))} /></label>)}</div>}

    {view === 'resumen' && <Veredicto evaluacion={evaluacion} onVerStock={setStockSinVender} />}
    {detalle && view === 'economico' && <IrA secciones={[['eco-categorias', 'Qué categoría rinde más'], ['eco-stock', 'Stock sin vender'], ['eco-invertir', 'Dónde invertir'], ...(conMeses ? [['eco-meses', 'Mes a mes']] : []), ['eco-tipos', 'Inventario por tipo'], ['eco-logistica', 'Tiempos de envío'], ['eco-alertas', 'Alertas']]} />}
    {detalle && view === 'ganancias' && <IrA secciones={[['gan-resultado', 'De la venta a la ganancia'], ['gan-ranking', 'Qué deja más'], ['gan-proyeccion', 'Cierre del mes'], ['gan-simulador', 'Simular un precio'], ['gan-metas', 'Metas'], ['gan-comparar', 'Comparar períodos']]} />}

    {!detalle && view === 'ganancias' && <div className="grid gap-3 sm:grid-cols-3">
      <Kpi title="Vendiste" value={money(summary.income)} tip="Todo lo que vendiste, aunque todavía no te paguen." onClick={() => show('Ventas del período', sales)} current={summary.income} previous={data.comparison?.income} />
      <Kpi title="Te costó" value={money(summary.cost)} tip="Lo que pagaste por esos mismos productos, con su envío." onClick={() => show('Ventas del período', sales)} current={summary.cost} previous={data.comparison?.cost} />
      <Kpi title="Ganaste" value={money(summary.grossProfit)} tip="Lo vendido menos lo que costó. Falta restar los gastos." onClick={() => show('Ventas del período', sales)} tone={summary.grossProfit < 0 ? 'bad' : 'good'} current={summary.grossProfit} previous={data.comparison?.grossProfit} />
    </div>}
    {detalle && <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${view === 'economico' ? 'xl:grid-cols-4' : 'lg:grid-cols-3'}`}>
      {view !== 'economico' && <>
        <Kpi title="Ingresos por ventas" value={money(summary.income)} tip="Todo lo que vendiste. Puede incluir ventas que aún no te pagan." onClick={() => show('Ventas del período', sales)} current={summary.income} previous={data.comparison?.income} />
        {view === 'ganancias' && <Kpi title="Costo de lo vendido" value={money(summary.cost)} tip="Lo que pagaste por esos mismos productos, con su envío." onClick={() => show('Ventas del período', sales)} current={summary.cost} previous={data.comparison?.cost} />}
        <Kpi title="Ganancia bruta" value={money(summary.grossProfit)} tip="Ventas menos el costo de lo vendido. Aún no resta gastos." onClick={() => show('Ventas del período', sales)} tone={summary.grossProfit < 0 ? 'bad' : 'good'} current={summary.grossProfit} previous={data.comparison?.grossProfit} />
        <Kpi title="Margen" value={percent(summary.margin)} tip="De cada venta, la parte que es ganancia." onClick={() => show('Ventas del período', sales)} />
      </>}
      {view === 'ganancias' && <>
        <Kpi title="Markup" value={percent(summary.markup)} tip="Lo que ganaste sobre lo que pagaste por los productos." onClick={() => show('Ventas del período', sales)} />
        <Kpi title="Ganancia por cada S/ 1,000" value={money(summary.profitPerThousand)} tip="Lo que produjo cada S/ 1,000 de costo ya vendido." onClick={() => show('Ventas del período', sales)} />
      </>}
      {view !== 'ganancias' && <>
      {hasRange
        ? <Kpi title="Capital invertido en el período" value={money(summary.purchaseCapitalInPeriod)} tip={`Lo que costaron las compras de este período. Acumulado de todas las compras: ${money(summary.capitalInvested)}.`} onClick={() => show('Compras del período', periodPurchases)} current={summary.purchaseCapitalInPeriod} previous={data.comparison?.purchaseCapitalInPeriod} />
        : <Kpi title="Capital invertido" value={money(summary.capitalInvested)} tip="Todo lo que pagaste por productos, vendidos o no." onClick={() => show('Todos los productos comprados', data.purchases)} />}
      <Kpi
        title={summary.periodEnd ? `Capital inmovilizado al ${summary.periodEnd}` : 'Capital inmovilizado'}
        value={money(inventoryValue)}
        tip={hasRange
          ? `${summary.periodEnd ? data.definitions.inventoryAtEnd || '' : 'Stock sin vender hoy.'} De lo comprado en el período sigue sin vender: ${money(summary.inventoryFromPeriodPurchases)}.${summary.periodEnd ? ` Stock de hoy: ${money(summary.inventoryCapital)}.` : ''}`
          : 'Lo que pagaste por los productos que todavía no vendes.'}
        onClick={() => show('Stock actual', inventory)}
        tone={inventoryValue > 0 ? 'slate' : 'good'}
      />
        {view === 'economico' && <Kpi title="Capital recuperado" value={money(summary.recoveredCapital)} tip="Lo que habías pagado por los productos ya vendidos: tu dinero de vuelta, sin la ganancia." onClick={() => show('Ventas del período', sales)} current={summary.recoveredCapital} previous={data.comparison?.cost} />}
        <Kpi title="Días en venderse" value={summary.medianDays == null ? 'No disponible' : `${number(summary.medianDays)} días`} tip="La mitad de los equipos se vende en este tiempo o menos desde su compra." onClick={() => show('Ventas con fechas', sales.filter((row) => row.days != null))} />
      </>}
    </div>}
    {(detalle ? view !== 'economico' : view === 'ganancias') && <CadaCienSoles margen={summary.margin} />}
    {view === 'economico' && <CapitalPorPeriodo meses={data.capitalByMonth} from={range.from} to={range.to} />}
    {summary.missingCosts > 0 && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Falta el costo de {summary.missingCosts} ventas. La ganancia y el margen agregados se muestran como no disponibles.</p>}

    {(detalle || view === 'resumen') && <Section title={detalle ? 'Evolución de ventas y ganancia' : 'Cuánto vendiste y cuánto ganaste'} subtitle={!detalle ? 'La línea azul es lo que vendiste. La verde es lo que ganaste.' : "Marca o desmarca una línea para verla. Que compres mucho un mes no baja tu ganancia: solo aumenta tu stock."}>
      {detalle && <div className="mb-3 flex flex-wrap gap-2"><select aria-label="Agrupar evolución" className="rounded-lg border p-2 text-sm" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}><option value="auto">Automático</option><option value="day">Día</option><option value="month">Mes</option><option value="year">Año</option></select>{SERIES.map(([key, name, color]) => <label key={key} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm text-slate-700"><input type="checkbox" checked={visible.includes(key)} onChange={() => setVisible((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key])} /><i aria-hidden="true" className="h-1 w-4 rounded" style={{ backgroundColor: color }} />{name}</label>)}</div>}
      {data.evolution.length ? <div className="h-72"><Line data={chart} options={{ responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (context) => `${context.dataset.label}: ${money(context.parsed.y)}` } } }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: '#e2e8f0' }, ticks: { maxTicksLimit: 6, callback: solesCortos } } } }} /></div> : <p className="text-sm text-slate-500">No hay movimientos en el período.</p>}
    </Section>}

    {detalle && (view === 'resumen' || view === 'economico') && <>
      <Section title="Qué deberías revisar" subtitle="Avisos que salen de tus propios registros y la acción sugerida para cada uno.">
        {data.insights.length ? <div className="grid gap-3 md:grid-cols-3">{data.insights.slice(0, view === 'resumen' ? 3 : undefined).map((insight) => <div key={insight.title} className={`rounded-xl border p-3 ${insight.level === 'warning' ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}><strong className="text-base">{insight.category ? insight.title.replace(insight.category, label(insight.category)) : insight.title}</strong><p className="mt-1 text-sm">{insight.detail}</p><p className="mt-2 text-sm font-medium">{insight.action}</p><button className="mt-2 text-sm underline" onClick={() => show(insight.category ? label(insight.category) : insight.title, insight.category ? sales.filter((row) => row.category === insight.category) : inventory)}>Ver registros</button></div>)}</div> : <p className="text-sm text-slate-500">No hay conclusiones suficientes para estos filtros.</p>}
      </Section>
    </>}

    {view === 'economico' && <>
      {detalle && <Section id="eco-categorias" title="Rentabilidad por categoría" subtitle="Qué tipo de producto te deja más. Toca un título para ordenar y una fila para ver sus ventas.">
        <div className="mb-3 flex justify-end"><button onClick={exportCategories} className="rounded-lg border px-3 py-2 text-sm">Exportar CSV</button></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[960px] text-left text-sm"><thead><tr className="border-b text-slate-500">{columns.map(([key, title]) => <th key={key} className="p-2"><button className="font-semibold" onClick={() => setSort(([previous, direction]) => [key, previous === key ? -direction : -1])}>{title} ↕</button></th>)}</tr></thead><tbody>{categories.map((row) => <tr key={row.category} className="cursor-pointer border-b hover:bg-slate-50" onClick={() => show(`${label(row.category)} · ventas`, sales.filter((sale) => sale.category === row.category))}><td className="p-2 font-semibold">{label(row.category)}</td><td className="p-2">{number(row.purchased)}</td><td className="p-2">{number(row.sold)}</td><td className="p-2">{money(row.income)}</td><td className="p-2">{money(row.cost)}</td><td className="p-2">{money(row.grossProfit)}</td><td className="p-2">{percent(row.margin)}</td><td className="p-2">{percent(row.markup)}</td><td className="p-2">{number(row.medianDays)}</td></tr>)}</tbody></table></div>
      </Section>}
      <Section id="eco-stock" title="Tu stock sin vender" subtitle="Es el stock de hoy, aunque elijas otro período. Toca un recuadro para ver sus productos."><h4 className="mb-2 text-sm font-semibold text-slate-700">¿Dónde está?</h4>
        <div className="mb-4 grid gap-3 sm:grid-cols-4">{data.inventory.byStatus.map((bucket) => <button key={bucket.status} className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-left hover:bg-blue-100" onClick={() => show(bucket.status, bucket.records)}><span className="text-sm text-blue-800">{bucket.status}</span><strong className="mt-1 block">{number(bucket.units)} unidades</strong><span className="text-sm">{money(bucket.capital)}</span></button>)}</div>
        <h4 className="mb-2 text-sm font-semibold text-slate-700">¿Hace cuánto lo compraste?</h4><div className="grid gap-3 sm:grid-cols-4">{data.inventory.aging.map((bucket) => <button key={bucket.label} className={`rounded-xl border p-3 text-left ${bucket.label === '60+' && bucket.units > 0 ? 'border-amber-300 bg-amber-50 hover:bg-amber-100' : 'hover:bg-slate-50'}`} onClick={() => show(`Inventario ${bucket.label} días`, bucket.records)}><span className="text-sm text-slate-600">{bucket.label === '60+' ? 'Más de 60 días' : `${bucket.label.replace('-', ' a ')} días`}</span><strong className="mt-1 block">{number(bucket.units)} unidades</strong><span className="text-sm">{money(bucket.capital)}</span></button>)}</div>
      </Section>
      {detalle && <Section id="eco-invertir" title="¿En qué debería invertir?" subtitle="Escribe cuánto quieres gastar y verás qué categorías te han funcionado mejor. Usa tu historial: no garantiza stock ni precios del proveedor.">
        <div className="mb-3 flex flex-wrap gap-2"><input aria-label="Presupuesto de inversión" type="number" min="0" placeholder="Presupuesto S/" value={budget} onChange={(e) => setBudget(e.target.value)} className="rounded-lg border p-2" /><select aria-label="Estrategia de inversión" value={strategy} onChange={(e) => setStrategy(e.target.value)} className="rounded-lg border p-2"><option value="balanced">Equilibrio</option><option value="profit">Priorizar ganancia</option><option value="speed">Priorizar rotación</option></select></div>
        {budget && data.investment.length ? <div className="grid gap-2 md:grid-cols-3">{data.investment.map((item) => <div key={item.category} className="rounded-xl border p-3 text-sm"><strong>{label(item.category)}</strong><p>Compra histórica: {money(item.unitCost)} por unidad</p><p>Ganancia histórica: {money(item.unitProfit)} por unidad</p><p>Rotación mediana: {number(item.medianDays)} días · {item.sample} ventas</p><p>Con este presupuesto: hasta {item.affordableUnits} unidades al costo histórico</p></div>)}</div> : <p className="text-sm text-slate-500">Ingresa un presupuesto. Se necesitan al menos tres ventas rentables por categoría.</p>}
      </Section>}
    </>}

    {view === 'ganancias' && <>
      {detalle && <Section id="gan-resultado" title="De la venta a la ganancia" subtitle="Así se llega de lo que vendiste a lo que te queda.">
        <div className="max-w-2xl text-sm">{[['Ingresos por ventas', summary.income, 'Lo que vendiste'], ['(-) Costo de productos vendidos', summary.cost, 'Lo que te costaron esos productos'], ['(=) Ganancia bruta', summary.grossProfit, 'Lo que te dejaron las ventas'], ['(-) Gastos operativos', summary.operatingExpenses, 'Publicidad, movilidad, servicios y otros'], ['(=) Resultado operativo', summary.operatingResult, 'Lo que queda después de los gastos']].map(([name, value, help]) => <button key={name} className={`flex w-full items-center justify-between gap-4 border-b px-2 py-2.5 text-left hover:bg-slate-50 ${name.startsWith('(=)') ? 'bg-slate-50 font-semibold' : ''}`} onClick={() => show(name, name.includes('Costo') || name.includes('Ganancia') || name.includes('Ingresos') ? sales : [])}><span><span>{name}</span><span className="block text-xs font-normal text-slate-500">{help}</span></span><strong className="tabular-nums">{money(value)}</strong></button>)}</div>
        <p className="mt-3 max-w-3xl text-sm text-slate-600">Para restar los gastos clasificados usa <strong>Cobros y caja → Ganancia por venta</strong>. Aquí no se restan:</p>
        <p className="max-w-3xl text-sm text-amber-800">{summary.expenseStatus}</p>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">Cobros verificados: {money(summary.collectedVerified)}. El {percent(summary.collectionCoverage)} de las ventas tiene su cobro registrado.</p>
      </Section>}
      <Section id="gan-ranking" title="Qué categoría te deja más" subtitle="La barra compara su ganancia con la de la categoría que más gana. Toca una para ver sus ventas."><div className="grid gap-x-8 gap-y-2 lg:grid-cols-2">{categories.filter((row) => detalle || row.sample > 0).map((row) => <button key={row.category} onClick={() => show(label(row.category), sales.filter((sale) => sale.category === row.category))} className="rounded-lg p-2 text-left hover:bg-slate-50"><BarraParte etiqueta={label(row.category)} valor={money(row.grossProfit)} parte={mayorGanancia > 0 ? row.grossProfit / mayorGanancia * 100 : 0} color={COLORES.ganancia} nota={detalle ? `Margen ${percent(row.margin)} · ${row.sample} ventas · ${number(row.medianDays)} días en venderse` : `${row.margin == null ? '' : `De cada S/ 100 te quedan S/ ${Math.round(row.margin)} · `}${row.sample} ventas${row.medianDays == null ? '' : ` · tarda ${number(row.medianDays)} días en venderse`}`} /></button>)}</div></Section>
      {detalle && <><Section title="Qué modelo te deja más" subtitle="Cada fila junta equipos con el mismo modelo, chip, pantalla, RAM, almacenamiento y estado. Toca una para ver sus ventas."><div className="max-h-80 overflow-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead><tr className="border-b text-slate-500"><th className="p-2">Modelo</th><th className="p-2">Ventas</th><th className="p-2">Ganancia</th><th className="p-2">Margen</th><th className="p-2">Días en venderse</th></tr></thead><tbody>{(data.models || []).map((row) => <tr key={row.name} onClick={() => show(row.name, sales.filter((sale) => sale.model === row.name))} className="cursor-pointer border-b hover:bg-slate-50"><td className="p-2">{row.name}</td><td className="p-2">{number(row.sales)}</td><td className="p-2">{money(row.grossProfit)}</td><td className="p-2">{percent(row.margin)}</td><td className="p-2">{number(row.medianDays)}</td></tr>)}</tbody></table></div></Section>
      <Section title="¿Conviene más nuevo o usado?" subtitle="Compara cuánto dejan y cuánto demoran."><div className="grid gap-2 sm:grid-cols-3">{(data.states || []).map((row) => <button key={row.name} onClick={() => show(row.name, sales.filter((sale) => sale.state === row.name))} className="rounded-xl border p-3 text-left"><strong className="capitalize">{String(row.name).replace('_', ' ')}</strong><p className="text-sm">{number(row.units)} unidades · {money(row.grossProfit)}</p><span className="text-sm text-slate-500">Margen {percent(row.margin)} · {number(row.medianDays)} días en venderse</span></button>)}</div></Section>
      </>}
      <Section id="gan-proyeccion" title="¿Cómo cerraría este mes?" subtitle="Estimación: lo ya vendido este mes más tu ritmo diario de los tres meses anteriores por los días que faltan. No es un resultado garantizado.">{data.projection ? <><div className="grid gap-3 sm:grid-cols-2">{[['Ventas estimadas', data.projection.income, data.projection.actualIncome, data.projection.incomeRange, COLORES.ventas], ['Ganancia bruta estimada', data.projection.grossProfit, data.projection.actualGrossProfit, data.projection.grossProfitRange, COLORES.ganancia]].map(([name, estimado, real, rango, color]) => <div key={name} className="rounded-xl border p-4"><span className="text-sm text-slate-600">{name}</span><strong className="mb-3 mt-1 block text-2xl tabular-nums">{money(estimado)}</strong><BarraParte etiqueta="Ya logrado" valor={money(real)} parte={estimado > 0 ? real / estimado * 100 : 0} color={color} nota={`Podría quedar entre ${rango.map(money).join(' y ')}.`} /></div>)}</div><p className="mt-3 text-xs text-slate-500">Meses usados: {data.projection.sampleMonths.map(periodoLegible).join(', ')}.</p></> : <p className="text-sm text-slate-500">No disponible: se necesitan tres meses completos con ventas y costos verificables.</p>}</Section>
      {detalle && <><Section id="gan-simulador" title="Simulador de precios" subtitle="Escribe cuánto te cuesta un equipo y a cuánto lo venderías para saber si conviene. No cambia ningún precio guardado."><div className="grid gap-2 sm:grid-cols-5">{[['cost', 'Costo S/'], ['sale', 'Venta S/'], ['commission', 'Comisiones S/'], ['extra', 'Otros gastos S/'], ['target', 'Margen objetivo %']].map(([key, name]) => <label key={key} className="text-xs">{name}<input type="number" min="0" className="mt-1 w-full rounded-lg border p-2 text-sm" value={price[key]} onChange={(e) => setPrice((current) => ({ ...current, [key]: e.target.value }))} /></label>)}</div><div className="mt-4 grid gap-2 text-sm sm:grid-cols-3"><p>Precio mínimo para no perder: <strong className="block text-lg">{price.cost === '' ? 'No disponible' : money(priceCost + extra)}</strong></p><p>Ganarías: <strong className="block text-lg">{money(estimate)}</strong></p><p>Véndelo a esto para lograr tu margen: <strong className="block text-lg">{money(targetPrice)}</strong></p></div></Section>
      <Section id="gan-metas" title="Metas del mes" subtitle="Escribe tu meta y mira el avance. Elige el mismo mes arriba, en los filtros. Se guardan solo en este navegador.">
        <label className="text-xs">Mes <input aria-label="Mes de metas" type="month" value={goalMonth} onChange={(e) => setGoalMonth(e.target.value)} className="ml-2 rounded-lg border p-2" /></label>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">{[['income', 'Ventas S/'], ['grossProfit', 'Ganancia bruta S/'], ['operatingResult', 'Resultado operativo S/'], ['margin', 'Margen %'], ['inventoryCapital', 'Capital máximo inmovilizado S/']].map(([key, title]) => {
          const goal = Number(goals[key]);
          const actual = summary[key];
          const comparable = range.from?.startsWith(goalMonth) && goal > 0 && actual != null;
          const achieved = comparable ? (key === 'inventoryCapital' ? actual <= goal : actual >= goal) : null;
          return <label key={key} className="rounded-xl border p-3 text-xs">{title}<input type="number" min="0" step="0.01" value={goals[key]} onChange={(e) => updateGoal(key, e.target.value)} className="mt-1 w-full rounded-lg border p-2 text-sm" /><span className={`mt-2 block ${achieved ? 'text-emerald-700' : 'text-slate-500'}`}>{comparable ? `${Math.round(actual / goal * 100)}% · diferencia ${key === 'margin' ? percent(actual - goal) : money(actual - goal)}` : goal > 0 ? 'Elige este mes en los filtros para ver el avance' : 'Sin meta'}</span></label>;
        })}</div>
      </Section></>}
    </>}
    {stockSinVender && <StockSinVender {...stockSinVender} onClose={() => setStockSinVender(null)} />}
    {detail && <Details title={detail.title} rows={detail.rows} onClose={() => setDetail(null)} />}
  </div>;
}
