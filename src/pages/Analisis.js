import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';



import ProfitTimeSeries from '../components/analytics/ProfitTimeSeries';
import IncomeCostProfitChart from '../components/analytics/IncomeCostProfitChart';
import MarginByMonth from '../components/analytics/MarginByMonth';
import ProfitComparison from '../components/analytics/ProfitComparison';
import FinancialDashboard from '../components/analytics/FinancialDashboard';
import RegimenesSunat from '../components/analytics/RegimenesSunat';
import FinanzasPanel from '../components/finanzas/FinanzasPanel';
import ProductAnalysisPanel from '../components/analytics/ProductAnalysisPanel';
import { getAnalyticsSummary, getSunatExchangeRate, invalidateAnalyticsCache } from '../services/analytics';

import { TC_FIJO } from '../utils/tipoCambio';
import { BarraParte, COLORES, Glosario, periodoLegible } from '../components/analytics/guia';

const PRODUCT_ANALYSIS_TYPE_LABELS = {
 macbook: 'MacBook',
 macmini: 'Mac mini',
 imac: 'iMac',
 airpods: 'AirPods',
 watch: 'Apple Watch',
 accesorios: 'Accesorios',
 ipad: 'iPad',
 iphone: 'iPhone',
 otro: 'Otro',
};

const PRODUCT_ANALYSIS_TYPE_ORDER = Object.keys(PRODUCT_ANALYSIS_TYPE_LABELS);

const productAnalysisTypeLabel = (value) => {
 const key = String(value || '').trim().toLowerCase();
 if (PRODUCT_ANALYSIS_TYPE_LABELS[key]) return PRODUCT_ANALYSIS_TYPE_LABELS[key];
 return key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Sin tipo';
};







function Card({ title, value, sub }) {
  return (
    <div className="bg-white rounded-xl border shadow-sm p-4">
      <div className="text-sm text-gray-500">{title}</div>
      <div className="text-2xl font-semibold mt-1">{value}</div>
      {sub ? <div className="text-xs text-gray-500 mt-1">{sub}</div> : null}
    </div>
  );
}







function Currency({ v }) {



 const n = Number(v || 0);



 return <>{n.toLocaleString('es-PE', { style: 'currency', currency: 'PEN' })}</>;



}







function Percent({ v }) {



 const n = Number(v || 0);



 return <>{n.toFixed(2)}%</>;



}







function Bar({ label, value, subValue = 0, totalBase = 0, textoTotal = 'sin vender', textoActivo = 'listos para vender' }) {
  const total = Number(value || 0);
  const activos = Math.max(0, Math.min(total, Number(subValue || 0)));
  const base = Number(totalBase || 0);
  const ancho = (n) => `${base > 0 ? Math.min(100, (n / base) * 100) : 0}%`;
  const num = (n) => Number(n).toLocaleString('es-PE', { maximumFractionDigits: 2 });
  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-medium text-slate-800">{label}</span>
        <span className="text-slate-600"><strong className="text-slate-950">{num(total)}</strong> {textoTotal} · <strong className="text-slate-950">{num(activos)}</strong> {textoActivo}</span>
      </div>
      <div className="mt-1.5 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-100">
        <span style={{ width: ancho(activos), backgroundColor: COLORES.ventas }} />
        <span style={{ width: ancho(total - activos), backgroundColor: '#b7cfec' }} />
      </div>
    </div>
  );
}

const TABS_ANALISIS = [
  { id: 'resumen', nombre: 'Resumen', guia: '¿Va bien el negocio? Aquí tienes la respuesta corta.', terminos: ['ganancia', 'margen', 'inmovilizado', 'rotacion'] },
  { id: 'economico', nombre: 'Dinero y stock', guia: 'Dónde está el dinero que pusiste y qué productos siguen sin venderse.', terminos: ['inmovilizado', 'recuperado', 'margen', 'markup', 'rotacion', 'mediana'] },
  { id: 'ganancias', nombre: 'Cuánto ganamos', guia: 'Cuánto ganaste y qué productos te dejan más.', terminos: ['ganancia', 'margen', 'markup', 'rotacion'] },
  { id: 'finanzas', nombre: 'Cobros y caja', guia: 'Cuánto dinero entró de verdad, cuánto salió y quién te debe.', terminos: ['ganancia', 'caja', 'inmovilizado', 'margen'] },
  { id: 'productos', nombre: 'Precios por modelo', guia: 'A cuánto se vende cada modelo y cuánto pagar como máximo para ganar.', terminos: ['rotacion', 'markup', 'mediana'] },
  { id: 'sunat', nombre: 'SUNAT', guia: 'Cuánto pagarías de impuestos en cada régimen y cuánto de lo que compraste está declarado.', terminos: ['dec', 'caja'] },
];

export default function Analisis({ setVista, analisisBack = 'home' }) {



 const fmtDate = (d) => {



 if (!d) return '-';



 const dateOnly = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/);

 if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;



 const dt = new Date(d);



 if (isNaN(dt.getTime())) return '-';



 const dd = String(dt.getDate()).padStart(2, '0');



 const mm = String(dt.getMonth() + 1).padStart(2, '0');



 const yyyy = dt.getFullYear();



 return `${dd}/${mm}/${yyyy}`;



 };

 const fmtUSD = (value) => {



 if (value === null || value === undefined) return '-';



 const n = Number(value);



 if (!isFinite(n)) return '-';



 return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });



 };



 const fmtSolesLocal = (value) => {



 if (value === null || value === undefined) return '-';



 const n = Number(value);



 if (!isFinite(n)) return '-';



 return n.toLocaleString('es-PE', { style: 'currency', currency: 'PEN' });



 };



 const fmtSignedSoles = (value) => {

 const n = Number(value);

 if (!isFinite(n)) return '-';

 const sign = n > 0 ? '+' : '';

 return `${sign}${fmtSolesLocal(n)}`;

};



const medianLocal = (arr) => {



 const clean = (arr || []).filter((n) => isFinite(n) && n > 0).sort((a, b) => a - b);



 if (!clean.length) return null;



 const mid = Math.floor(clean.length / 2);



 if (clean.length % 2 === 1) return clean[mid];



 return (clean[mid - 1] + clean[mid]) / 2;



 };



 const normalizeEstado = (value) => {

 const s = value == null ? '' : String(value);

 return s.trim().toLowerCase();

};

const applyEstadoFilter = (series = [], estado) => {

 const key = normalizeEstado(estado);

 if (!key || key === 'todos') return series;

 return series.filter((p) => normalizeEstado(p?.estado) === key);

};

const countEstados = (series = []) => {

 const counts = { nuevo: 0, usado: 0, total: 0 };

 series.forEach((p) => {

  counts.total += 1;

  const e = normalizeEstado(p?.estado);

  if (e === 'nuevo') counts.nuevo += 1;

  if (e === 'usado') counts.usado += 1;

 });

 return counts;

};

const applyAccessoryFilter = (series = [], category) => {
 const key = String(category || '').trim().toLowerCase();
 if (!key || key === 'todos') return series;
 return series.filter((row) => String(row?.accesoriosCategoria || 'sin_nada').toLowerCase() === key);
};

const countAccessoryCategories = (series = []) => {
 const counts = { caja: 0, accesorios: 0, sin_nada: 0, total: 0 };
 series.forEach((row) => {
  const key = String(row?.accesoriosCategoria || 'sin_nada').toLowerCase();
  counts.total += 1;
  if (Object.prototype.hasOwnProperty.call(counts, key)) counts[key] += 1;
 });
 return counts;
};







 const quantileLocal = (arr, q) => {

 const clean = (arr || []).filter((n) => isFinite(n)).sort((a, b) => a - b);

 if (!clean.length) return null;

 const pos = (clean.length - 1) * q;

 const base = Math.floor(pos);

 const rest = pos - base;

 if (clean[base + 1] !== undefined) return clean[base] + rest * (clean[base + 1] - clean[base]);

 return clean[base];

};

const sanitizeSeries = (series = []) => {

 const vals = series.map((p) => p.val).filter((v) => isFinite(v));

 if (vals.length < 4) return { series: series.slice(), removed: 0, bounds: null };

 const q1 = quantileLocal(vals, 0.25);

 const q3 = quantileLocal(vals, 0.75);

 if (q1 == null || q3 == null) return { series: series.slice(), removed: 0, bounds: null };

 const iqr = Math.max(1, q3 - q1);

 const lower = q1 - 1.5 * iqr;

 const upper = q3 + 1.5 * iqr;

 const filtered = series.filter((p) => p.val >= lower && p.val <= upper);

 return { series: filtered, removed: Math.max(0, series.length - filtered.length), bounds: { lower, upper } };

};

const buildTrendStats = (series = []) => {

 if (series.length < 2) return null;

 const first = series[0];

 const last = series[series.length - 1];

 const days = Math.max(1, Math.round((last.ts - first.ts) / (1000 * 60 * 60 * 24)));

 const change = +(last.val - first.val).toFixed(2);

 const per30 = +((change / days) * 30).toFixed(2);

 return { change, days, per30 };

};


 const buildSeries = (rows = [], { dateKey, valueKey } = {}) => {
  return rows
   .map((row) => {
    const rawDate = row?.[dateKey];
    const rawVal = row?.[valueKey];
    const ts = rawDate ? Date.parse(rawDate) : NaN;
    const val = Number(rawVal);
    if (!isFinite(ts) || !isFinite(val) || val <= 0) return null;
    return {
     ts,
     val,
     date: rawDate,
     productoId: row?.productoId ?? null,
     estado: normalizeEstado(row?.estado),
     accesoriosCategoria: row?.accesoriosCategoria || 'sin_nada',
    };
   })
   .filter(Boolean)
   .sort((a, b) => a.ts - b.ts);
 };

 const buildDropStats = (series = []) => {
  const drops = [];
  for (let i = 1; i < series.length; i += 1) {
   const prev = series[i - 1];
   const cur = series[i];
   if (cur.val < prev.val) {
    const days = Math.max(1, Math.round((cur.ts - prev.ts) / (1000 * 60 * 60 * 24)));
    drops.push({ from: prev, to: cur, days, delta: prev.val - cur.val });
   }
  }
  const count = drops.length;
  const avgDays = count ? Math.round(drops.reduce((s, d) => s + d.days, 0) / count) : 0;
  const avgDrop = count ? +(drops.reduce((s, d) => s + d.delta, 0) / count).toFixed(2) : 0;
  return { count, avgDays, avgDrop, drops };
 };



 const [loading, setLoading] = useState(true);



 const [error, setError] = useState('');





 // Filtros: mes/anio (aplica al cambiar), vendedor y producto
 const [dateMode, setDateMode] = useState('month');
 const [appliedDates, setAppliedDates] = useState({ from: '', to: '' });
 const [yearDraft, setYearDraft] = useState(() => String(new Date().getFullYear()));
 useEffect(() => {
 if (dateMode === 'year' && appliedDates.from) setYearDraft(appliedDates.from);
 }, [dateMode, appliedDates.from]);
 const [sellerFilter, setSellerFilter] = useState('');
 const [compareMode, setCompareMode] = useState('month');

 const [productFilters, setProductFilters] = useState({ tipo: '', gama: '', proc: '', pantalla: '', estado: '', ram: '', ssd: '' });


 const cacheKey = useMemo(() => {



 const parts = [
 dateMode,



 appliedDates.from || '',



 appliedDates.to || '',



 sellerFilter || '',



 ].join(':');



 return `analytics:lastSummary:v7:${parts}`;



 }, [dateMode, appliedDates.from, appliedDates.to, sellerFilter]);







 // Lee snapshot cacheado para render inmediato (SWR: stale-while-revalidate)



 const [data, setData] = useState(() => {



 try {



 const raw = cacheKey ? localStorage.getItem(cacheKey) : null;







 const parsed = raw ? JSON.parse(raw) : null;



 return parsed && typeof parsed === 'object' ? parsed : null;



 } catch {



 return null;



 }



});

const dataRef = useRef(data);
const loadRequestRef = useRef(0);
useEffect(() => {
dataRef.current = data;
}, [data]);

useEffect(() => {
 try {
  const raw = cacheKey ? localStorage.getItem(cacheKey) : null;
  const cached = raw ? JSON.parse(raw) : null;
  const next = cached && typeof cached === 'object' ? cached : null;
  dataRef.current = next;
  setData(next);
  const rawTs = cacheKey ? localStorage.getItem(`${cacheKey}:ts`) : null;
  setLastUpdated(rawTs ? Number(rawTs) : null);
 } catch {
  dataRef.current = null;
  setData(null);
  setLastUpdated(null);
 }
}, [cacheKey]);

const [isStale, setIsStale] = useState(false);



 // Vista sencilla por defecto; "Completo" agrega las tablas y filtros avanzados.
 const [detalle, setDetalle] = useState(() => { try { return localStorage.getItem('analisis:detalle') === '1'; } catch { return false; } });
 const cambiarDetalle = (valor) => {
 setDetalle(valor);
 try { localStorage.setItem('analisis:detalle', valor ? '1' : '0'); } catch { /* sin almacenamiento */ }
 };
 const [tab, setTab] = useState('resumen'); // 'resumen' | 'economico' | 'sunat' | 'productos' | 'ganancias' | 'pedido'



 const [lastUpdated, setLastUpdated] = useState(() => {



 try {



 const raw = cacheKey ? localStorage.getItem(`${cacheKey}:ts`) : null;



 return raw ? Number(raw) : null;



 } catch { return null; }



 });

 const [yearlyData, setYearlyData] = useState(null);
 const [yearlyError, setYearlyError] = useState('');
 const [salesHistoryData, setSalesHistoryData] = useState(null);
 const [salesHistoryError, setSalesHistoryError] = useState('');
 const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
 const [sunatFx, setSunatFx] = useState({ buy: TC_FIJO, sell: TC_FIJO, date: null, fallback: true, reason: '', authMode: null });
 const [sunatFxError, setSunatFxError] = useState('');
 const [curvaModal, setCurvaModal] = useState({
  open: false,
  title: '',
  costSeries: [],
  saleSeries: [],
  costSeriesRaw: [],
  saleSeriesRaw: [],
  comprasDetalleRaw: [],
  costStats: null,
  saleStats: null,
  saleTrend: null,
  estadoFiltro: "todos",
  estadoCounts: { nuevo: 0, usado: 0 },
  accesoriosFiltro: 'todos',
  accesoriosCounts: { caja: 0, accesorios: 0, sin_nada: 0, total: 0 },
 });

 useEffect(() => {
  if (!curvaModal.open) return undefined;
  const previousOverflow = document.body.style.overflow;
  const handleKeyDown = (event) => {
   if (event.key === 'Escape') setCurvaModal((state) => ({ ...state, open: false }));
  };
  document.body.style.overflow = 'hidden';
  window.addEventListener('keydown', handleKeyDown);
  return () => {
   document.body.style.overflow = previousOverflow;
   window.removeEventListener('keydown', handleKeyDown);
  };
 }, [curvaModal.open]);

 const monthStart = (monthStr = '') => {
 if (!monthStr) return '';
 const [y, m] = monthStr.split('-').map((v) => Number(v));
 if (!y || !m) return '';
 return `${y}-${String(m).padStart(2, '0')}-01`;
 };

 const monthEnd = (monthStr = '') => {
 if (!monthStr) return '';
 const [y, m] = monthStr.split('-').map((v) => Number(v));
 if (!y || !m) return '';
 const lastDay = new Date(y, m, 0).getDate();
 return `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
 };

 const yearStart = (yearStr = '') => {
 if (!yearStr) return '';
 const y = Number(yearStr);
 if (!y) return '';
 return `${y}-01-01`;
 };

 const yearEnd = (yearStr = '') => {
 if (!yearStr) return '';
 const y = Number(yearStr);
 if (!y) return '';
 return `${y}-12-31`;
 };

 const openCurvaModal = ({ title, costSeries, saleSeries, comprasDetalle }) => {
 const counts = countEstados(comprasDetalle || []);
  const accesoriosCounts = countAccessoryCategories(comprasDetalle || []);
  const estadoFiltro = counts.nuevo || counts.usado
   ? (counts.nuevo >= counts.usado ? 'nuevo' : 'usado')
   : 'todos';
  setCurvaModal({
    open: true,
    title,
    costSeries,
    saleSeries,
    costSeriesRaw: costSeries,
    saleSeriesRaw: saleSeries,
    comprasDetalleRaw: comprasDetalle || [],
    estadoFiltro,
    estadoCounts: counts,
    accesoriosFiltro: 'todos',
    accesoriosCounts,
  });
 };
 // Curvas de un modelo del panel de análisis (compras y ventas ya etiquetadas con estado y presentación).
 const openProductModelCurves = (model) => {
  const compras = (model?.compras || []).map((row) => ({ ...row, estado: row.estadoNorm }));
  const ventas = (model?.ventas || []).map((row) => ({ ...row, estado: row.estadoNorm }));
  openCurvaModal({
   title: model?.label || model?.tipo || 'Producto',
   costSeries: buildSeries(compras, { dateKey: 'fechaCompra', valueKey: 'precioUSD' }),
   saleSeries: buildSeries(ventas, { dateKey: 'fechaVenta', valueKey: 'precioVenta' }),
   comprasDetalle: compras,
  });
 };


 const curvaDerived = (() => {
  const selectedEstado = curvaModal.estadoFiltro || 'todos';
  const selectedAccesorios = curvaModal.accesoriosFiltro || 'todos';
  const costAll = curvaModal.costSeriesRaw || curvaModal.costSeries || [];
  const comprasAll = curvaModal.comprasDetalleRaw || [];
  const saleAll = curvaModal.saleSeriesRaw || curvaModal.saleSeries || [];
  let costFiltered = applyAccessoryFilter(applyEstadoFilter(costAll, selectedEstado), selectedAccesorios);
  let saleFiltered = applyAccessoryFilter(applyEstadoFilter(saleAll, selectedEstado), selectedAccesorios);
  const comprasFiltered = applyAccessoryFilter(applyEstadoFilter(comprasAll, selectedEstado), selectedAccesorios);
  let usedFallback = false;
  if (selectedEstado !== 'todos' && costFiltered.length === 0 && saleFiltered.length > 0) {
    const ids = new Set(saleFiltered.map((p) => p.productoId).filter(Boolean));
    if (ids.size) {
      costFiltered = costAll.filter((p) => ids.has(p.productoId));
      usedFallback = true;
    }
  }
  const costClean = sanitizeSeries(costFiltered);
  const saleClean = sanitizeSeries(saleFiltered);
  const costSeriesClean = costClean.series;
  const saleSeriesClean = saleClean.series;
  return {
    selectedEstado,
    selectedAccesorios,
    costSeries: costSeriesClean,
    saleSeries: saleSeriesClean,
    costOutliers: costClean.removed,
    saleOutliers: saleClean.removed,
    priceMedians: {
      cost: medianLocal(costSeriesClean.map((point) => point.val)),
      sale: medianLocal(saleSeriesClean.map((point) => point.val)),
    },
    costTrend: buildTrendStats(costSeriesClean),
    saleTrend: buildTrendStats(saleSeriesClean),
    costStats: buildDropStats(costSeriesClean),
    saleStats: buildDropStats(saleSeriesClean),
    costCount: costSeriesClean.length,
    saleCount: saleSeriesClean.length,
    costCountRaw: costFiltered.length,
    saleCountRaw: saleFiltered.length,
    comprasCountRaw: comprasFiltered.length,
    usedFallback,
  };

})();
const estadoCounts = curvaModal.estadoCounts || { nuevo: 0, usado: 0 };
const estadoOptions = [
  { key: 'todos', label: 'Todos', count: estadoCounts.total ?? (estadoCounts.nuevo + estadoCounts.usado) },
  { key: 'nuevo', label: 'Nuevo', count: estadoCounts.nuevo },
  { key: 'usado', label: 'Usado', count: estadoCounts.usado },
];
const accesoriosCounts = curvaModal.accesoriosCounts || { caja: 0, accesorios: 0, sin_nada: 0, total: 0 };
const accesoriosOptions = [
  { key: 'todos', label: 'Todos', count: accesoriosCounts.total },
  { key: 'caja', label: 'Con caja', count: accesoriosCounts.caja },
  { key: 'accesorios', label: 'Solo accesorios', count: accesoriosCounts.accesorios },
  { key: 'sin_nada', label: 'Sin nada', count: accesoriosCounts.sin_nada },
];
const renderCurvaChart = (costSeries, saleSeries) => {
  const all = [...(costSeries || []), ...(saleSeries || [])];
  if (!all.length) {
    return <div className="text-sm text-gray-500">No hay datos suficientes para graficar.</div>;
  }
  const width = 720;
  const height = 300;
  const pad = 42;
  const minX = Math.min(...all.map((p) => p.ts));
  const maxX = Math.max(...all.map((p) => p.ts));
  const rangeX = Math.max(1, maxX - minX);
  const axisBounds = (series) => {
    const values = (series || []).map((point) => point.val).filter(Number.isFinite);
    if (!values.length) return { min: 0, range: 1 };
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = Math.max(1, max - min);
    const padding = range * 0.12;
    return { min: Math.max(0, min - padding), range: Math.max(1, (max + padding) - Math.max(0, min - padding)) };
  };
  const costBounds = axisBounds(costSeries);
  const saleBounds = axisBounds(saleSeries);
  const x = (ts) => pad + ((ts - minX) / rangeX) * (width - pad * 2);
  const yFor = (val, bounds) => height - pad - ((val - bounds.min) / bounds.range) * (height - pad * 2);
  const yCost = (val) => yFor(val, costBounds);
  const ySale = (val) => yFor(val, saleBounds);
  const buildPath = (series, yValue) => {
    if (!series.length) return '';
    return series
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${x(p.ts).toFixed(2)} ${yValue(p.val).toFixed(2)}`)
      .join(' ');
  };const buildArea = (series, yValue) => {
    if (!series.length) return '';
    const baseY = height - pad;
    const head = series
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${x(p.ts).toFixed(2)} ${yValue(p.val).toFixed(2)}`)
      .join(' ');
    const tail = `L ${x(series[series.length - 1].ts).toFixed(2)} ${baseY.toFixed(2)} L ${x(series[0].ts).toFixed(2)} ${baseY.toFixed(2)} Z`;
    return `${head} ${tail}`;
  };
  const costPath = buildPath(costSeries || [], yCost);
  const salePath = buildPath(saleSeries || [], ySale);
  const costArea = buildArea(costSeries || [], yCost);
  const saleArea = buildArea(saleSeries || [], ySale);
  const gridY = 5;
  const gridX = 6;
  const costTicks = Array.from({ length: gridY + 1 }, (_, i) => costBounds.min + (costBounds.range * i) / gridY);
  const saleTicks = Array.from({ length: gridY + 1 }, (_, i) => saleBounds.min + (saleBounds.range * i) / gridY);
  const primaryTicks = costSeries?.length ? costTicks : saleTicks;
  const primaryY = costSeries?.length ? yCost : ySale;
  const primaryFormat = costSeries?.length ? fmtUSD : fmtSolesLocal;
  const xTicks = Array.from({ length: gridX + 1 }, (_, i) => minX + (rangeX * i) / gridX);
  const minLabel = fmtDate(new Date(minX));
  const maxLabel = fmtDate(new Date(maxX));

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-72 rounded-xl border border-slate-200 bg-white shadow-sm">
      <defs>
        <linearGradient id="costArea" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#10b981" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="saleArea" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#6366f1" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
        </linearGradient>
        <filter id="softGlow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <clipPath id="chartClip">
          <rect x={pad} y={pad} width={width - pad * 2} height={height - pad * 2} rx="10" />
        </clipPath>
      </defs>

      <rect x="8" y="8" width={width - 16} height={height - 16} rx="16" fill="#f8fafc" />

      {primaryTicks.map((val, idx) => (
        <g key={`gridy-${idx}`}>
          <line
            x1={pad}
            y1={primaryY(val)}
            x2={width - pad}
            y2={primaryY(val)}
            stroke="#e2e8f0"
            strokeDasharray="4 6"
          />
          <text x={10} y={primaryY(val) + 4} fontSize="9" fill={costSeries?.length ? '#059669' : '#4f46e5'}>
            {primaryFormat(val)}
          </text>
        </g>
      ))}

      {xTicks.map((val, idx) => (
        <line
          key={`gridx-${idx}`}
          x1={x(val)}
          y1={pad}
          x2={x(val)}
          y2={height - pad}
          stroke="#f1f5f9"
        />
      ))}

      <g clipPath="url(#chartClip)">
        {costArea && <path d={costArea} fill="url(#costArea)" />}
        {saleArea && <path d={saleArea} fill="url(#saleArea)" />}
        {costPath && (
          <path d={costPath} fill="none" stroke="#10b981" strokeWidth="2.6" filter="url(#softGlow)" />
        )}
        {salePath && (
          <path d={salePath} fill="none" stroke="#6366f1" strokeWidth="2.6" filter="url(#softGlow)" />
        )}
        {(costSeries || []).map((p, idx) => (
          <circle key={`c-${idx}`} cx={x(p.ts)} cy={yCost(p.val)} r="4" fill="#10b981" stroke="#ffffff" strokeWidth="2"><title>{`Compra: ${fmtUSD(p.val)} | ${fmtDate(p.date)}`}</title></circle>
        ))}
        {(saleSeries || []).map((p, idx) => (
          <circle key={`s-${idx}`} cx={x(p.ts)} cy={ySale(p.val)} r="4" fill="#6366f1" stroke="#ffffff" strokeWidth="2"><title>{`Venta: ${fmtSolesLocal(p.val)} | ${fmtDate(p.date)}`}</title></circle>
        ))}
      </g>

      <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="#cbd5f5" />
      <line x1={pad} y1={pad} x2={pad} y2={height - pad} stroke="#cbd5f5" />

      <text x={pad} y={height - 12} fontSize="10" fill="#94a3b8">{minLabel}</text>
      <text x={width - pad} y={height - 12} textAnchor="end" fontSize="10" fill="#94a3b8">
        {maxLabel}
      </text>
    </svg>
  );
 };

 const yearKey = dateMode === 'year' && appliedDates.from
 ? appliedDates.from
 : (appliedDates.from ? appliedDates.from.split('-')[0] : String(new Date().getFullYear()));
 const sunatFxDate = useMemo(() => {
 const today = new Date();
 const todayYmd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
 let target = '';
 if (dateMode === 'year') {
 target = yearEnd(appliedDates.from || yearKey);
 } else {
 target = monthEnd(appliedDates.from || appliedDates.to || '');
 }
 if (!target) return todayYmd;
 return target > todayYmd ? todayYmd : target;
 }, [appliedDates.from, appliedDates.to, dateMode, yearKey]);
 const profitRange = useMemo(() => {
 const from = dateMode === 'year' ? yearStart(yearKey) : monthStart(appliedDates.from);
 const to = dateMode === 'year' ? yearEnd(yearKey) : monthEnd(appliedDates.to);
 return { from: from || undefined, to: to || undefined };
 }, [appliedDates.from, appliedDates.to, dateMode, yearKey]);

 const compareRange = useMemo(() => {
 if (dateMode === 'year' || compareMode === 'year') {
 return { from: yearStart(yearKey), to: yearEnd(yearKey) };
 }
 if (appliedDates.from) {
 return { from: monthStart(appliedDates.from), to: monthEnd(appliedDates.to || appliedDates.from) };
 }
 return { from: yearStart(yearKey), to: yearEnd(yearKey) };
 }, [appliedDates.from, appliedDates.to, compareMode, dateMode, yearKey]);

 const profitFilters = useMemo(
 () => ({
 vendedor: sellerFilter || undefined,
 }),
 [sellerFilter],
 );
 const buildSummaryQuery = useCallback(({ fromDate = '', toDate = '' } = {}) => {
 const q = new URLSearchParams();
 // Sin refresh: el backend sirve su caché y la invalida al haber escrituras.
 if (fromDate) {
 q.set('fromVenta', fromDate);
 q.set('fromCompra', fromDate);
 }
 if (toDate) {
 q.set('toVenta', toDate);
 q.set('toCompra', toDate);
 }
 if (sellerFilter) q.set('vendedor', sellerFilter);
 return q;
 }, [sellerFilter]);


 const loadSunatFx = useCallback(async () => {
 setSunatFxError('');
 try {
 const res = await getSunatExchangeRate(sunatFxDate ? { date: sunatFxDate } : {});
 setSunatFx({
 buy: Number(res?.buy ?? TC_FIJO) || TC_FIJO,
 sell: Number(res?.sell ?? TC_FIJO) || TC_FIJO,
 date: res?.date || sunatFxDate,
 fallback: !!res?.fallback,
 reason: res?.reason || '',
 authMode: res?.authMode || null,
 });
 } catch (e) {
 setSunatFx({
 buy: TC_FIJO,
 sell: TC_FIJO,
 date: sunatFxDate || null,
 fallback: true,
 reason: 'No se pudo consultar TC SUNAT.',
 authMode: null,
 });
 setSunatFxError(e.message || 'Error');
 }
 }, [sunatFxDate]);









 const load = useCallback(async () => {

 const requestId = ++loadRequestRef.current;



 setLoading(!dataRef.current); // si hay snapshot, no bloquear todo el layout



 setIsStale(!!dataRef.current);



 setError('');



 try {
 const fromDate = dateMode === 'year' ? yearStart(yearKey) : monthStart(appliedDates.from);
 const toDate = dateMode === 'year' ? yearEnd(yearKey) : monthEnd(appliedDates.to);
 const q = buildSummaryQuery({ fromDate, toDate });



 const res = await getAnalyticsSummary(Object.fromEntries(q.entries()));

 if (requestId !== loadRequestRef.current) return;



 setData(res);
 if (dateMode === 'year') {
 setYearlyData(res);
 setYearlyError('');
 }



 try {



 localStorage.setItem(cacheKey, JSON.stringify(res));



 const ts = Date.now();



 localStorage.setItem(`${cacheKey}:ts`, String(ts));



 setLastUpdated(ts);



 } catch {}



 } catch (e) {

 if (requestId !== loadRequestRef.current) return;



 setError(e.message || 'Error');



 } finally {

 if (requestId !== loadRequestRef.current) return;



 setLoading(false);



 setIsStale(false);



 }



 }, [appliedDates.from, appliedDates.to, buildSummaryQuery, dateMode, yearKey, cacheKey]);







 useEffect(() => {
 load();
 }, [load]);

 useEffect(() => {
 const reloadFresh = () => {
 invalidateAnalyticsCache();
 setHistoryRefreshKey((current) => current + 1);
 load();
 };
 const handleViewActivated = (event) => {
 if (event?.detail?.view === 'analisis') reloadFresh();
 };
 window.addEventListener('ventas-updated', reloadFresh);
 window.addEventListener('productos-updated', reloadFresh);
 window.addEventListener('app-view-activated', handleViewActivated);
 return () => {
 window.removeEventListener('ventas-updated', reloadFresh);
 window.removeEventListener('productos-updated', reloadFresh);
 window.removeEventListener('app-view-activated', handleViewActivated);
 };
 }, [load]);

 // El historial completo solo alimenta "Ventas y margen por mes/año" (Económico en Todo o Año).
 const needsSalesHistory = detalle && tab === 'economico' && ((!appliedDates.from && !appliedDates.to) || dateMode === 'year');
 const salesHistoryKeyRef = useRef('');
 useEffect(() => {
 if (!needsSalesHistory) return undefined;
 const key = `${sellerFilter}|${historyRefreshKey}`;
 if (salesHistoryKeyRef.current === key) return undefined;
 salesHistoryKeyRef.current = key;
 let alive = true;
 setSalesHistoryError('');
 setSalesHistoryData(null);
 getAnalyticsSummary(sellerFilter ? { vendedor: sellerFilter } : {})
 .then((res) => {
 if (alive) setSalesHistoryData(res);
 })
 .catch((e) => {
 if (alive) setSalesHistoryError(e?.message || 'No se pudo cargar el historial de ventas.');
 salesHistoryKeyRef.current = '';
 });
 // Si se desmonta o cambia la clave antes de responder, permitir reintentar.
 return () => { if (alive) salesHistoryKeyRef.current = ''; alive = false; };
 }, [sellerFilter, historyRefreshKey, needsSalesHistory]);

 // El resumen anual solo se usa en modo Año, y allí ya lo carga `load`.



 useEffect(() => {
 loadSunatFx();
 }, [loadSunatFx]);







 const generalInvRows = useMemo(() => {
 const rows = (data?.inventoryByType || []).map((x) => ({
 tipo: x.tipo,
 unidades: Number(x.unidades || 0),
 activos: Number(x.activos || 0),
 capital: Number(x.capital || 0),
 }));
 return rows;
 }, [data?.inventoryByType]);

 const generalInvTotalUnits = useMemo(
 () => generalInvRows.reduce((s, x) => s + (Number(x.unidades || 0) || 0), 0),
 [generalInvRows],
 );

 const generalTypeEconomicsRows = useMemo(() => {
 const rows = Array.isArray(data?.sales?.financialByType) ? data.sales.financialByType : [];
 return rows.map((x) => ({
 tipo: x.tipo,
 unidadesCompradas: Number(x.unidadesCompradas || 0),
 unidadesVendidas: Number(x.unidadesVendidas || 0),
 porcentajeSobreTotalProductos: Number(x.porcentajeSobreTotalProductos || 0),
 compradoTotal: Number(x.compradoTotal || 0),
 vendidoTotal: Number(x.vendidoTotal || 0),
 gananciaTotal: Number(x.gananciaTotal || 0),
 margenPromedio: Number(x.margenPromedio || 0),
 rotacionMedia: x.rotacionMedia == null ? null : Number(x.rotacionMedia),
 }));
 }, [data?.sales?.financialByType]);

 const yearMonthKeyFromCompras = useMemo(() => {
 if (dateMode !== 'year') return '';
 const keys = (data?.comprasPeriodo || [])
 .map((p) => String(p?.fechaCompra || '').slice(0, 7))
 .filter((m) => /^\d{4}-\d{2}$/.test(m));
 if (!keys.length) return '';
 keys.sort();
 return keys[keys.length - 1];
 }, [dateMode, data?.comprasPeriodo]);

 const comprasDelMesEnYear = useMemo(() => {
 const all = data?.comprasPeriodo || [];
 if (dateMode !== 'year') return all;
 if (!yearMonthKeyFromCompras) return [];
 return all.filter((p) => String(p?.fechaCompra || '').slice(0, 7) === yearMonthKeyFromCompras);
 }, [dateMode, data?.comprasPeriodo, yearMonthKeyFromCompras]);

 const comprasPeriodoVista = useMemo(() => {
 if (dateMode === 'year') return comprasDelMesEnYear;
 return data?.comprasPeriodo || [];
 }, [dateMode, comprasDelMesEnYear, data?.comprasPeriodo]);

 // Compras en soles no tienen precio en dólares: no se convierten.
 const getCompraUsdBase = useCallback((p) => {
 if (p?.monedaCompra === 'PEN') return 0;
 const usd = Number(p?.precioUSD || 0);
 if (isFinite(usd) && usd > 0) return usd;
 const pen = Number(p?.costoTotal || 0);
 return TC_FIJO > 0 && isFinite(pen) && pen > 0 ? pen / TC_FIJO : 0;
 }, []);

 // Valor del producto en soles con el tipo de cambio real de la compra (sin envío).
 const getCompraPenBase = useCallback((p) => {
 const soles = Number(p?.valorSoles);
 if (isFinite(soles) && soles > 0) return soles;
 return getCompraUsdBase(p) * TC_FIJO;
 }, [getCompraUsdBase]);

 // Ratio ponderado del periodo (Σganancia / Σingresos), no la última fila.
 const margenPeriodo = useMemo(() => {
 const rows = (data?.sales?.perMonth || []).filter((row) => Number(row?.ingresos || 0) !== 0 || Number(row?.ganancia || 0) !== 0);
 if (!rows.length) return null;
 // El margen se mide solo sobre ventas con costo conocido (ingresosConCosto).
 const ingresos = rows.reduce((sum, row) => sum + (Number(row?.ingresosConCosto ?? row?.ingresos ?? 0) || 0), 0);
 const ganancia = rows.reduce((sum, row) => sum + (Number(row?.ganancia || 0) || 0), 0);
 const sinCosto = rows.reduce((sum, row) => sum + (Number(row?.ventasSinCosto || 0) || 0), 0);
 const costo = ingresos - ganancia;
 return {
 sinCosto,
 meses: rows.length,
 ganancia: +ganancia.toFixed(2),
 margen: ingresos > 0 ? (ganancia / ingresos) * 100 : 0,
 markup: costo > 0 ? (ganancia / costo) * 100 : 0,
 };
 }, [data?.sales?.perMonth]);

 const comprasPeriodoVistaResumen = useMemo(() => {
 const rows = comprasPeriodoVista || [];
 // Con filtro de vendedor, un producto "ambos" cuenta su parte (0,5), igual que la tarjeta de inventario.
 const share = (p) => Number(p?.participacion ?? 1) || 0;
 const unidades = +rows.reduce((sum, p) => sum + share(p), 0).toFixed(2);
 const activos = (() => {
 const key = dateMode === 'year' ? yearMonthKeyFromCompras : appliedDates.from;
 const list = (data?.noVendidosDelPeriodo || []).filter((p) => {
 if (!key) return true;
 return String(p?.fechaCompra || '').slice(0, 7) === key;
 });
 return +list.reduce((sum, p) => sum + share(p), 0).toFixed(2);
 })();
 const capitalUsd = rows.reduce((sum, p) => sum + getCompraUsdBase(p), 0);
 const capital = rows.reduce((sum, p) => sum + getCompraPenBase(p), 0);
 return { unidades, activos, capital, capitalUsd };
 }, [comprasPeriodoVista, data?.noVendidosDelPeriodo, dateMode, yearMonthKeyFromCompras, appliedDates.from, getCompraUsdBase, getCompraPenBase]);

 const inventarioTotalPeriodo = (!appliedDates.from && !appliedDates.to)
 ? (data?.summary?.inventoryHistoricalPurchasedUnits ?? generalInvTotalUnits)
 : (data?.summary?.comprasPeriodoUnidades ?? '-');

 const inventarioPromedioMensual = useMemo(() => {
 const mostrarPromedio = (!appliedDates.from && !appliedDates.to) || dateMode === 'year';
 if (!mostrarPromedio) return null;
 const meses = new Map();
 for (const p of data?.comprasPeriodo || []) {
 const mes = String(p?.fechaCompra || '').slice(0, 7);
 if (!/^\d{4}-\d{2}$/.test(mes)) continue;
 const unidades = Number(p?.participacion ?? 1) || 0;
 meses.set(mes, (meses.get(mes) || 0) + unidades);
 }
 if (!meses.size) return null;
 const total = Array.from(meses.values()).reduce((sum, n) => sum + n, 0);
 return +(total / meses.size).toFixed(1);
 }, [appliedDates.from, appliedDates.to, dateMode, data?.comprasPeriodo]);

 const inventarioTipoComprasVista = useMemo(() => {
 const key = dateMode === 'year' ? yearMonthKeyFromCompras : appliedDates.from;
 const activosShare = new Map(
 (data?.noVendidosDelPeriodo || [])
 .filter((p) => {
 if (!key) return true;
 return String(p?.fechaCompra || '').slice(0, 7) === key;
 })
 .filter((p) => p?.productoId)
 .map((p) => [p.productoId, Number(p?.participacion ?? 1) || 0])
 );
 const map = new Map();
 for (const p of comprasPeriodoVista || []) {
 const tipo = String(p?.tipo || 'otro').toLowerCase() || 'otro';
 const prev = map.get(tipo) || { tipo, unidades: 0, activos: 0, capital: 0 };
 prev.unidades += Number(p?.participacion ?? 1) || 0;
 prev.activos += activosShare.get(p?.productoId) || 0;
 prev.capital += Number(p?.costoTotal || 0) || 0;
 map.set(tipo, prev);
 }
 return Array.from(map.values()).sort((a, b) => b.unidades - a.unidades);
 }, [comprasPeriodoVista, data?.noVendidosDelPeriodo, dateMode, yearMonthKeyFromCompras, appliedDates.from]);

const comprasPeriodoVistaLabel = useMemo(() => {
 if (dateMode === 'year') {
 return yearMonthKeyFromCompras ? `Mes: ${yearMonthKeyFromCompras}` : `A${'\u00f1'}o: ${appliedDates.from || yearKey}`;
 }
 return appliedDates.from ? `Mes: ${appliedDates.from}` : 'Mes seleccionado';
}, [dateMode, yearMonthKeyFromCompras, appliedDates.from, yearKey]);

const gananciasResumen = useMemo(() => {
 const useAllMonths = dateMode !== 'year' && !appliedDates.from && !appliedDates.to;
 const salesSource = dateMode === 'year'
 ? (yearlyData?.sales?.perMonth || [])
 : (data?.sales?.perMonth || []);
 const purchasesSource = dateMode === 'year'
 ? (yearlyData?.comprasPeriodo || [])
 : (data?.comprasPeriodo || []);
 const salesRowsRaw = salesSource
 .filter((m) => useAllMonths || String(m?.month || '').startsWith(`${yearKey}-`));
 const purchaseRowsRaw = purchasesSource
 .filter((p) => useAllMonths || String(p?.fechaCompra || '').startsWith(`${yearKey}-`));

 const ingresosByMonth = new Map();
 const gananciaByMonth = new Map();
 const ingresosConCostoByMonth = new Map();
 for (const row of salesRowsRaw) {
 const month = String(row?.month || '').slice(0, 7);
 if (!month) continue;
 ingresosByMonth.set(month, Number(row?.ingresos || 0) || 0);
 gananciaByMonth.set(month, Number(row?.ganancia || 0) || 0);
 ingresosConCostoByMonth.set(month, Number(row?.ingresosConCosto ?? row?.ingresos ?? 0) || 0);
 }

 const gastosByMonth = new Map();
 for (const row of purchaseRowsRaw) {
 const month = String(row?.fechaCompra || '').slice(0, 7);
 if (!month) continue;
 gastosByMonth.set(month, (gastosByMonth.get(month) || 0) + (Number(row?.costoTotal || 0) || 0));
 }

 const months = Array.from(new Set([
 ...Array.from(ingresosByMonth.keys()),
 ...Array.from(gastosByMonth.keys()),
 ])).sort();

 const rows = months.map((month) => {
 const ingresos = +(Number(ingresosByMonth.get(month) || 0)).toFixed(2);
 const ganancia = +(Number(gananciaByMonth.get(month) || 0)).toFixed(2);
 const gastos = +(Number(gastosByMonth.get(month) || 0)).toFixed(2);
 const gananciaReal = +(ingresos - gastos).toFixed(2);
 // El margen se calcula solo con las ventas que tienen costo conocido.
 const ingresosConCosto = +(Number(ingresosConCostoByMonth.get(month) || 0)).toFixed(2);
 const costoVentas = +(ingresosConCosto - ganancia).toFixed(2);
 const utilidad = ingresosConCosto > 0 ? +((ganancia / ingresosConCosto) * 100).toFixed(2) : 0;
 const markup = costoVentas > 0 ? +((ganancia / costoVentas) * 100).toFixed(2) : 0;
 return { month, ingresos, ingresosConCosto, ganancia, gastos, gananciaReal, utilidad, markup };
 });

 const totalIngresos = +rows.reduce((s, x) => s + x.ingresos, 0).toFixed(2);
 const totalGanancia = +rows.reduce((s, x) => s + x.ganancia, 0).toFixed(2);
 const totalGastos = +rows.reduce((s, x) => s + x.gastos, 0).toFixed(2);
 const totalGananciaReal = +rows.reduce((s, x) => s + x.gananciaReal, 0).toFixed(2);
 const mesesConMovimiento = rows.filter((x) => x.ingresos !== 0 || x.gastos !== 0).length;
 const mesesConGanancia = rows.filter((x) => x.ingresos !== 0 || x.ganancia !== 0).length;
 const mesesConGasto = rows.filter((x) => x.gastos !== 0).length;
 const mesesConIngreso = rows.filter((x) => x.ingresos !== 0).length;
 const promedioIngresoMensual = mesesConIngreso ? +(totalIngresos / mesesConIngreso).toFixed(2) : null;
 const promedioGananciaMensualNormal = mesesConGanancia ? +(totalGanancia / mesesConGanancia).toFixed(2) : null;
 const promedioGananciaMensual = mesesConMovimiento ? +(totalGananciaReal / mesesConMovimiento).toFixed(2) : null;
 const promedioGastoMensual = mesesConGasto ? +(totalGastos / mesesConGasto).toFixed(2) : null;
 const totalIngresosConCosto = rows.reduce((s, x) => s + x.ingresosConCosto, 0);
 const promedioUtilidad = totalIngresosConCosto > 0 ? +((totalGanancia / totalIngresosConCosto) * 100).toFixed(2) : null;
 const costoVendidoTotal = totalIngresosConCosto - totalGanancia;
 const promedioMarkup = costoVendidoTotal > 0 ? +((totalGanancia / costoVendidoTotal) * 100).toFixed(2) : null;
 const selectedMonthKey = dateMode === 'month' ? (appliedDates.from || '') : '';
 const mesSeleccionado = selectedMonthKey ? rows.find((x) => x.month === selectedMonthKey)
 // Un mes ya empezado sin ventas ni compras vale 0; solo los meses futuros quedan sin dato.
 || (data && selectedMonthKey <= `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}` ? { month: selectedMonthKey, ingresos: 0, ingresosConCosto: 0, ganancia: 0, gastos: 0, gananciaReal: 0, utilidad: 0, markup: 0 } : null) : null;

 return {
 rows,
 totalIngresos,
 totalGanancia,
 totalGastos,
 totalGananciaReal,
 promedioIngresoMensual,
 mesesConGanancia,
 mesesConIngreso,
 mesesConMovimiento,
 promedioGananciaMensualNormal,
 mesesConGasto,
 promedioGananciaMensual,
 promedioGastoMensual,
 promedioUtilidad,
 promedioMarkup,
 mesSeleccionado,
 };
 }, [
 dateMode,
 appliedDates.from,
 appliedDates.to,
 yearlyData?.sales?.perMonth,
 yearlyData?.comprasPeriodo,
 data,
 yearKey,
 ]);







  const isGeneral = !appliedDates.from && !appliedDates.to;
 const ventasMargenYear = useMemo(() => {
 if (dateMode === 'year') return String(yearKey);
 return '';
 }, [dateMode, yearKey]);

 const ventasMargenHistoryRows = useMemo(() => {
 const historyRows = salesHistoryData?.sales?.perMonth;
 if (Array.isArray(historyRows)) return historyRows;
 return Array.isArray(data?.sales?.perMonth) ? data.sales.perMonth : [];
 }, [data?.sales?.perMonth, salesHistoryData?.sales?.perMonth]);

 const ventasMargenHistoryPurchases = useMemo(() => {
 const historyRows = salesHistoryData?.comprasPeriodo;
 if (Array.isArray(historyRows)) return historyRows;
 return Array.isArray(data?.comprasPeriodo) ? data.comprasPeriodo : [];
 }, [data?.comprasPeriodo, salesHistoryData?.comprasPeriodo]);

 const ventasMargenRows = useMemo(() => {
 const rows = ventasMargenHistoryRows;
 const byMonth = new Map(rows.map((m) => [String(m?.month || '').slice(0, 7), m]));
 const gastosByMonth = new Map();
 const comprasByMonth = new Map();
 ventasMargenHistoryPurchases.forEach((purchase) => {
 const month = String(purchase?.fechaCompra || '').slice(0, 7);
 if (!/^\d{4}-\d{2}$/.test(month)) return;
 gastosByMonth.set(month, (gastosByMonth.get(month) || 0) + (Number(purchase?.costoTotal || 0) || 0));
 comprasByMonth.set(month, (comprasByMonth.get(month) || 0) + 1);
 });
 const today = new Date();
 const months = [];
 let start = '';
 let end = '';
 if (dateMode === 'year') {
 const selectedYear = Number(ventasMargenYear);
 const currentYear = today.getFullYear();
 const lastMonth = selectedYear < currentYear ? 12 : selectedYear === currentYear ? today.getMonth() + 1 : 0;
 if (lastMonth > 0) {
 start = `${selectedYear}-01`;
 end = `${selectedYear}-${String(lastMonth).padStart(2, '0')}`;
 }
 } else {
 const validMonths = [...byMonth.keys(), ...comprasByMonth.keys()].filter((month) => /^\d{4}-\d{2}$/.test(month)).sort();
 start = validMonths[0] || '';
 end = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
 }
 if (!start || !end) return months;
 let [cursorYear, cursorMonth] = start.split('-').map(Number);
 while (`${cursorYear}-${String(cursorMonth).padStart(2, '0')}` <= end) {
 const key = `${cursorYear}-${String(cursorMonth).padStart(2, '0')}`;
 const source = byMonth.get(key) || {};
 months.push({
 month: key,
 compras: comprasByMonth.get(key) || 0,
 ventas: Number(source?.ventas ?? source?.cantidad ?? source?.count ?? 0) || 0,
 gastos: Number(gastosByMonth.get(key) || 0) || 0,
 ingresos: Number(source?.ingresos || 0) || 0,
 ingresosConCosto: Number(source?.ingresosConCosto ?? source?.ingresos ?? 0) || 0,
 ganancia: Number(source?.ganancia || 0) || 0,
 });
 cursorMonth += 1;
 if (cursorMonth > 12) {
 cursorMonth = 1;
 cursorYear += 1;
 }
 }
 return months;
 }, [dateMode, ventasMargenHistoryPurchases, ventasMargenHistoryRows, ventasMargenYear]);

 const ventasMargenPromedios = useMemo(() => {
 const today = new Date();
 const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
 const rows = ventasMargenRows.filter((row) => String(row?.month || '') !== currentMonth);
 const comprasTotal = rows.reduce((s, m) => s + (Number(m?.compras || 0) || 0), 0);
 const ventasTotal = rows.reduce((s, m) => s + (Number(m?.ventas || 0) || 0), 0);
 const gastoTotal = rows.reduce((s, m) => s + (Number(m?.gastos || 0) || 0), 0);
 const ingresoTotal = rows.reduce((s, m) => s + (Number(m?.ingresos || 0) || 0), 0);
 const gananciaTotal = rows.reduce((s, m) => s + (Number(m?.ganancia || 0) || 0), 0);
 // Márgenes ponderados (Σganancia / Σingresos con costo), no promedio de porcentajes mensuales.
 const ingresoConCostoTotal = rows.reduce((s, m) => s + (Number(m?.ingresosConCosto ?? m?.ingresos ?? 0) || 0), 0);
 const costoTotalVendido = ingresoConCostoTotal - gananciaTotal;
 return {
 compras: rows.length ? +(comprasTotal / rows.length).toFixed(2) : 0,
 ventas: rows.length ? +(ventasTotal / rows.length).toFixed(2) : 0,
 gasto: rows.length ? +(gastoTotal / rows.length).toFixed(2) : 0,
 ingreso: rows.length ? +(ingresoTotal / rows.length).toFixed(2) : 0,
 ganancia: rows.length ? +(gananciaTotal / rows.length).toFixed(2) : 0,
 utilidad: ingresoConCostoTotal > 0 ? +((gananciaTotal / ingresoConCostoTotal) * 100).toFixed(2) : 0,
 markup: costoTotalVendido > 0 ? +((gananciaTotal / costoTotalVendido) * 100).toFixed(2) : 0,
 meses: rows.length,
 };
 }, [ventasMargenRows]);

 const ventasMargenYearRows = useMemo(() => {
 const byYear = new Map();
 ventasMargenHistoryRows.forEach((row) => {
 const year = String(row?.month || '').slice(0, 4);
 if (!/^\d{4}$/.test(year)) return;
 const current = byYear.get(year) || { year, compras: 0, ventas: 0, gastos: 0, ingresos: 0, ingresosConCosto: 0, ganancia: 0 };
 current.ventas += Number(row?.ventas ?? row?.cantidad ?? row?.count ?? 0) || 0;
 current.ingresos += Number(row?.ingresos || 0) || 0;
 current.ingresosConCosto = (current.ingresosConCosto || 0) + (Number(row?.ingresosConCosto ?? row?.ingresos ?? 0) || 0);
 current.ganancia += Number(row?.ganancia || 0) || 0;
 byYear.set(year, current);
 });
 ventasMargenHistoryPurchases.forEach((purchase) => {
 const year = String(purchase?.fechaCompra || '').slice(0, 4);
 if (!/^\d{4}$/.test(year)) return;
 const current = byYear.get(year) || { year, compras: 0, ventas: 0, gastos: 0, ingresos: 0, ganancia: 0 };
 current.compras += 1;
 current.gastos += Number(purchase?.costoTotal || 0) || 0;
 byYear.set(year, current);
 });
 return Array.from(byYear.values())
 .map((row) => ({
 ...row,
 compras: Number(row.compras || 0),
 ventas: Number(row.ventas || 0),
 gastos: +Number(row.gastos || 0).toFixed(2),
 ingresos: +Number(row.ingresos || 0).toFixed(2),
 ganancia: +Number(row.ganancia || 0).toFixed(2),
 }))
 .sort((a, b) => String(a.year).localeCompare(String(b.year)));
 }, [ventasMargenHistoryPurchases, ventasMargenHistoryRows]);

 const ventasMargenYearPromedios = useMemo(() => {
 const rows = ventasMargenYearRows;
 const totalCompras = rows.reduce((sum, row) => sum + Number(row.compras || 0), 0);
 const totalVentas = rows.reduce((sum, row) => sum + Number(row.ventas || 0), 0);
 const totalGastos = rows.reduce((sum, row) => sum + Number(row.gastos || 0), 0);
 const totalIngresos = rows.reduce((sum, row) => sum + Number(row.ingresos || 0), 0);
 const totalGanancia = rows.reduce((sum, row) => sum + Number(row.ganancia || 0), 0);
 const totalIngresosConCosto = rows.reduce((sum, row) => sum + Number(row.ingresosConCosto ?? row.ingresos ?? 0), 0);
 const totalCostoVendido = totalIngresosConCosto - totalGanancia;
 return {
 compras: rows.length ? +(totalCompras / rows.length).toFixed(2) : 0,
 ventas: rows.length ? +(totalVentas / rows.length).toFixed(2) : 0,
 gasto: rows.length ? +(totalGastos / rows.length).toFixed(2) : 0,
 ingreso: rows.length ? +(totalIngresos / rows.length).toFixed(2) : 0,
 ganancia: rows.length ? +(totalGanancia / rows.length).toFixed(2) : 0,
 utilidad: totalIngresosConCosto > 0 ? +((totalGanancia / totalIngresosConCosto) * 100).toFixed(2) : 0,
 markup: totalCostoVendido > 0 ? +((totalGanancia / totalCostoVendido) * 100).toFixed(2) : 0,
 years: rows.length,
 };
 }, [ventasMargenYearRows]);
 const ahora = new Date();
 const mesDe = (dia) => `${dia.getFullYear()}-${String(dia.getMonth() + 1).padStart(2, '0')}`;
 const periodosRapidos = [
 { texto: 'Todo', modo: 'month', valor: '' },
 { texto: 'Este mes', modo: 'month', valor: mesDe(ahora) },
 { texto: 'Mes pasado', modo: 'month', valor: mesDe(new Date(ahora.getFullYear(), ahora.getMonth() - 1, 1)) },
 { texto: 'Este año', modo: 'year', valor: String(ahora.getFullYear()) },
 ];
 const tabActual = TABS_ANALISIS.find(({ id }) => id === tab) || TABS_ANALISIS[0];
 const periodoTexto = appliedDates.from ? (dateMode === 'year' ? `año ${appliedDates.from}` : periodoLegible(appliedDates.from)) : 'todo el historial';
 const sunatSellTc = Number(sunatFx?.sell ?? TC_FIJO) || TC_FIJO;
 const sunatGastoPeriodo = Number((data?.summary?.sunat?.gastoPeriodo ?? data?.summary?.sunat?.gastoProductos ?? 0)) || 0;
 const sunatEnviosRecogidos = Number((data?.summary?.sunat?.enviosRecogidos ?? data?.summary?.sunat?.gastoEnvio ?? 0)) || 0;
 const sunatDecUsd = Number((data?.summary?.sunat?.valorDecPeriodoTotal ?? data?.summary?.sunat?.valorDecTotal ?? 0)) || 0;
 const sunatDecPen = +(sunatDecUsd * sunatSellTc).toFixed(2);
 const sunatTotalGastado = +(sunatDecPen + sunatEnviosRecogidos).toFixed(2);
 const sunatTotalVendidoPeriodo = +Number(
  data?.summary?.sunat?.totalVendidoPeriodo ??
  (dateMode === 'month' && appliedDates.from
   ? gananciasResumen?.mesSeleccionado?.ingresos
   : gananciasResumen?.totalIngresos) ??
  0
 ).toFixed(2);
 const sunatGanancia = +(sunatTotalVendidoPeriodo - sunatTotalGastado).toFixed(2);
 const sunatRespaldo = sunatGastoPeriodo > 0 ? (sunatDecPen / sunatGastoPeriodo) * 100 : null;


 return (
 <> 



 <div className="min-h-screen px-4 py-6 sm:px-6 lg:px-8 bg-gray-50">



 <div className="max-w-7xl mx-auto">



 <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
 <h1 className="text-2xl font-semibold text-slate-950 sm:text-3xl">Análisis del negocio</h1>
 <div className="flex flex-wrap items-center gap-2">
 <div role="group" aria-label="Cuánto detalle ver" className="flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
 {[[false, 'Sencillo'], [true, 'Completo']].map(([valor, texto]) => <button key={texto} type="button" aria-pressed={detalle === valor} onClick={() => cambiarDetalle(valor)} className={`rounded-md px-3 py-1.5 ${detalle === valor ? 'bg-slate-900 font-semibold text-white' : 'text-slate-700 hover:bg-slate-50'}`}>{texto}</button>)}
 </div>
 <button
 onClick={() => (typeof setVista === 'function' ? setVista(analisisBack) : window.history.back())}
 className="shrink-0 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm hover:bg-slate-50"
 >
 &larr; Volver
 </button>
 </div>
 </div>
 <nav aria-label="Secciones de análisis" className="-mx-4 mb-4 flex gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] border-b border-slate-200 px-4 sm:mx-0 sm:px-0">
 {TABS_ANALISIS.map(({ id, nombre }) => (
 <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)} className={`shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium ${tab === id ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'}`}>{nombre}</button>
 ))}
 </nav>
 <div className="mb-5 space-y-3">
 <p className="max-w-3xl text-base text-slate-700">{tabActual.guia}</p>
 {detalle && <Glosario key={tab} claves={tabActual.terminos} />}
 </div>
 {tab === 'finanzas' && <FinanzasPanel detalle={detalle} />}
 <div className={`${tab === 'finanzas' ? 'hidden ' : ''}mb-5 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between`}>
 <div>
 <div className="font-semibold text-slate-950">Estás viendo: {periodoTexto}</div>
 <div className="text-sm text-slate-500">{sellerFilter ? `Solo ${sellerFilter}` : 'Ambos vendedores'}{lastUpdated ? ` · actualizado ${new Date(lastUpdated).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })}` : ''}{isStale ? ' (actualizando…)' : ''}</div>
 </div>
 <div className="flex flex-wrap items-center gap-2">
 <select
 aria-label="Vendedor"
 className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"
 value={sellerFilter}
 onChange={(e) => setSellerFilter(e.target.value)}
 >
 <option value="">Ambos vendedores</option>
 <option value="Gonzalo">Gonzalo</option>
 <option value="Renato">Renato</option>
 </select>

 <div role="group" aria-label="Período" className="flex flex-wrap gap-1">
 {periodosRapidos.map(({ texto, modo, valor }) => {
 const activo = dateMode === modo && appliedDates.from === valor;
 return <button key={texto} type="button" aria-pressed={activo} onClick={() => { setDateMode(modo); setAppliedDates({ from: valor, to: valor }); }} className={`rounded-lg border px-3 py-2 text-sm ${activo ? 'border-slate-900 bg-slate-900 font-semibold text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{texto}</button>;
 })}
 </div>
 {dateMode === 'month' ? (
 <input
 type="month"
 aria-label="Mes a analizar"
 className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"
 value={appliedDates.from}
 onChange={(e) => {
 const v = e.target.value;
 setAppliedDates({ from: v, to: v });
 }}
 placeholder="Mes"
 />
 ) : (
 <input
 type="number"
 aria-label="Año a analizar"
 className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"
 value={yearDraft}
 onChange={(e) => {
 const v = e.target.value;
 setYearDraft(v);
 // Solo recarga con un año completo: evita pedir "2", "20", "202" al escribir.
 if (/^\d{4}$/.test(v) && Number(v) >= 2000 && Number(v) <= 2100) setAppliedDates({ from: v, to: v });
 }}
 placeholder={`A${'\u00f1'}o`}
 min="2000"
 max="2100"
 step="1"
 />
 )}




 </div>



 </div>







 {error ? (



 <div className="text-red-600">{error}</div>



 ) : !data && loading ? (



 <div className="text-gray-500">Cargando...</div>



 ) : (



 <>



 {/* Resumen superior */}



 <div className={`${tab !== 'economico' || !detalle ? 'hidden ' : ''}grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6`}>



 <Card
 title={isGeneral ? 'Tus equipos (unidades)' : 'Equipos comprados en el período'}
 value={
 <div className="w-full">
 <div className="grid grid-cols-3 divide-x divide-gray-200">
 <div className="flex flex-col justify-end pr-3">
<span className="text-xs font-normal leading-4 text-gray-500" title={isGeneral ? 'Equipos sin vender hoy' : 'De las compradas en el periodo, las que hoy siguen sin venderse'}>{isGeneral ? 'Sin vender' : 'Sin vender hoy'}</span>
 <span className="leading-7">
 {data.summary?.inventoryUnsoldUnits ?? data.summary?.inventoryActiveUnits ?? '-'}
 </span>
 </div>
 <div className="flex flex-col justify-end px-3">
<span className="text-xs font-normal leading-4 text-gray-500" title="Sin vender y ya recogidos (listos para vender)">Listos para vender</span>
 <span className="leading-7">{data.summary?.inventoryAvailableUnits ?? '-'}</span>
 </div>
 <div className="flex flex-col justify-end pl-3">
<span className="text-xs font-normal leading-4 text-gray-500" title={isGeneral ? 'Todas las unidades compradas en el historial' : 'Unidades compradas en el periodo'}>Compradas</span>
 <span className="leading-7">{inventarioTotalPeriodo ?? '-'}</span>
 </div>
 </div>
 {inventarioPromedioMensual != null ? (
 <div className="mt-2 text-sm font-normal text-gray-500">
 Compras en promedio al mes: {inventarioPromedioMensual.toLocaleString('es-PE', { maximumFractionDigits: 1 })}
 </div>
 ) : null}
 </div>
 }
 />



 {/* Capital inmovilizado, Capital total y Rotación están en el panel financiero (calculados al cierre del periodo). */}



 <Card
 title={dateMode === 'year' ? `Margen del a${'\u00f1'}o ${yearKey}` : isGeneral ? 'Margen hist\u00f3rico' : 'Margen del mes'}
 value={margenPeriodo ? (<span className="flex items-center gap-2"><span title="Margen sobre venta = ganancia / precio de venta"><Percent v={margenPeriodo.margen} /></span><span className="text-gray-400">/</span><span title="Markup sobre costo = ganancia / costo"><Percent v={margenPeriodo.markup} /></span></span>) : '-'}
 sub={margenPeriodo ? (<><span className="block">Margen (sobre la venta) / Markup (sobre el costo)</span><span className="block">Ganancia bruta: <Currency v={margenPeriodo.ganancia} /> ({margenPeriodo.meses} {margenPeriodo.meses === 1 ? 'mes' : 'meses'} con ventas)</span>{margenPeriodo.sinCosto > 0 ? <span className="block text-amber-700">{margenPeriodo.sinCosto} {margenPeriodo.sinCosto === 1 ? 'venta' : 'ventas'} sin costo: fuera del margen</span> : null}</>) : 'Sin ventas en este período'}
 />



 </div>

 {tab === 'sunat' && (
 <div className="mb-6 space-y-5">
 <RegimenesSunat from={profitRange.from} to={profitRange.to} vendedor={sellerFilter || undefined} periodo={periodoTexto} />
 <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
 <h2 className="text-lg font-semibold text-slate-950">La cuenta, paso a paso</h2>
 <p className="mt-1 text-sm text-slate-500">Así se obtiene cada número. Período: {periodoTexto}.</p>
 <ol className="mt-4 max-w-3xl divide-y divide-slate-200">
 {[
  { n: 1, titulo: 'Valor declarado (DEC)', texto: <>Suma del DEC de los productos comprados: {fmtUSD(sunatDecUsd)} × tipo de cambio {sunatSellTc.toFixed(3)} (SUNAT venta, {sunatFx?.date ? fmtDate(sunatFx.date) : 'sin fecha'}).</>, valor: sunatDecPen },
  { n: 2, signo: '+', titulo: 'Envíos recogidos', texto: 'Envío de los productos que ya recogiste. Los que siguen en camino todavía no cuentan.', valor: sunatEnviosRecogidos },
  { n: 3, signo: '=', titulo: 'Gasto para SUNAT', texto: 'Valor declarado más envíos.', valor: sunatTotalGastado, total: true },
  { n: 4, titulo: 'Lo que vendiste', texto: 'Total de ventas del mismo período.', valor: sunatTotalVendidoPeriodo },
  { n: 5, signo: '=', titulo: 'Ventas menos gasto para SUNAT', texto: 'Paso 4 menos paso 3. No es tu ganancia: lo comprado y lo vendido en el período son productos distintos.', valor: sunatGanancia, total: true },
 ].map(({ n, signo, titulo, texto, valor, total }) => (
 <li key={n} className={`flex items-start gap-3 px-2 py-3 ${total ? 'bg-slate-50' : ''}`}>
 <span aria-hidden="true" className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">{n}</span>
 <div className="min-w-0 flex-1 sm:flex sm:items-start sm:justify-between sm:gap-6">
 <div><div className="font-medium text-slate-950">{titulo}</div><div className="mt-0.5 text-sm text-slate-500">{texto}</div></div>
 <strong className={`mt-1 block whitespace-nowrap tabular-nums text-slate-950 sm:mt-0 ${total ? 'text-xl' : 'text-lg'}`}>{signo ? `${signo} ` : ''}<Currency v={valor} /></strong>
 </div>
 </li>
 ))}
 </ol>
 {sunatFx?.fallback ? <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">No se pudo consultar el tipo de cambio de SUNAT; se usó {TC_FIJO}. {sunatFx?.reason ? `Motivo: ${sunatFx.reason}` : ''}</p> : null}
 {sunatFxError ? <p className="mt-3 text-sm text-red-700">{sunatFxError}</p> : null}
 </section>
 <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
 <h2 className="text-lg font-semibold text-slate-950">Lo que pagaste y lo que está declarado</h2>
 <p className="mt-1 max-w-3xl text-sm text-slate-500">Solo el precio de los productos comprados en el período, sin envíos.</p>
 <div className="mt-4 max-w-3xl space-y-4">
 <BarraParte etiqueta="Gasto real en productos" valor={<Currency v={sunatGastoPeriodo} />} parte={sunatGastoPeriodo / (Math.max(sunatGastoPeriodo, sunatDecPen) || 1) * 100} color={COLORES.costo} />
 <BarraParte etiqueta="Valor declarado (DEC)" valor={<Currency v={sunatDecPen} />} parte={sunatDecPen / (Math.max(sunatGastoPeriodo, sunatDecPen) || 1) * 100} color={COLORES.compras} />
 </div>
 {sunatRespaldo != null && <p className="mt-4 max-w-3xl text-sm text-slate-700">El valor declarado equivale al <strong>{sunatRespaldo.toFixed(0)}%</strong> de lo que pagaste por los productos. Es una referencia: revísala con tu contador.</p>}
 </section>
 </div>
 )}
 {(tab === 'resumen' || tab === 'economico' || tab === 'ganancias') && <FinancialDashboard view={tab} detalle={detalle} conMeses={isGeneral || dateMode === 'year'} from={profitRange.from} to={profitRange.to} filters={profitFilters} />}

 {detalle && tab === 'economico' && (
 <div className="flex flex-col">

 {/* Inventario por tipo (general) */}



 {isGeneral && (



 <div id="eco-tipos" className={`${tab !== 'economico' || !detalle ? 'hidden ' : ''}order-2 bg-white rounded-xl border shadow-sm p-5 mb-6`}>



 <div className="flex items-center justify-between mb-3">



 <h2 className="text-lg font-semibold">Inventario por tipo</h2>



 <div className="text-xs text-gray-500">Lo que tienes sin vender y cuánto te costó</div>



 </div>



 <div className="space-y-6">



 <div>



 <div className="mb-3 flex flex-wrap items-center gap-4 text-sm text-slate-600">
 <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: COLORES.ventas }} />Ya en tus manos, listo para vender</span>
 <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: '#b7cfec' }} />Comprado, aún en camino</span>
 </div>

{generalInvRows.map((x) => (



 <Bar key={x.tipo} label={productAnalysisTypeLabel(x.tipo)} value={x.unidades} subValue={x.activos} totalBase={generalInvTotalUnits} />



 ))}



 </div>



 <div>
 <div className="overflow-x-auto">
 <table className="min-w-[420px] w-full text-sm">



 <thead>



 <tr className="text-left text-gray-500">



 <th className="py-1">Tipo</th>



 <th className="py-1">Unidades</th>
<th className="py-1">% del stock</th>
<th className="py-1">% listo</th>



 <th className="py-1">Capital</th>



 </tr>



 </thead>



 <tbody>



 {generalInvRows.map((x) => (



 <tr key={x.tipo} className="border-t">



 <td className="py-1">{productAnalysisTypeLabel(x.tipo)}</td>



 <td className="py-1">{x.unidades}</td>
<td className="py-1">{generalInvTotalUnits > 0 ? `${Math.round((x.unidades / generalInvTotalUnits) * 100)}%` : '0%'}</td>
<td className="py-1">{x.unidades > 0 ? `${Math.round((x.activos / x.unidades) * 100)}%` : '0%'}</td>



 <td className="py-1"><Currency v={x.capital} /></td>



 </tr>



 ))}



 </tbody>



 </table>



 </div>



 <div className="mt-6">



 <div className="flex items-center justify-between mb-2">



 <h3 className="text-sm font-semibold text-gray-800">Resumen económico por tipo</h3>



 <div className="text-[11px] text-gray-500">Lo comprado, lo vendido y cuánto demora</div>



 </div>



 <div className="overflow-x-auto">



 <table className="w-full min-w-[820px] text-sm [&_td]:pr-3 [&_th]:pr-3">



 <thead>



 <tr className="text-left text-gray-500">



 <th className="py-1">Tipo</th>



 <th className="py-1">Comprado</th>



 <th className="py-1">Vendido</th>



 <th className="py-1">Ganancia</th>



 <th className="py-1 whitespace-nowrap">Compradas / vendidas</th>



 <th className="py-1">% de lo comprado</th>



 <th className="py-1">Markup por equipo</th>



 <th className="py-1">Días en venderse</th>



 </tr>



 </thead>



 <tbody>



 {generalTypeEconomicsRows.map((x) => (



 <tr key={`eco-tipo-${x.tipo}`} className="border-t">



 <td className="py-1">{productAnalysisTypeLabel(x.tipo)}</td>



 <td className="py-1"><Currency v={x.compradoTotal} /></td>



 <td className="py-1"><Currency v={x.vendidoTotal} /></td>



 <td className="py-1"><Currency v={x.gananciaTotal} /></td>



 <td className="py-1 whitespace-nowrap">{x.unidadesCompradas}/{x.unidadesVendidas}</td>



 <td className="py-1"><Percent v={x.porcentajeSobreTotalProductos} /></td>



 <td className="py-1"><Percent v={x.margenPromedio} /></td>



 <td className="py-1">{x.rotacionMedia != null ? `${x.rotacionMedia} días` : '-'}</td>



 </tr>



 ))}



 {generalTypeEconomicsRows.length === 0 && (



 <tr>



 <td className="py-2 text-sm text-gray-500" colSpan={8}>No hay datos económicos por tipo para los filtros actuales.</td>



 </tr>



 )}



 </tbody>



 </table>



 </div>



 </div>



 </div>



 </div>



 </div>



 )}







 {/* Pendientes por vender (solo recogidos) vista General */}



 {isGeneral && (



 <div className={`${tab !== 'economico' || !detalle ? 'hidden ' : ''}order-4 bg-white rounded-xl border shadow-sm p-5 mb-6`}>



 <div className="flex items-center justify-between mb-3">



 <h2 className="text-lg font-semibold">Listos para vender</h2>



 <div className="text-xs text-gray-500">Equipos que ya tienes en tus manos y aún no vendes</div>



 </div>



 {(() => {



 const rows = (data?.noVendidosDelPeriodo || []).filter((p) => !!p.fechaRecogido);



 return (



 <div className="max-h-[28rem] overflow-auto">



 {rows.length === 0 ? (



 <div className="text-sm text-gray-500">No hay productos recogidos pendientes de venta.</div>



 ) : (



 <table className="min-w-[520px] w-full text-sm">



 <thead>



 <tr className="text-left text-gray-500">



 <th className="py-1">#</th>



 <th className="py-1">Producto</th>



 <th className="py-1">Fecha compra</th>



 <th className="py-1">Días desde que lo recogiste</th>



 </tr>



 </thead>



 <tbody>



 {rows.map((p, i) => (



 <tr key={`pg-${p.productoId}-${i}`} className="border-t">



 <td className="py-1">{p.productoId}</td>



 <td className="py-1">{p.display || p.tipo}</td>



 <td className="py-1">{fmtDate(p.fechaCompra)}</td>



 <td className="py-1">{p.diasDesdeRecogido ?? '-'}</td>



 </tr>



 ))}



 </tbody>



 </table>



 )}



 </div>



 );



 })()}



 </div>



 )}







 {/* Compras del mes (modo Mes) */}
 {!isGeneral && (
 <div id="eco-tipos" className={`${tab !== 'economico' || !detalle ? 'hidden ' : ''}order-2 grid grid-cols-1 gap-5 mb-6`}>
 <div className="bg-white rounded-xl border shadow-sm p-5">
 <div className="flex items-center justify-between mb-3">
 <h2 className="text-lg font-semibold">Compras del mes</h2>
 <div className="text-xs text-gray-500">
 {comprasPeriodoVistaLabel}
 </div>
 </div>
 <div className="text-xs text-gray-500 mb-2">
 Unidades: {comprasPeriodoVistaResumen.unidades} (sin vender hoy: {comprasPeriodoVistaResumen.activos}) · Capital: <Currency v={comprasPeriodoVistaResumen.capital} /> {comprasPeriodoVistaResumen.capitalUsd > 0 ? <span className="text-gray-400">· {fmtUSD(comprasPeriodoVistaResumen.capitalUsd)}</span> : null}
 </div>
 <div className="max-h-80 overflow-auto">
 <table className="min-w-[560px] w-full text-sm">
 <thead>
 <tr className="text-left text-gray-500">
 <th className="py-1">#</th>
 <th className="py-1">Producto</th>
 <th className="py-1">Fecha compra</th>
 <th className="py-1">Costo</th>
 </tr>
 </thead>
 <tbody>
 {comprasPeriodoVista.map((p, i) => (
 <tr key={`${p.productoId}-${i}`} className="border-t">
 <td className="py-1">{p.productoId}</td>
 <td className="py-1">{p.display || p.tipo}</td>
 <td className="py-1">{fmtDate(p.fechaCompra)}</td>
 <td className="py-1">
 <div><Currency v={getCompraPenBase(p)} /></div>
 {getCompraUsdBase(p) > 0 ? (
 <div className="text-xs text-gray-500">{fmtUSD(getCompraUsdBase(p))}</div>
 ) : null}
 </td>
 </tr>
 ))}
 {comprasPeriodoVista.length === 0 && (
 <tr>
 <td className="py-2 text-sm text-gray-500" colSpan={4}>No hay compras para el mes seleccionado.</td>
 </tr>
 )}
 </tbody>
 </table>
 </div>
 <div className="mt-6">
 <div className="flex items-center justify-between mb-2">
 <h3 className="text-sm font-semibold text-gray-800">Resumen económico por tipo</h3>
 <div className="text-[11px] text-gray-500">Lo comprado, lo vendido y cuánto demora</div>
 </div>
 <div className="overflow-x-auto">
 <table className="w-full min-w-[820px] text-sm [&_td]:pr-3 [&_th]:pr-3">
 <thead>
 <tr className="text-left text-gray-500">
 <th className="py-1">Tipo</th>
 <th className="py-1">Comprado</th>
 <th className="py-1">Vendido</th>
 <th className="py-1">Ganancia</th>
 <th className="py-1 whitespace-nowrap">Compradas / vendidas</th>
 <th className="py-1">% de lo comprado</th>
 <th className="py-1">Markup por equipo</th>
 <th className="py-1">Días en venderse</th>
 </tr>
 </thead>
 <tbody>
 {generalTypeEconomicsRows.map((x) => (
 <tr key={`eco-vista-tipo-${x.tipo}`} className="border-t">
 <td className="py-1">{productAnalysisTypeLabel(x.tipo)}</td>
 <td className="py-1"><Currency v={x.compradoTotal} /></td>
 <td className="py-1"><Currency v={x.vendidoTotal} /></td>
 <td className="py-1"><Currency v={x.gananciaTotal} /></td>
 <td className="py-1 whitespace-nowrap">{x.unidadesCompradas}/{x.unidadesVendidas}</td>
 <td className="py-1"><Percent v={x.porcentajeSobreTotalProductos} /></td>
 <td className="py-1"><Percent v={x.margenPromedio} /></td>
 <td className="py-1">{x.rotacionMedia != null ? `${x.rotacionMedia} días` : '-'}</td>
 </tr>
 ))}
 {generalTypeEconomicsRows.length === 0 && (
 <tr>
 <td className="py-2 text-sm text-gray-500" colSpan={8}>No hay datos economicos por tipo para el periodo seleccionado.</td>
 </tr>
 )}
 </tbody>
 </table>
 </div>
 </div>
 </div>
 <div className="bg-white rounded-xl border shadow-sm p-5">
 <div className="flex items-center justify-between mb-3">
 <h2 className="text-lg font-semibold">Inventario por tipo</h2>
 <div className="text-xs text-gray-500">Unidades y capital del mismo mes</div>
 </div>
 <div className="mb-3">
 <div className="mb-3 flex flex-wrap items-center gap-4 text-sm text-slate-600">
 <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: COLORES.ventas }} />Sin vender hoy</span>
 <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: '#b7cfec' }} />Ya vendido</span>
 </div>
 {inventarioTipoComprasVista.map((x) => (
 <Bar key={`inv-vista-${x.tipo}`} label={productAnalysisTypeLabel(x.tipo)} value={x.unidades} subValue={x.activos || 0} totalBase={comprasPeriodoVistaResumen.unidades} textoTotal="compradas" textoActivo="sin vender" />
 ))}
 {!inventarioTipoComprasVista.length && (
 <div className="text-sm text-gray-500">Sin inventario para ese mes.</div>
 )}
 </div>
 <div className="overflow-x-auto">
 <table className="min-w-[760px] w-full text-sm">
 <thead>
 <tr className="text-left text-gray-500">
 <th className="py-1">Tipo</th>
 <th className="py-1">Unidades</th>
<th className="py-1">% de compras</th>
<th className="py-1">% sin vender</th>
 <th className="py-1">Capital</th>
 </tr>
 </thead>
 <tbody>
 {inventarioTipoComprasVista.map((x) => (
 <tr key={`inv-vista-t-${x.tipo}`} className="border-t">
 <td className="py-1">{productAnalysisTypeLabel(x.tipo)}</td>
 <td className="py-1">{x.unidades} ({x.activos || 0} sin vender)</td>
 <td className="py-1">{comprasPeriodoVistaResumen.unidades > 0 ? `${Math.round((x.unidades / comprasPeriodoVistaResumen.unidades) * 100)}%` : '0%'}</td>
 <td className="py-1">{x.unidades > 0 ? `${Math.round(((x.activos || 0) / x.unidades) * 100)}%` : '0%'}</td>
 <td className="py-1"><Currency v={x.capital} /></td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 </div>
 </div>
 )}
 {/* Productos del mes: Vendidos vs Pendientes (modo Mes) */}



 {!isGeneral && (



 <div className={`${tab !== 'economico' || !detalle ? 'hidden ' : ''}order-3 bg-white rounded-xl border shadow-sm p-5 mb-6`}>



 <div className="flex items-center justify-between mb-3">



 <h2 className="text-lg font-semibold">Productos del mes</h2>



 <div className="text-xs text-gray-500">Vendidos y por vender según el mes seleccionado</div>



 </div>



 {(() => {



 // Vendidos del mes con fechaVenta, precioVenta y % ganancia



 const vendidosItems = (data?.sales?.porTipoDetalle || [])



 .flatMap((r) => (r?.vendidos?.items || []));



 // Pendientes con fechaCompra y dias desde recogido



 const pendientesItems = (data?.noVendidosDelPeriodo || []);



 const vendidosTotal = vendidosItems.length;



 const pendientesTotal = pendientesItems.length;



 return (



 <div className="grid grid-cols-1 2xl:grid-cols-2 gap-6">



 <div>



 <div className="flex items-center justify-between mb-2">



 <h3 className="text-md font-semibold">Vendidos del mes</h3>



 <span className="text-xs text-gray-500">{vendidosTotal} items</span>



 </div>



 <div className="max-h-72 overflow-auto">



 {vendidosItems.length === 0 ? (



 <div className="text-sm text-gray-500">Sin ventas en el mes.</div>



 ) : (



 <table className="min-w-[560px] w-full text-sm">



 <thead>



 <tr className="text-left text-gray-500">



 <th className="py-1">#</th>



 <th className="py-1">Producto</th>



 <th className="py-1">Fecha venta</th>



 <th className="py-1">Precio venta</th>



<th className="py-1" title="Ganancia / costo">Markup %</th>



 </tr>



 </thead>



 <tbody>



 {vendidosItems.map((v, i) => (



 <tr key={`vm-${v.productoId}-${i}`} className="border-t">



 <td className="py-1">{v.productoId}</td>



 <td className="py-1">{v.display}</td>



 <td className="py-1">{fmtDate(v.fechaVenta)}</td>



 <td className="py-1"><Currency v={v.precioVenta} /></td>



 <td className="py-1"><Percent v={v.margen} /></td>



 </tr>



 ))}



 </tbody>



 </table>



 )}



 </div>



 </div>



 <div>



 <div className="flex items-center justify-between mb-2">



 <h3 className="text-md font-semibold">Pendientes por vender</h3>



 <span className="text-xs text-gray-500">{pendientesTotal} items</span>



 </div>



 <div className="max-h-72 overflow-auto">



 {pendientesItems.length === 0 ? (



 <div className="text-sm text-gray-500">Sin pendientes del mes.</div>



 ) : (



 <table className="min-w-[520px] w-full text-sm">



 <thead>



 <tr className="text-left text-gray-500">



 <th className="py-1">#</th>



 <th className="py-1">Producto</th>



 <th className="py-1">Fecha compra</th>



 <th className="py-1">Días desde que lo recogiste</th>



 </tr>



 </thead>



 <tbody>



 {pendientesItems.map((p, i) => (



 <tr key={`pm-${p.productoId}-${i}`} className="border-t">



 <td className="py-1">{p.productoId}</td>



 <td className="py-1">{p.display || p.tipo}</td>



 <td className="py-1">{fmtDate(p.fechaCompra)}</td>



 <td className="py-1">{p.diasDesdeRecogido ?? '-'}</td>



 </tr>



 ))}



 </tbody>



 </table>



 )}



 </div>



 </div>



 </div>



 );



 })()}



 </div>



 )}







 {/* AntigAedad de inventario (general) */}



 {isGeneral && (



 <div className={`${tab !== 'economico' || !detalle ? 'hidden ' : ''}order-6 bg-white rounded-xl border shadow-sm p-5 mb-6`}>



 <h2 className="text-lg font-semibold mb-3">Qué equipos llevan más tiempo sin venderse</h2>



 <div className="grid grid-cols-1 md:grid-cols-3 gap-4">



 <div>



 <div className="text-sm font-medium mb-1">15 a 29 días</div>



 <ul className="text-sm text-gray-700 space-y-1 max-h-56 overflow-auto">



 {(data.aging?.bucket15_29 || []).map((p) => (



 <li key={`a1-${p.productoId}`} className="flex justify-between border-b py-1">



 <span>#{p.productoId} {p.display || p.tipo}</span>



 <span className="text-gray-500">{p.diasEnStock} días</span>



 </li>



 ))}



 </ul>



 </div>



 <div>



 <div className="text-sm font-medium mb-1">30 a 59 días</div>



 <ul className="text-sm text-gray-700 space-y-1 max-h-56 overflow-auto">



 {(data.aging?.bucket30_59 || []).map((p) => (



 <li key={`a2-${p.productoId}`} className="flex justify-between border-b py-1">



 <span>#{p.productoId} {p.display || p.tipo}</span>



 <span className="text-gray-500">{p.diasEnStock} días</span>



 </li>



 ))}



 </ul>



 </div>



 <div>



 <div className="text-sm font-medium mb-1">Más de 60 días</div>



 <ul className="text-sm text-gray-700 space-y-1 max-h-56 overflow-auto">



 {(data.aging?.bucket60_plus || []).map((p) => (



 <li key={`a3-${p.productoId}`} className="flex justify-between border-b py-1">



 <span>#{p.productoId} {p.display || p.tipo}</span>



 <span className="text-gray-500">{p.diasEnStock} días</span>



 </li>



 ))}



 </ul>



 </div>



 </div>



 </div>



 )}







 {/* Ventas y margen (general) */}



 {(isGeneral || dateMode === 'year') ? (



 <div id="eco-meses" className={`${tab !== 'economico' || !detalle ? 'hidden ' : ''}order-1 bg-white rounded-xl border shadow-sm p-5 mb-6`}>



 <div className="mb-4 flex flex-col gap-3">
 <div>
 <h2 className="text-lg font-semibold">Ventas y margen por mes{ventasMargenYear ? ` - ${ventasMargenYear}` : ''}</h2>
 <div className="mt-0.5 text-sm text-slate-500">
 Promedio calculado sobre {ventasMargenPromedios.meses} {ventasMargenPromedios.meses === 1 ? 'mes culminado' : 'meses culminados'}{ventasMargenYear ? ' del año seleccionado' : ' de todo el historial'}. El mes en curso no se incluye en los promedios.
 </div>
 </div>
 <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600 sm:grid-cols-3 xl:grid-cols-6">
 <div>
 <div className="font-medium text-slate-500">Equipos comprados</div>
 <div className="mt-1 text-sm font-semibold text-slate-900">{ventasMargenPromedios.compras.toFixed(2)}</div>
 </div>
 <div>
 <div className="font-medium text-slate-500">Equipos vendidos</div>
 <div className="mt-1 text-sm font-semibold text-slate-900">{ventasMargenPromedios.ventas.toFixed(2)}</div>
 </div>
 <div>
 <div className="font-medium text-slate-500">Compras S/ promedio</div>
 <div className="mt-1 text-sm font-semibold text-slate-900"><Currency v={ventasMargenPromedios.gasto} /></div>
 </div>
 <div>
 <div className="font-medium text-slate-500">Ingreso promedio</div>
 <div className="mt-1 text-sm font-semibold text-slate-900"><Currency v={ventasMargenPromedios.ingreso} /></div>
 </div>
 <div>
 <div className="font-medium text-slate-500">Ganancia promedio</div>
 <div className="mt-1 text-sm font-semibold text-slate-900"><Currency v={ventasMargenPromedios.ganancia} /></div>
 </div>
 <div>
 <div className="font-medium text-slate-500">Margen promedio</div>
 <div className="mt-1 flex items-center gap-2 text-sm font-semibold text-slate-900">
 <Percent v={ventasMargenPromedios.utilidad} />
 <span className="text-slate-400">/</span>
 <Percent v={ventasMargenPromedios.markup} />
 </div>
 <div className="mt-0.5 text-[11px] text-slate-500">Margen / Markup</div>
 </div>
 </div>
 </div>
 <div className="overflow-x-auto">
 <table className="min-w-[520px] w-full text-sm">



 <thead>



 <tr className="text-left text-gray-500">



 <th className="py-1">Mes</th>
 <th className="py-1">Compras</th>



 <th className="py-1">Ventas</th>

 <th className="py-1">Gastado en compras</th>



 <th className="py-1">Vendido (S/)</th>

 <th className="py-1">Ventas / compras</th>



 <th className="py-1">Ganancia</th>



 <th className="py-1">Margen / Markup</th>



 </tr>



 </thead>



 <tbody>



 {ventasMargenRows.map((m) => (



 <tr key={m.month} className="border-t">



 <td className="py-1">
 {periodoLegible(m.month)}
 {m.month === `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}` && (
 <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">En curso</span>
 )}
 </td>



 <td className="py-1">{Number(m.compras || 0)}</td>
 <td className="py-1">{Number(m.ventas || 0)}</td>

 <td className="py-1"><Currency v={m.gastos} /></td>



 <td className="py-1"><Currency v={m.ingresos} /></td>

 <td className="py-1">{(() => {
 const ingresos = Number(m.ingresos || 0);
 const gastos = Number(m.gastos || 0);
 return <Percent v={gastos > 0 ? (ingresos / gastos) * 100 : 0} />;
 })()}</td>



 <td className="py-1"><Currency v={m.ganancia} /></td>



 <td className="py-1">{(() => { const ingresos = Number(m.ingresosConCosto ?? m.ingresos ?? 0); const ganancia = Number(m.ganancia || 0); const costo = ingresos - ganancia; const utilidad = ingresos > 0 ? (ganancia / ingresos) * 100 : 0; const markup = costo > 0 ? (ganancia / costo) * 100 : 0; return (<span className="flex items-center gap-2"><Percent v={utilidad} /><span className="text-gray-400">/</span><Percent v={markup} /></span>); })()}</td>



 </tr>



 ))}



 </tbody>



 </table>
 </div>

 <div className="mt-8 border-t border-slate-200 pt-6">
 <div className="mb-4 flex flex-col gap-3">
 <div>
 <h2 className="text-lg font-semibold">Ventas y margen por año</h2>
 <div className="mt-0.5 text-sm text-slate-500">
 Registro anual completo y promedio de {ventasMargenYearPromedios.years} {ventasMargenYearPromedios.years === 1 ? 'año registrado' : 'años registrados'}.
 </div>
 </div>
 <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600 sm:grid-cols-3 xl:grid-cols-6">
 <div>
 <div className="font-medium text-slate-500">Equipos comprados</div>
 <div className="mt-1 text-sm font-semibold text-slate-900">{ventasMargenYearPromedios.compras.toFixed(2)}</div>
 </div>
 <div>
 <div className="font-medium text-slate-500">Equipos vendidos</div>
 <div className="mt-1 text-sm font-semibold text-slate-900">{ventasMargenYearPromedios.ventas.toFixed(2)}</div>
 </div>
 <div>
 <div className="font-medium text-slate-500">Compras S/ promedio anual</div>
 <div className="mt-1 text-sm font-semibold text-slate-900"><Currency v={ventasMargenYearPromedios.gasto} /></div>
 </div>
 <div>
 <div className="font-medium text-slate-500">Ingreso promedio anual</div>
 <div className="mt-1 text-sm font-semibold text-slate-900"><Currency v={ventasMargenYearPromedios.ingreso} /></div>
 </div>
 <div>
 <div className="font-medium text-slate-500">Ganancia promedio anual</div>
 <div className="mt-1 text-sm font-semibold text-slate-900"><Currency v={ventasMargenYearPromedios.ganancia} /></div>
 </div>
 <div>
 <div className="font-medium text-slate-500">Margen promedio anual</div>
 <div className="mt-1 flex items-center gap-2 text-sm font-semibold text-slate-900">
 <Percent v={ventasMargenYearPromedios.utilidad} />
 <span className="text-slate-400">/</span>
 <Percent v={ventasMargenYearPromedios.markup} />
 </div>
 <div className="mt-0.5 text-[11px] text-slate-500">Margen / Markup</div>
 </div>
 </div>
 </div>

 {salesHistoryError ? (
 <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{salesHistoryError}</div>
 ) : (
 <div className="overflow-x-auto">
 <table className="min-w-[760px] w-full text-sm">
 <thead>
 <tr className="text-left text-gray-500">
 <th className="py-1">Año</th>
 <th className="py-1">Compras</th>
 <th className="py-1">Ventas</th>
 <th className="py-1">Gastado en compras</th>
 <th className="py-1">Vendido (S/)</th>
 <th className="py-1">Ventas / compras</th>
 <th className="py-1">Ganancia</th>
 <th className="py-1">Margen / Markup</th>
 </tr>
 </thead>
 <tbody>
 {ventasMargenYearRows.map((row) => {
 const ingresos = Number(row.ingresosConCosto ?? row.ingresos ?? 0);
 const ganancia = Number(row.ganancia || 0);
 const costo = ingresos - ganancia;
 const utilidad = ingresos > 0 ? (ganancia / ingresos) * 100 : 0;
 const markup = costo > 0 ? (ganancia / costo) * 100 : 0;
 return (
 <tr key={row.year} className="border-t">
 <td className="py-1">{row.year}</td>
 <td className="py-1">{Number(row.compras || 0)}</td>
 <td className="py-1">{Number(row.ventas || 0)}</td>
 <td className="py-1"><Currency v={row.gastos} /></td>
 <td className="py-1"><Currency v={row.ingresos} /></td>
 <td className="py-1">{(() => {
 const ingresos = Number(row.ingresos || 0);
 const gastos = Number(row.gastos || 0);
 return <Percent v={gastos > 0 ? (ingresos / gastos) * 100 : 0} />;
 })()}</td>
 <td className="py-1"><Currency v={row.ganancia} /></td>
 <td className="py-1"><span className="flex items-center gap-2"><Percent v={utilidad} /><span className="text-gray-400">/</span><Percent v={markup} /></span></td>
 </tr>
 );
 })}
 {ventasMargenYearRows.length === 0 && (
 <tr className="border-t"><td className="py-3 text-slate-500" colSpan={8}>No hay ventas anuales registradas.</td></tr>
 )}
 </tbody>
 </table>
 </div>
 )}
 </div>



 </div>



 ) : null}

 </div>
 )}

{detalle && tab === 'ganancias' && (
 <div className="bg-white rounded-xl border shadow-sm p-5 mb-6">
 <h2 className="text-lg font-semibold mb-3">Totales y promedio por mes</h2>
 {(() => {
 const valueWithAvg = (total, avg) => (
 <div className="flex items-end justify-between gap-4">
 <span><Currency v={total} /></span>
 <span className="text-right text-sm font-medium text-gray-500 leading-tight">
 Promedio al mes
 <span className="block text-lg text-gray-800"><Currency v={avg} /></span>
 </span>
 </div>
 );
 const monthKey = dateMode === 'month' ? (appliedDates.from || '') : '';
 const totalIngresos = Number(gananciasResumen?.totalIngresos || 0);
 const totalGanancia = Number(gananciasResumen?.totalGanancia || 0);
 const totalGastos = Number(gananciasResumen?.totalGastos || 0);
 const promedioIngresoMensual = gananciasResumen?.promedioIngresoMensual;
 const promedioGananciaMensualNormal = gananciasResumen?.promedioGananciaMensualNormal;
 const promedioGastoMensual = gananciasResumen?.promedioGastoMensual;
 const promedioUtilidad = gananciasResumen?.promedioUtilidad;
 const promedioMarkup = gananciasResumen?.promedioMarkup;
 const mesesConIngreso = Number(gananciasResumen?.mesesConIngreso || 0);
 const mesesConGanancia = Number(gananciasResumen?.mesesConGanancia || 0);
 const mesesConGasto = Number(gananciasResumen?.mesesConGasto || 0);
 const monthRow = monthKey ? gananciasResumen?.mesSeleccionado || null : null;
 const monthIngresos = monthRow ? Number(monthRow.ingresos || 0) : null;
 const monthGanancia = monthRow ? Number(monthRow.ganancia || 0) : null;
 const monthGastos = monthRow ? Number(monthRow.gastos || 0) : null;
 const monthUtilidad = monthRow ? Number(monthRow.utilidad || 0) : null;
 const monthMarkup = monthRow ? Number(monthRow.markup || 0) : null;
 if (dateMode === 'year') {
 return (
 <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
 <div className="scale-[0.98] origin-top-left">
 <Card
 title={`Ingreso ${yearKey}`}
 value={valueWithAvg(totalIngresos, promedioIngresoMensual)}
 sub={
 yearlyError
 ? <span className="text-red-600">{yearlyError}</span>
 : <span>Meses con ingreso: {mesesConIngreso}</span>
 }
 />
 </div>
 <div className="scale-[0.98] origin-top-left">
 <Card
 title={`Compras ${yearKey}`}
 value={valueWithAvg(totalGastos, promedioGastoMensual)}
 sub={<span>Meses con compras: {mesesConGasto}</span>}
 />
 </div>
 <div className="scale-[0.98] origin-top-left">
 <Card
 title={`Ganancia ${yearKey}`}
 value={valueWithAvg(totalGanancia, promedioGananciaMensualNormal)}
 sub={
 yearlyError
 ? <span className="text-red-600">{yearlyError}</span>
 : <span>Margen prom.: <Percent v={promedioUtilidad} /> - Markup prom.: <Percent v={promedioMarkup} /> - Meses con ganancia: {mesesConGanancia}</span>
 }
 />
 </div>
 </div>
 );
 }
 return (
 <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
 <div className="scale-[0.98] origin-top-left">
 <Card
 title={monthKey ? `Ingreso ${monthKey}` : (isGeneral ? 'Ingreso total' : 'Promedio ingreso mensual')}
 value={monthKey ? <Currency v={monthIngresos} /> : valueWithAvg(totalIngresos, promedioIngresoMensual)}
 sub={
 yearlyError
 ? <span className="text-red-600">{yearlyError}</span>
 : monthKey ? <span>Total de ingresos del mes.</span> : <span>{mesesConIngreso} meses con ingreso{isGeneral ? '' : ` en ${yearKey}` }.</span>
 }
 />
 </div>
 <div className="scale-[0.98] origin-top-left">
 <Card
 title={monthKey ? `Compras ${monthKey}` : (isGeneral ? 'Compras totales' : 'Promedio compras mensuales')}
 value={monthKey ? <Currency v={monthGastos} /> : valueWithAvg(totalGastos, promedioGastoMensual)}
 sub={
 monthKey
 ? <span>Total comprado en el mes.</span>
 : <span>{mesesConGasto} meses con compras{isGeneral ? '' : ` en ${yearKey}` }.</span>
 }
 />
 </div>
 <div className="scale-[0.98] origin-top-left">
 <Card
 title={monthKey ? `Ganancia ${monthKey}` : (isGeneral ? 'Ganancia total' : 'Promedio ganancia mensual')}
 value={monthKey ? <Currency v={monthGanancia} /> : valueWithAvg(totalGanancia, promedioGananciaMensualNormal)}
 sub={
 monthKey
 ? <span>Margen: <Percent v={monthUtilidad} /> - Markup: <Percent v={monthMarkup} /></span>
 : <span>Margen prom.: <Percent v={promedioUtilidad} /> - Markup prom.: <Percent v={promedioMarkup} /> - {mesesConGanancia} meses</span>
 }
 />
 </div>
 </div>
 );
 })()}
 </div>
 )}

 {detalle && tab === 'ganancias' && (
 <div id="gan-comparar" className="mb-6 scroll-mt-4">
 <ProfitComparison
 from={compareRange.from}
 to={compareRange.to}
 filters={profitFilters}
 mode={compareMode}
 onModeChange={setCompareMode}
 />
 </div>
 )}

 {detalle && tab === 'ganancias' && (
 <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
 <ProfitTimeSeries from={profitRange.from} to={profitRange.to} filters={profitFilters} />
 <IncomeCostProfitChart from={profitRange.from} to={profitRange.to} filters={profitFilters} />
 <div className="lg:col-span-2">
 <MarginByMonth from={profitRange.from} to={profitRange.to} filters={profitFilters} />
 </div>
 </div>
 )}

 {/* Logistica */}



 <div id="eco-logistica" className={`${tab !== 'economico' || !detalle ? 'hidden ' : ''}order-7 bg-white rounded-xl border shadow-sm p-5 mb-6`}>



 <h2 className="text-lg font-semibold mb-3">Cuánto demora cada etapa</h2>
 <p className="-mt-2 mb-4 text-sm text-slate-500">Días promedio desde que compras hasta que vendes. Te dice en qué tramo se pierde tiempo.</p>
 {data.logistica?.paquetesPerdidos && (
  <div className={`mb-4 rounded-lg border p-3 text-sm ${Number(data.logistica.paquetesPerdidos.perdidos) > 0 ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`} data-testid="paquetes-perdidos">
   <div className="font-medium">Paquetes perdidos (nunca entregados): {data.logistica.paquetesPerdidos.rate}%</div>
   <div>
    {data.logistica.paquetesPerdidos.perdidos} de {data.logistica.paquetesPerdidos.total} equipos comprados
    {' · '}Reembolsados: {data.logistica.paquetesPerdidos.reembolsados} ({data.logistica.paquetesPerdidos.rateReembolsados}%)
    {' · '}Sin reembolso: {data.logistica.paquetesPerdidos.sinReembolso}
   </div>
  </div>
 )}



 <div className="grid grid-cols-1 md:grid-cols-5 gap-6">



 <div>



 <div className="text-sm font-medium mb-2">De la compra a Eshopex</div>



 <div className="text-sm text-gray-700">Promedio: {data.logistica?.compraARecepcion?.mean ?? '-'} días</div>



 <div className="text-sm text-gray-700">Mediana: {data.logistica?.compraARecepcion?.median ?? '-'} días</div>



 </div>



 <div>



 <div className="text-sm font-medium mb-2">De la compra a tus manos</div>



 <div className="text-sm text-gray-700">Promedio: {data.logistica?.compraARecogido?.mean ?? '-'} días</div>



 <div className="text-sm text-gray-700">Mediana: {data.logistica?.compraARecogido?.median ?? '-'} días</div>



 </div>



 <div>



 <div className="text-sm font-medium mb-2">De Eshopex a tus manos</div>



 <div className="text-sm text-gray-700">Promedio: {data.logistica?.recepcionARecogido?.mean ?? '-'} días</div>



 <div className="text-sm text-gray-700">Mediana: {data.logistica?.recepcionARecogido?.median ?? '-'} días</div>



 </div>



 <div>



 <div className="text-sm font-medium mb-2">De tus manos a la venta</div>



 <div className="text-sm text-gray-700">Promedio: {data.logistica?.recogidoAVenta?.mean ?? '-'} días</div>



 <div className="text-sm text-gray-700">Mediana: {data.logistica?.recogidoAVenta?.median ?? '-'} días</div>



 </div>



 <div>



 <div className="text-sm font-medium mb-2">De la compra a la venta</div>



 <div className="text-sm text-gray-700">Promedio: {data.logistica?.compraAVenta?.mean ?? '-'} días</div>



 <div className="text-sm text-gray-700">Mediana: {data.logistica?.compraAVenta?.median ?? '-'} días</div>



 </div>



 </div>



 <div className="mt-6">



 <h3 className="text-md font-semibold mb-2">Días promedio por tipo de producto</h3>



 <div className="max-h-64 overflow-auto">



 <table className="min-w-[680px] w-full text-sm">



 <thead>



 <tr className="text-left text-gray-500">



 <th className="py-1">Tipo</th>



 <th className="py-1">Compra a Eshopex</th>



 <th className="py-1">Compra a tus manos</th>



 <th className="py-1">Eshopex a tus manos</th>



 <th className="py-1">Tus manos a venta</th>



 <th className="py-1">Compra a venta</th>



 </tr>



 </thead>



 <tbody>



 {(data.logistica?.porTipo || []).map((r, i) => (



 <tr key={`${r.tipo}-${i}`} className="border-t">



 <td className="py-1">{productAnalysisTypeLabel(r.tipo)}</td>



 <td className="py-1">{r.compraARecepcion?.mean ?? '-'}</td>



 <td className="py-1">{r.compraARecogido?.mean ?? '-'}</td>



 <td className="py-1">{r.recepcionARecogido?.mean ?? '-'}</td>



 <td className="py-1">{r.recogidoAVenta?.mean ?? '-'}</td>



 <td className="py-1">{r.compraAVenta?.mean ?? '-'}</td>



 </tr>



 ))}



 </tbody>



 </table>



 </div>



 </div>



 <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">



 <div>



 <div className="text-sm font-medium mb-2">Entregas tarde por transportista</div>



 <div className="max-h-40 overflow-auto">



 <table className="min-w-[420px] w-full text-sm">



 <thead>



 <tr className="text-left text-gray-500">



 <th className="py-1">Transportista</th>



 <th className="py-1">Llegan tarde</th>



 <th className="py-1">Días (mediana)</th>



 </tr>



 </thead>



 <tbody>



 {(data.logistica?.tardiasPorTransportista || []).map((r, i) => (



 <tr key={`${r.transportista}-${i}`} className="border-t">



 <td className="py-1">{r.transportista}</td>



 <td className="py-1">{r.rate}%</td>



 <td className="py-1">{r.medianDays}</td>



 </tr>



 ))}



 </tbody>



 </table>



 </div>



 </div>



 <div>



 <div className="text-sm font-medium mb-2">Entregas tarde por casillero</div>



 <div className="max-h-40 overflow-auto">



 <table className="min-w-[420px] w-full text-sm">



 <thead>



 <tr className="text-left text-gray-500">



 <th className="py-1">Casillero</th>



 <th className="py-1">Llegan tarde</th>



 <th className="py-1">Días (mediana)</th>



 </tr>



 </thead>



 <tbody>



 {(data.logistica?.desempenoPorCasillero || []).map((r, i) => (



 <tr key={`${r.casillero}-${i}`} className="border-t">



 <td className="py-1">{r.casillero}</td>



 <td className="py-1">{r.rate}%</td>



 <td className="py-1">{r.medianDays}</td>



 </tr>



 ))}



 </tbody>



 </table>



 </div>



 </div>



 </div>



 </div>







 {/* Alertas */}



 <div id="eco-alertas" className={`${tab !== 'economico' || !detalle ? 'hidden ' : ''}order-5 grid grid-cols-1 md:grid-cols-2 gap-6 mb-10`}>



 <div className="bg-white rounded-xl border shadow-sm p-5">



 <h2 className="text-lg font-semibold mb-3">Ventas con poca ganancia</h2>



 <ul className="text-sm text-gray-700 space-y-1 max-h-72 overflow-auto">



 {(data.alerts?.lowMarginVentas || []).map((v) => (



 <li key={`lm-${v.id}`} className="flex justify-between border-b py-1">



 <span>#{v.id} {v.display || v.tipo}</span>



 <span className="text-gray-500"><Percent v={v.margen} /></span>



 </li>



 ))}



 </ul>



 </div>



 <div className="bg-white rounded-xl border shadow-sm p-5">



 <h2 className="text-lg font-semibold mb-3">Envíos que demoran demasiado</h2>



 <ul className="text-sm text-gray-700 space-y-1 max-h-72 overflow-auto">



 {(data.alerts?.transitLongItems || []).map((p, i) => (



 <li key={`tl-${p.productoId}-${i}`} className="flex justify-between border-b py-1">



 <span>#{p.productoId} {p.display || p.tipo} · {String(p.estado || '').replace(/_/g, ' ')}</span>



 <span className="text-gray-500">{p.dias} días</span>



 </li>



 ))}



 </ul>



 </div>



 </div>



 </>



 )}







 {!detalle && ['resumen', 'economico', 'ganancias'].includes(tab) && (
 <button type="button" onClick={() => cambiarDetalle(true)} className="mb-10 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50">Ver todos los números</button>
 )}
 {/* Analisis de productos (MacBook) */}



 {tab === 'productos' && (



 <div className="bg-white rounded-xl border shadow-sm p-5 mb-10">



 <h2 className="text-lg font-semibold mb-4">Precios por modelo</h2>



 {(() => {



 const groups = data?.productGroups || [];
 const discoveredTypes = Array.from(new Set(groups.map((g) => String(g?.tipo || '').trim().toLowerCase()).filter(Boolean)));
 const typeOptions = [
  ...PRODUCT_ANALYSIS_TYPE_ORDER,
  ...discoveredTypes.filter((type) => !PRODUCT_ANALYSIS_TYPE_ORDER.includes(type)).sort(),
 ];

 const typeGroups = productFilters.tipo
  ? groups.filter((g) => String(g?.tipo || '').trim().toLowerCase() === productFilters.tipo)
  : groups;
 const gamaGroups = productFilters.gama ? typeGroups.filter((g) => g.gama === productFilters.gama) : typeGroups;
 const procGroups = productFilters.proc ? gamaGroups.filter((g) => g.proc === productFilters.proc) : gamaGroups;
 const screenGroups = productFilters.pantalla ? procGroups.filter((g) => g.pantalla === productFilters.pantalla) : procGroups;
 const stateGroups = productFilters.estado ? screenGroups.filter((g) => g.estado === productFilters.estado) : screenGroups;
 const ramGroups = productFilters.ram ? stateGroups.filter((g) => g.ram === productFilters.ram) : stateGroups;
 const gamas = Array.from(new Set(typeGroups.map((g)=>g.gama).filter(Boolean))).sort();
 const procs = Array.from(new Set(gamaGroups.map((g)=>g.proc).filter(Boolean))).sort();
 const pantallas = Array.from(new Set(procGroups.map((g)=>g.pantalla).filter(Boolean))).sort();
 const estados = Array.from(new Set(screenGroups.map((g)=>g.estado).filter(Boolean))).sort();
 const rams = Array.from(new Set(stateGroups.map((g)=>g.ram).filter(Boolean))).sort();
 const ssds = Array.from(new Set(ramGroups.map((g)=>g.ssd).filter(Boolean))).sort();



 const filtered = groups.filter((g) => {



 if (productFilters.tipo && String(g?.tipo || '').trim().toLowerCase() !== productFilters.tipo) return false;



 if (productFilters.gama && g.gama !== productFilters.gama) return false;



 if (productFilters.proc && g.proc !== productFilters.proc) return false;



 if (productFilters.pantalla && g.pantalla !== productFilters.pantalla) return false;

 if (productFilters.estado && g.estado !== productFilters.estado) return false;

 if (productFilters.ram && g.ram !== productFilters.ram) return false;

 if (productFilters.ssd && g.ssd !== productFilters.ssd) return false;



 return true;



 });



 return (



 <>



 <div className="flex flex-wrap gap-3 mb-4 items-end">
 <label className="text-sm flex flex-col gap-1 w-full sm:w-auto">Tipo
 <select
 className="border rounded px-2 py-1 text-sm w-full sm:w-auto"
 value={productFilters.tipo}
 onChange={(e)=> setProductFilters((s)=>({ ...s, tipo: e.target.value, gama: '', proc: '', pantalla: '', estado: '', ram: '', ssd: '' }))}
 >



 <option value="">Todos los tipos</option>



 {typeOptions.map((type) => (
  <option key={type} value={type}>{productAnalysisTypeLabel(type)}</option>
 ))}



 </select>
 </label>

 <label className="text-sm flex flex-col gap-1 w-full sm:w-auto">Gama
 <select
 className="border rounded px-2 py-1 text-sm w-full sm:w-auto"
 value={productFilters.gama}
 onChange={(e)=> setProductFilters((s)=>({ ...s, gama: e.target.value, proc: '', pantalla: '', estado: '', ram: '', ssd: '' }))}
 >



 <option value="">Todas</option>



 {gamas.map(x=> <option key={x} value={x}>{x}</option>)}



 </select>
 </label>

 <label className="text-sm flex flex-col gap-1 w-full sm:w-auto">Procesador
 <select
 className="border rounded px-2 py-1 text-sm w-full sm:w-auto"
 value={productFilters.proc}
 onChange={(e)=> setProductFilters((s)=>({ ...s, proc: e.target.value, pantalla: '', estado: '', ram: '', ssd: '' }))}
 >



 <option value="">Todos</option>



 {procs.map(x=> <option key={x} value={x}>{x}</option>)}



 </select>
 </label>

 <label className="text-sm flex flex-col gap-1 w-full sm:w-auto">Pantalla
 <select
 className="border rounded px-2 py-1 text-sm w-full sm:w-auto"
 value={productFilters.pantalla}
 onChange={(e)=> setProductFilters((s)=>({ ...s, pantalla: e.target.value, estado: '', ram: '', ssd: '' }))}
 >



 <option value="">Todas</option>



 {pantallas.map(x=> <option key={x} value={x}>{x}</option>)}



 </select>
 </label>

 <label className="text-sm flex flex-col gap-1 w-full sm:w-auto">Estado
 <select className="border rounded px-2 py-1 text-sm w-full sm:w-auto" value={productFilters.estado} onChange={(e)=> setProductFilters((s)=>({ ...s, estado: e.target.value, ram: '', ssd: '' }))}>
  <option value="">Nuevo y usado</option>
  {estados.map(x=> <option key={x} value={x}>{x === 'nuevo' ? 'Nuevo' : x === 'usado' ? 'Usado' : x}</option>)}
 </select>
 </label>

 <label className="text-sm flex flex-col gap-1 w-full sm:w-auto">RAM
 <select className="border rounded px-2 py-1 text-sm w-full sm:w-auto" value={productFilters.ram} onChange={(e)=> setProductFilters((s)=>({ ...s, ram: e.target.value, ssd: '' }))}>
  <option value="">Todas</option>
  {rams.map(x=> <option key={x} value={x}>{x}</option>)}
 </select>
 </label>

 <label className="text-sm flex flex-col gap-1 w-full sm:w-auto">SSD / almacenamiento
 <select className="border rounded px-2 py-1 text-sm w-full sm:w-auto" value={productFilters.ssd} onChange={(e)=> setProductFilters((s)=>({ ...s, ssd: e.target.value }))}>
  <option value="">Todos</option>
  {ssds.map(x=> <option key={x} value={x}>{x}</option>)}
 </select>
 </label>

 <button type="button" className="h-8 rounded border border-slate-300 bg-white px-3 text-sm font-medium text-slate-600 hover:bg-slate-50" onClick={() => setProductFilters({ tipo: '', gama: '', proc: '', pantalla: '', estado: '', ram: '', ssd: '' })}>
  Limpiar filtros
 </button>



 </div>



 <ProductAnalysisPanel
  groups={filtered}
  allGroups={groups}
  estadoFilter={productFilters.estado}
  tc={Number(sunatFx?.sell) || TC_FIJO}
  tcLabel={sunatFx?.fallback ? 'TC fijo' : `SUNAT venta${sunatFx?.date ? ` ${sunatFx.date}` : ''}`}
  onOpenCurves={openProductModelCurves}
 />



 </>



 );



 })()}



 </div>



 )}



 </div>



 </div>



 {curvaModal.open && (
  <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-2 backdrop-blur-sm sm:p-4" role="dialog" aria-modal="true" aria-label="Curvas de progresión" onClick={(event) => { if (event.target === event.currentTarget) setCurvaModal((s) => ({ ...s, open: false })); }}>
   <div className="relative mx-auto max-h-[calc(100dvh-1rem)] w-full max-w-5xl overflow-y-auto rounded-2xl border border-gray-100 bg-white p-3 shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:p-5">
    <button
     className="sticky top-0 z-30 ml-auto flex h-12 w-12 items-center justify-center rounded-full border border-slate-200 bg-white text-3xl font-semibold leading-none text-slate-700 shadow-md hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
     onClick={() => setCurvaModal((s) => ({ ...s, open: false }))}
     aria-label="Cerrar curvas"
    >
     ×
    </button>
    <div className="-mt-10 mb-5 rounded-xl border border-indigo-100 bg-gradient-to-r from-indigo-50 via-white to-emerald-50 p-4 pr-14">
     <div className="text-xs uppercase tracking-wide text-indigo-500 font-semibold">Curvas de progresión</div>
     <div className="text-xl font-semibold text-gray-900">{curvaModal.title}</div>
     <div className="text-xs text-gray-600 mt-1">
      Compra real del equipo en dolares, sin envio, y precio de venta en soles. Los puntos son registros reales por fecha.
     </div>
     <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
      <span className="text-gray-500">Estado:</span>
      {estadoOptions.map((opt) => (
       <button
        key={`estado-${opt.key}`}
        type="button"
        className={`px-3 py-1 rounded-full border ${curvaDerived.selectedEstado === opt.key ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
        onClick={() => setCurvaModal((s) => ({ ...s, estadoFiltro: opt.key }))}
       >
        {opt.label} ({opt.count})
       </button>
      ))}
      <span className="text-[11px] text-gray-400">Default: mayor cantidad</span>
     </div>
     <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <span className="text-gray-500">Presentación:</span>
      {accesoriosOptions.map((opt) => (
       <button
        key={`accesorios-${opt.key}`}
        type="button"
        className={`rounded-full border px-3 py-1 ${curvaDerived.selectedAccesorios === opt.key ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
        onClick={() => setCurvaModal((s) => ({ ...s, accesoriosFiltro: opt.key }))}
       >
        {opt.label} ({opt.count})
       </button>
      ))}
     </div>
     <div className="mt-2 text-xs text-slate-600">
      <span className="font-medium">Compra:</span>{' '}
      {curvaDerived.priceMedians?.cost ? fmtUSD(curvaDerived.priceMedians.cost) : '-'}
      {' '}|{' '}
      <span className="font-medium">Venta:</span>{' '}
      {curvaDerived.priceMedians?.sale ? fmtSolesLocal(curvaDerived.priceMedians.sale) : '-'}
     </div>
     <div className="mt-1 text-[11px] text-slate-500">
      Compras: {curvaDerived.comprasCountRaw} (grafico {curvaDerived.costCount}) | Ventas: {curvaDerived.saleCountRaw} (grafico {curvaDerived.saleCount})
     </div>
     {curvaDerived.usedFallback ? (
      <div className="text-[11px] text-amber-700 mt-1">
       Algunas compras no tienen estado registrado; se emparejaron usando ventas del mismo producto.
      </div>
     ) : null}
    </div>
    <div className="space-y-3">
     <div className="rounded-2xl border border-gray-200 bg-gradient-to-b from-white to-gray-50 p-3 shadow-sm">
     {(!curvaDerived.costCount && !curvaDerived.saleCount) ? (
      <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
       Sin datos para el estado seleccionado.
      </div>
     ) : null}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
       <div>
        <div className="mb-2 text-sm font-semibold text-emerald-800">Compras en USD, sin envio</div>
        {renderCurvaChart(curvaDerived.costSeries, [])}
       </div>
       <div>
        <div className="mb-2 text-sm font-semibold text-indigo-800">Ventas en soles</div>
        {renderCurvaChart([], curvaDerived.saleSeries)}
       </div>
      </div>
      <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
       <div className="rounded-lg border border-slate-200 bg-white/70 p-3">
        <div className="text-[11px] uppercase tracking-wide text-slate-500">Precios tipicos</div>
        {(curvaDerived.priceMedians?.cost || curvaDerived.priceMedians?.sale) ? (
         <>
          <div className="mt-1 text-sm font-semibold text-slate-800">
           Compra {curvaDerived.priceMedians?.cost ? fmtUSD(curvaDerived.priceMedians.cost) : '-'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
           Venta {curvaDerived.priceMedians?.sale ? fmtSolesLocal(curvaDerived.priceMedians.sale) : '-'}
          </div>
         </>
        ) : (
         <div className="text-xs text-gray-500 mt-1">Sin datos suficientes.</div>
        )}
       </div>
       <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
        <div className="text-[11px] uppercase tracking-wide text-emerald-700">Tendencia compra USD</div>
        {curvaDerived.costTrend ? (
         <>
          <div className="mt-1 text-sm font-semibold text-emerald-900">
           {fmtUSD(curvaDerived.costTrend.change)}
          </div>
          <div className="text-[11px] text-emerald-700 mt-1">
           Aprox {fmtUSD(curvaDerived.costTrend.per30)} cada 30 dias
          </div>
         </>
        ) : (
         <div className="text-xs text-gray-500 mt-1">Sin datos suficientes.</div>
        )}
       </div>
       <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3">
        <div className="text-[11px] uppercase tracking-wide text-indigo-700">Tendencia venta</div>
        {curvaDerived.saleTrend ? (
         <>
          <div className="mt-1 text-sm font-semibold text-indigo-900">
           {fmtSignedSoles(curvaDerived.saleTrend.change)}
          </div>
          <div className="text-[11px] text-indigo-700 mt-1">
           Aprox {fmtSignedSoles(curvaDerived.saleTrend.per30)} cada 30 dias
          </div>
         </>
        ) : (
         <div className="text-xs text-gray-500 mt-1">Sin datos suficientes.</div>
        )}
       </div>
      </div>
     </div>
    </div>
    <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
     {(() => {
      const stats = curvaDerived.costStats;
      return (
       <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-sm">
        <div className="font-semibold text-emerald-800 text-base">Compra (USD, sin envio)</div>
        {!stats || !stats.count ? (
         <div className="text-xs text-gray-600 mt-1">Sin bajas detectadas.</div>
        ) : (
         <>
          <div className="text-xs text-gray-700 mt-1">
           <span className="font-semibold">Bajas:</span> {stats.count}  | 
           <span className="font-semibold"> Promedio cada</span> {stats.avgDays} dias  | 
           <span className="font-semibold"> Caida promedio</span> {fmtUSD(stats.avgDrop)}
          </div>
          <div className="text-[11px] text-gray-500 mt-2">
           Cada linea muestra de que fecha a que fecha bajo y cuanto cayo.
          </div>
          {curvaDerived.costOutliers ? (
           <div className="text-[11px] text-emerald-700 mt-1">
            Se omitieron {curvaDerived.costOutliers} puntos atipicos (mega ofertas) en compra.
           </div>
          ) : null}
          <ul className="text-xs text-gray-600 mt-2 space-y-1 max-h-32 overflow-auto pr-1">
           {stats.drops.slice(0, 8).map((d, i) => (
            <li key={`cost-drop-${i}`}>
             {fmtDate(d.from.date)} -> {fmtDate(d.to.date)}: -{fmtUSD(d.delta)} ({d.days} dias)
            </li>
           ))}
           {stats.drops.length > 8 && (
            <li>y {stats.drops.length - 8} mas...</li>
           )}
          </ul>
         </>
        )}
       </div>
      );
     })()}
     {(() => {
      const stats = curvaDerived.saleStats;
      return (
       <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 shadow-sm">
        <div className="font-semibold text-indigo-800 text-base">Venta</div>
        {!stats || !stats.count ? (
         <div className="text-xs text-gray-600 mt-1">Sin bajas detectadas.</div>
        ) : (
         <>
          <div className="text-xs text-gray-700 mt-1">
           <span className="font-semibold">Bajas:</span> {stats.count}  | 
           <span className="font-semibold"> Promedio cada</span> {stats.avgDays} dias  | 
           <span className="font-semibold"> Caida promedio</span> {fmtSolesLocal(stats.avgDrop)}
          </div>
          <div className="text-[11px] text-gray-500 mt-2">
           Cada linea muestra de que fecha a que fecha bajo y cuanto cayo.
          </div>
          {curvaDerived.saleOutliers ? (
           <div className="text-[11px] text-indigo-700 mt-1">
            Se omitieron {curvaDerived.saleOutliers} puntos atipicos (mega ofertas) en venta.
           </div>
          ) : null}
          <ul className="text-xs text-gray-600 mt-2 space-y-1 max-h-32 overflow-auto pr-1">
           {stats.drops.slice(0, 8).map((d, i) => (
            <li key={`sale-drop-${i}`}>
             {fmtDate(d.from.date)} -> {fmtDate(d.to.date)}: -{fmtSolesLocal(d.delta)} ({d.days} dias)
            </li>
           ))}
           {stats.drops.length > 8 && (
            <li>y {stats.drops.length - 8} mas...</li>
           )}
          </ul>
         </>
        )}
       </div>
      );
     })()}
    </div>
   </div>
  </div>
 )}
 </>
 );



}
































