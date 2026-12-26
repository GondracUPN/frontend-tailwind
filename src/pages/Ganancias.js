import VentaResolutionModal from '../components/VentaResolutionModal';
import AccessorySalesPanel from '../components/AccessorySalesPanel';
import { accessoryProfitRows, includedAccessorySales, saleProductCode } from '../utils/accessoryProfitRows';
// src/pages/Ganancias.js
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionButton, PageHeader, StatCard, LoadingState, ErrorState, formatDisplayMoney } from '../components/ui/VisualUI';
import api from '../api';
import ModalVenta from '../components/ModalVenta';
import ModalEntregaVenta from '../components/ModalEntregaVenta';
import { MEDIOS_ENTREGA } from '../utils/entrega';
import { formatProfitProductName } from '../utils/productName';
import { ajusteReparto } from '../utils/repartoVenta';

/* =========================
   Helpers
   ========================= */
const fmtSoles = (n) => formatDisplayMoney(n ?? 0);
const fmtUSD = (n) => formatDisplayMoney(n ?? 0, 'USD');

const normalizeVendedor = (value) =>
  (value == null ? '' : String(value)).trim().toLowerCase();
const getVentaSeller = (venta) =>
  normalizeVendedor(venta?.vendedor ?? venta?.producto?.vendedor);
const isSellerMatch = (ventaSeller, targetSeller) => {
  const vend = normalizeVendedor(ventaSeller);
  const target = normalizeVendedor(targetSeller);
  if (!vend || !target) return false;
  if (vend === target) return true;
  if (target === 'gonzalo' && /^gonzalo\s*\([^)]+\)$/.test(vend)) return true;
  return false;
};

const SELLER_SLUGS = ['gonzalo', 'renato'];
const SPLIT_VENDOR = 'ambos';
const SPLIT_SHARE = 0.5;

const CACHE_KEY = 'ganancias:cache:v2';
const CACHE_TTL_MS = 2 * 60 * 1000;

const readCache = (range = '') => {
  try {
    const raw = localStorage.getItem(`${CACHE_KEY}:${range}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.ts) return null;
    if (Date.now() - parsed.ts > CACHE_TTL_MS) return null;
    return Array.isArray(parsed.ventas) ? parsed.ventas : [];
  } catch {
    return null;
  }
};

const writeCache = (ventas, range = '') => {
  try {
    localStorage.setItem(
      `${CACHE_KEY}:${range}`,
      JSON.stringify({ ts: Date.now(), ventas: Array.isArray(ventas) ? ventas : [] }),
    );
  } catch {
    /* ignore cache errors */
  }
};

const shareForSeller = (venta, seller) => {
  const vend = getVentaSeller(venta);
  const target = normalizeVendedor(seller);
  if (!vend || !target) return 0;
  if (isSellerMatch(vend, target)) return 1;
  if (vend === SPLIT_VENDOR && SELLER_SLUGS.includes(target)) return SPLIT_SHARE;
  return 0;
};

const getValorUsd = (venta) => Number(venta?.producto?.valor?.valorProducto ?? 0);
const isAccessorySale = (venta) => String(venta?.producto?.tipo || '').trim().toLowerCase() === 'accesorios';
const normalizeAccessorySale = (venta) => venta;
const saleCost = (venta) => {
  if (venta?.desgloseAccesorios?.length && !venta.costoPendiente) {
    return venta.desgloseAccesorios.reduce((total, item) => total + Number(item.costo || 0), 0);
  }
  return isAccessorySale(venta)
    ? Number(venta?.costoVendido ?? (Number(venta?.precioVenta || 0) - Number(venta?.ganancia || 0)))
    : Number(venta?.producto?.valor?.costoTotal ?? 0);
};
const getEnvioSoles = (venta) =>
  Number(
    venta?.producto?.valor?.costoEnvioProrrateado ??
      venta?.producto?.valor?.costoEnvio ??
      0,
  );
const getTipoCambioSplit = (venta, seller) => {
  const slug = normalizeVendedor(seller);
  const base = Number(venta?.tipoCambio ?? 0);
  if (slug === 'gonzalo') return Number(venta?.tipoCambioGonzalo ?? base) || base || 0;
  if (slug === 'renato') return Number(venta?.tipoCambioRenato ?? base) || base || 0;
  return base || 0;
};

const splitMetrics = (venta, seller) => {
  if (isAccessorySale(venta)) {
    const ingreso = Number(venta?.precioVenta ?? 0) / 2 + ajusteReparto(venta, seller);
    const costo = saleCost(venta) / 2;
    const ganancia = ingreso - costo;
    return { ingreso, costo, ganancia };
  }
  const valorUsd = getValorUsd(venta);
  const envio = getEnvioSoles(venta);
  const tc = getTipoCambioSplit(venta, seller);
  const desglose = venta.desgloseAccesorios?.length && !venta.costoPendiente;
  const ingreso = (Number(venta.precioVenta ?? 0) - (desglose ? Number(venta.precioDevuelto || 0) : 0)) / 2 + ajusteReparto(venta, seller);
  const ajusteDevolucion = Number(venta.precioDevuelto || 0) - Number(venta.costoDevuelto || 0);
  const compraEnSoles = venta.producto?.valor?.monedaCompra === 'PEN';
  const diferenciaCambio = compraEnSoles ? 0 : valorUsd * (tc - Number(venta.tipoCambio || tc));
  const costo = desglose ? (saleCost(venta) + diferenciaCambio) / 2 : (valorUsd * (compraEnSoles ? 1 : tc) + envio + ajusteDevolucion) / 2;
  const ganancia = ingreso - costo;
  return { ingreso, costo, ganancia };
};

const nombreProducto = (product) => formatProfitProductName(product);
const nameCellStyle = {
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 2,
  overflow: 'hidden',
  overflowWrap: 'anywhere',
  lineHeight: '1.15rem',
};

function lastDayOfMonth(year, month1to12) {
  return new Date(year, month1to12, 0).getDate();
}

function rangoFromMesAnio(mes, anio) {
  if (!anio) return null;
  if (!mes) return { from: `${anio}-01-01`, to: `${anio}-12-31` };
  const mm = String(mes).padStart(2, '0');
  const from = `${anio}-${mm}-01`;
  const to = `${anio}-${mm}-${String(lastDayOfMonth(Number(anio), Number(mes))).padStart(2, '0')}`;
  return { from, to };
}

function filtraPorRango(ventas, rango) {
  if (!rango) return ventas;
  const { from, to } = rango;
  const f = new Date(from);
  const t = new Date(to);
  return ventas.filter(v => {
    if (!v.fechaVenta) return false;
    const d = new Date(v.fechaVenta);
    if (isNaN(d.getTime())) return false;
    return d >= f && d <= t;
  });
}

function formatDateLocal(dateStr) {
  if (!dateStr) return '--';
  const base = String(dateStr).split('T')[0];
  const parts = base.split('-');
  if (parts.length !== 3) return base;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function totales(ventasArr, seller) {
  let totalVentasSoles = 0;
  let totalGanancia = 0;
  for (const v of ventasArr) {
    const share = Number(v?.__share ?? 1);
    if (v.costoPendiente) {
      totalVentasSoles += (Number(v.precioVenta || 0) - Number(v.precioDevuelto || 0)) * share + Number(v.__ajuste || 0);
      continue;
    }
    if (seller && v?.__split) {
      const m = splitMetrics(v, seller);
      totalVentasSoles += Number(m.ingreso || 0);
      totalGanancia += Number(m.ganancia || 0);
    } else {
      totalVentasSoles += (Number(v.precioVenta ?? 0) - Number(v.precioDevuelto || 0)) * share;
      if (!v.costoPendiente) totalGanancia += Number(v.ganancia ?? 0) * share;
    }
  }
  return {
    cantidad: ventasArr.length,
    brutaSoles: totalVentasSoles,
    netaSoles: totalGanancia,
  };
}

/* =========================
   Pagina principal
   ========================= */
export default function Ganancias({ setVista }) {
  const [ventas, setVentas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const currentYear = String(new Date().getFullYear());

  // Filtros globales (por defecto anio actual)
  const [mesGlobal, setMesGlobal] = useState('');
  const [anioGlobal, setAnioGlobal] = useState(currentYear);

  // Filtros por vendedor (por defecto anio actual)
  const [mesGonzalo, setMesGonzalo] = useState('');
  const [anioGonzalo, setAnioGonzalo] = useState(currentYear);
  const [mesRenato, setMesRenato] = useState('');
  const [anioRenato, setAnioRenato] = useState(currentYear);

  // Modales
  const [sellerSunat, setSellerSunat] = useState(null);   // 'Gonzalo' | 'Renato' | null

  const requestNumber = useRef(0);
  // La union conserva los filtros independientes de los tres paneles.
  const ranges = [[mesGlobal, anioGlobal], [mesGonzalo, anioGonzalo], [mesRenato, anioRenato]].map(([month, year]) => rangoFromMesAnio(month, year));
  const ventasPath = ranges.some((range) => !range) ? '/ventas' : `/ventas?from=${ranges.map((range) => range.from).sort()[0]}&to=${ranges.map((range) => range.to).sort().slice(-1)[0]}`;

  // Carga la union de los rangos visibles
  const fetchVentas = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setLoadError('');
    const requestId = ++requestNumber.current;
    try {
      const data = await api.get(ventasPath);
      if (requestId !== requestNumber.current) return;
      const list = (Array.isArray(data) ? data : []).map(normalizeAccessorySale);
      list.sort(
        (a, b) =>
          new Date(b.fechaVenta || b.createdAt || 0) -
          new Date(a.fechaVenta || a.createdAt || 0)
      );
      setVentas(list);
      writeCache(list, ventasPath);
    } catch (e) {
      if (requestId !== requestNumber.current) return;
      console.error('[Ganancias] Error cargando ventas:', e);
      setLoadError('No se pudieron cargar las ventas. Intenta actualizar la página.');
      if (!silent) setVentas([]);
    } finally {
      if (!silent && requestId === requestNumber.current) setLoading(false);
    }
  }, [ventasPath]);

  useEffect(() => {
    const cached = readCache(ventasPath);
    if (cached && cached.length) {
      setVentas(cached.map(normalizeAccessorySale));
      setLoading(false);
      fetchVentas({ silent: true });
    } else {
      fetchVentas();
    }
  }, [fetchVentas, ventasPath]);

  useEffect(() => {
    const handleSalesUpdated = (event) => {
      const action = String(event?.detail?.action || '');
      const incoming = event?.detail?.venta;
      if (incoming?.id) {
        const normalized = normalizeAccessorySale({
          ...incoming,
          producto: incoming.producto || event?.detail?.producto,
        });
        setVentas((current) => {
          const withoutPrevious = current.filter((venta) => Number(venta.id) !== Number(normalized.id));
          const next = action === 'delete' ? withoutPrevious : [normalized, ...withoutPrevious];
          next.sort(
            (a, b) =>
              new Date(b.fechaVenta || b.createdAt || 0) -
              new Date(a.fechaVenta || a.createdAt || 0)
          );
          writeCache(next, ventasPath);
          return next;
        });
      }
      fetchVentas({ silent: true });
    };
    const handleViewActivated = (event) => {
      if (event?.detail?.view === 'ganancias') fetchVentas({ silent: true });
    };
    window.addEventListener('ventas-updated', handleSalesUpdated);
    window.addEventListener('app-view-activated', handleViewActivated);
    return () => {
      window.removeEventListener('ventas-updated', handleSalesUpdated);
      window.removeEventListener('app-view-activated', handleViewActivated);
    };
  }, [fetchVentas, ventasPath]);

  // Global
  const rangoGlobal = useMemo(
    () => rangoFromMesAnio(mesGlobal, anioGlobal),
    [mesGlobal, anioGlobal]
  );
  const ventasGlobalFiltradas = useMemo(
    () => filtraPorRango(ventas, rangoGlobal),
    [ventas, rangoGlobal]
  );
  const totalesGlobales = useMemo(
    () => totales(ventasGlobalFiltradas),
    [ventasGlobalFiltradas]
  );

  // Por vendedor (incluye ventas divididas 50/50)
  const ventasPorSeller = useMemo(() => {
    const g = [];
    const r = [];
    const sin = [];
    for (const v of ventas) {
      if (!getVentaSeller(v)) sin.push(v);
      const shareG = shareForSeller(v, 'gonzalo');
      if (shareG) g.push({ ...v, __share: shareG, __split: shareG !== 1, __ajuste: shareG !== 1 ? ajusteReparto(v, 'gonzalo') : 0 });
      const shareR = shareForSeller(v, 'renato');
      if (shareR) r.push({ ...v, __share: shareR, __split: shareR !== 1, __ajuste: shareR !== 1 ? ajusteReparto(v, 'renato') : 0 });
    }
    return { g, r, sin };
  }, [ventas]);

  const rangoGonzalo = useMemo(
    () => rangoFromMesAnio(mesGonzalo, anioGonzalo),
    [mesGonzalo, anioGonzalo]
  );
  const rangoRenato = useMemo(
    () => rangoFromMesAnio(mesRenato, anioRenato),
    [mesRenato, anioRenato]
  );

  const ventasGonzaloFiltradas = useMemo(
    () => filtraPorRango(ventasPorSeller.g, rangoGonzalo),
    [ventasPorSeller.g, rangoGonzalo]
  );
  const ventasRenatoFiltradas = useMemo(
    () => filtraPorRango(ventasPorSeller.r, rangoRenato),
    [ventasPorSeller.r, rangoRenato]
  );

  const tG = useMemo(() => totales(ventasGonzaloFiltradas, 'gonzalo'), [ventasGonzaloFiltradas]);
  const tR = useMemo(() => totales(ventasRenatoFiltradas, 'renato'), [ventasRenatoFiltradas]);
  const ventasSinVendedor = useMemo(() => ventasPorSeller.sin, [ventasPorSeller.sin]);

  return (
    <div className="ux-page min-h-screen bg-macGray text-macDark">
      <PageHeader title="Ganancias" eyebrow="Finanzas" description="Resultados comerciales y detalle de ventas por vendedor."
        actions={<ActionButton onClick={() => setVista && setVista('home')}>← Inicio</ActionButton>} />
      {loading && <LoadingState>Cargando ventas…</LoadingState>}
      {loadError && <ErrorState>{loadError}</ErrorState>}
      <div aria-busy={loading} hidden={loading || (!!loadError && !ventas.length)}>
      <p className="mb-3 text-sm">Ganancia comercial antes de comisiones y gastos operativos. Las ventas con costo pendiente se excluyen de la ganancia: {ventas.filter((v) => v.costoPendiente).length} pendientes.</p>
      {/* Resumen Global */}
      <p className="mb-2 text-sm">Período global: {mesGlobal || 'Todos los meses'} / {anioGlobal || 'Todos los años'} · Todos los vendedores. Cada cuadro de vendedor conserva sus propios filtros.</p>
      <div className="bg-white border rounded-2xl shadow-sm p-5 mb-6">
        <div className="ux-profit-summary">
          <div className="ux-profit-stats">
            <Kpi titulo="Ventas totales" valor={totalesGlobales.cantidad} />
            <Kpi titulo="Ingresos por ventas" valor={fmtSoles(totalesGlobales.brutaSoles)} />
            <Kpi titulo="Ganancia comercial" valor={fmtSoles(totalesGlobales.netaSoles)} />
          </div>

          <div className="ux-profit-filters">
            <div>
              <label className="block text-sm text-gray-600 mb-1" htmlFor="profit-global-month">Mes (global)</label>
              <select id="profit-global-month"
                className="border rounded px-3 py-2 w-full sm:w-auto"
                value={mesGlobal}
                onChange={e => setMesGlobal(e.target.value)}
              >
                <option value="">Todos</option>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(m => (
                  <option key={m} value={m}>{String(m).padStart(2, '0')}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm text-gray-600 mb-1" htmlFor="profit-global-year">Año (global)</label>
              <input id="profit-global-year"
                type="number"
                className="border rounded px-3 py-2 w-full sm:w-28"
                placeholder="YYYY"
                value={anioGlobal}
                onChange={e => setAnioGlobal(e.target.value)}
              />
            </div>
            <div className="flex items-end">
              <button
                className="w-full sm:w-auto px-3 py-2 bg-gray-200 rounded hover:bg-gray-300"
                onClick={() => { setMesGlobal(''); setAnioGlobal(currentYear); }}
              >
                Limpiar
              </button>
            </div>
          </div>
        </div>
        <ResumenDelivery ventas={ventasGlobalFiltradas} rango={rangoGlobal} />
      </div>

      {/* Ventas sin vendedor */}
      <div className="bg-white border rounded-2xl shadow-sm p-5 mb-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-3">
          <div>
            <div className="text-lg font-semibold">Ventas sin vendedor en venta</div>
            <div className="text-sm text-gray-500">
              {ventasSinVendedor.length
                ? 'Asigna el vendedor en la venta para que aparezca en las columnas de ganancias.'
                : 'Todas las ventas tienen vendedor asignado.'}
            </div>
          </div>
          {ventasSinVendedor.length > 0 && (
            <div className="text-sm text-gray-500">
              Total: {ventasSinVendedor.length} venta{ventasSinVendedor.length === 1 ? '' : 's'}
            </div>
          )}
        </div>
        {ventasSinVendedor.length === 0 ? (
          <div className="text-sm text-gray-500">Sin ventas pendientes de asignar.</div>
        ) : (
          <div className="overflow-x-auto border rounded max-h-[60vh]">
            <table className="ux-profit-table w-full text-left text-sm">
              <thead className="bg-gray-100 sticky top-0">
                <tr>
                  <th className="w-[220px] p-2">Nombre</th>
                  <th className="p-2">Total (S/)</th>
                  <th className="p-2">F. compra</th>
                  <th className="p-2">Precio venta (S/)</th>
                  <th className="p-2">Ganancia (S/)</th>
                  <th className="p-2">% Gan.</th>
                  <th className="p-2">F. venta</th>
                  <th className="p-2">Estado</th>
                </tr>
              </thead>
              <tbody>
                {ventasSinVendedor.map((v) => {
                  const p = v.producto || {};
                  const codigo = saleProductCode(p, v.productoId);
                  const val = p.valor || {};
                  const costoTotal = saleCost(v);
                  const precioVenta = Number(v.precioVenta ?? 0);
                  const ganancia = Number(v.ganancia ?? (precioVenta - costoTotal));
                  const pct = costoTotal > 0 ? (ganancia / costoTotal) * 100 : 0;
                  return (
                    <tr key={v.id} className="border-t">
                      <td className="p-2 align-top">
                        <span style={nameCellStyle} title={nombreProducto(p)}>{nombreProducto(p) || '--'}</span>
                        {codigo && <span className="block text-xs text-slate-600">{codigo}</span>}
                        {includedAccessorySales(v).map((item) => <div key={item.id} className="text-xs text-slate-600">
                          {item.codigoProducto && `${item.codigoProducto} · `}
                          {item.nombre} · Ganancia {item.costoPendiente ? 'pendiente' : fmtSoles(item.precioVenta - item.costoVendido)}
                        </div>)}
                      </td>
                      <td className="p-2 ux-money">{v.costoPendiente ? 'Costo pendiente' : fmtSoles(costoTotal)}</td>
                      <td className="p-2">
                      {val.fechaCompra ? formatDateLocal(val.fechaCompra) : '--'}
                      </td>
                      <td className="p-2 ux-money">{fmtSoles(precioVenta)}</td>
                      <td className="p-2 ux-money">{v.costoPendiente ? 'Pendiente' : fmtSoles(ganancia)}</td>
                      <td className="p-2">{isFinite(pct) ? `${pct.toFixed(2)}%` : '--'}</td>
                      <td className="p-2">
                      {v.fechaVenta ? formatDateLocal(v.fechaVenta) : '--'}
                      </td>
                      <td className="p-2 text-xs text-amber-700">
                        Asignar en Productos
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Dos columnas: Gonzalo y Renato */}
      <div className="ux-seller-grid">
        <ColVendedor
          titulo="Gonzalo"
          ventas={ventasGonzaloFiltradas}
          totales={tG}
          mes={mesGonzalo}
          anio={anioGonzalo}
          setMes={setMesGonzalo}
          setAnio={setAnioGonzalo}
          onSunat={() => setSellerSunat('Gonzalo')}
          reloadVentas={fetchVentas}
        />
        <ColVendedor
          titulo="Renato"
          ventas={ventasRenatoFiltradas}
          totales={tR}
          mes={mesRenato}
          anio={anioRenato}
          setMes={setMesRenato}
          setAnio={setAnioRenato}
          onSunat={() => setSellerSunat('Renato')}
          reloadVentas={fetchVentas}
        />
      </div>

      </div>

      {/* Modal: Sunat */}
      {sellerSunat && (
        <ModalSunat
          seller={sellerSunat}
          onClose={() => setSellerSunat(null)}
          ventas={ventas}
        />
      )}
    </div>
  );
}

/* =========================
   Subcomponentes visuales
   ========================= */
function Kpi({ titulo, valor }) {
  return <StatCard title={titulo} value={valor} />;
}

function ResumenDelivery({ ventas, rango }) {
  const [compras, setCompras] = useState(null);
  const query = rango ? `?from=${rango.from}&to=${rango.to}` : '';
  useEffect(() => {
    let vigente = true;
    const cargar = () => api.get(`/productos/delivery/resumen${query}`)
      .then((data) => { if (vigente) setCompras(Number(data?.total || 0)); })
      .catch(() => { if (vigente) setCompras(null); });
    setCompras(null);
    cargar();
    const alActivar = (event) => { if (event?.detail?.view === 'ganancias') cargar(); };
    window.addEventListener('app-view-activated', alActivar);
    window.addEventListener('productos-updated', cargar);
    return () => {
      vigente = false;
      window.removeEventListener('app-view-activated', alActivar);
      window.removeEventListener('productos-updated', cargar);
    };
  }, [query]);
  const suma = (key) => ventas.reduce((total, v) => total + Number(v[key] || 0), 0);
  const cobrado = suma('entregaCobrada');
  const gastado = suma('entregaCosto');
  const sinCosto = ventas.filter((v) => Number(v.entregaCobrada) > 0 && !v.entregaMedio).length;
  return <section aria-label="Delivery" className="mt-5 border-t pt-4">
    <h2 className="mb-2 text-base font-semibold">Delivery <span className="text-sm font-normal text-slate-600">· aparte de los ingresos y la ganancia</span></h2>
    <div className="ux-profit-stats">
      <Kpi titulo="Entregas cobradas (aparte)" valor={fmtSoles(cobrado)} />
      <Kpi titulo="Gastado en ventas" valor={fmtSoles(gastado)} />
      <Kpi titulo="Cobrado menos gastado" valor={fmtSoles(cobrado - gastado)} />
      <Kpi titulo="Gastado en compras" valor={compras == null ? '—' : fmtSoles(compras)} />
      <Kpi titulo="Gasto total en delivery" valor={compras == null ? '—' : fmtSoles(gastado + compras)} />
    </div>
    {sinCosto > 0 && <p className="mt-2 text-sm text-amber-800">{sinCosto === 1 ? '1 venta con entrega cobrada no tiene' : `${sinCosto} ventas con entrega cobrada no tienen`} su costo real. Agrégalo con el botón «Delivery».</p>}
  </section>;
}

function EntregaVenta({ venta, share }) {
  const cobrada = Number(venta.entregaCobrada || 0) * share;
  const costo = Number(venta.entregaCosto || 0) * share;
  if (!cobrada && !venta.entregaMedio) return null;
  return <>
    {cobrada > 0 && <span className="block text-xs text-slate-600">+ Entrega {fmtSoles(cobrada)}</span>}
    {venta.entregaMedio ? <>
      <span className="block text-xs text-slate-600">− {MEDIOS_ENTREGA[venta.entregaMedio]} {fmtSoles(costo)}</span>
      <span className={`block text-xs ${cobrada - costo < 0 ? 'text-red-700' : 'text-emerald-700'}`}>Diferencia {fmtSoles(cobrada - costo)}</span>
    </> : <span className="block text-xs text-amber-800">Falta el costo real</span>}
  </>;
}

function ColVendedor({
  titulo,
  ventas,
  totales,
  mes, anio, setMes, setAnio,
  onSunat,
  reloadVentas,
}) {
  const currentYear = String(new Date().getFullYear());
  const sellerSlug = normalizeVendedor(titulo);
  const [editingVenta, setEditingVenta] = useState(null);
  const [deletingVentaId, setDeletingVentaId] = useState(null);
  const [entregaVenta, setEntregaVenta] = useState(null);
  const [showAccessorySales, setShowAccessorySales] = useState(false);

  const handleDeleteVenta = (venta) => { if (venta?.id) setDeletingVentaId(venta.id); };

  const accessorySales = ventas.flatMap((sale) => isAccessorySale(sale) ? [sale] : includedAccessorySales(sale));
  const equipmentSales = ventas.filter((sale) => !isAccessorySale(sale));
  const accessoryGroups = accessoryProfitRows(accessorySales, nombreProducto);
  const accessoryTotals = accessoryGroups.length ? accessoryGroups.reduce((sum, group) => ({
    units: sum.units + group.units, cost: sum.cost + group.cost, revenue: sum.revenue + group.revenue, profit: sum.profit + Number(group.profit || 0), pendingCount: sum.pendingCount + group.pendingCount,
  }), { units: 0, cost: 0, revenue: 0, profit: 0, pendingCount: 0 }) : null;
  const renderSalesTable = (rows) => (
      <div className="ux-table-wrap max-h-[60vh]" tabIndex={0} role="region" aria-label="Ventas del vendedor; tabla desplazable">
        <table className="ux-profit-table w-full text-left text-sm">
          <thead className="bg-gray-100 sticky top-0">
            <tr>
              <th className="w-[220px] p-2">Nombre</th>
              <th className="p-2">Total (S/)</th>
              <th className="p-2">F. compra</th>
              <th className="p-2">Precio venta (S/)</th>
              <th className="p-2">Ganancia (S/)</th>
              <th className="p-2">% Gan.</th>
              <th className="p-2">F. venta</th>
              <th className="p-2">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {accessoryTotals && <tr className="border-t bg-slate-50 font-medium">
              <td className="p-2">Accesorios ({accessoryTotals.units})</td>
              <td className="p-2 ux-money">{accessoryTotals.pendingCount ? 'Costo pendiente' : fmtSoles(accessoryTotals.cost)}</td>
              <td className="p-2">—</td>
              <td className="p-2 ux-money">{accessorySales.some((sale) => sale.equipo && sale.precioVenta == null) ? 'Pendiente' : fmtSoles(accessoryTotals.revenue)}</td>
              <td className="p-2 ux-money">{accessoryTotals.pendingCount ? 'Pendiente' : fmtSoles(accessoryTotals.profit)}</td>
              <td className="p-2">{!accessoryTotals.pendingCount && accessoryTotals.cost > 0 ? `${(accessoryTotals.profit / accessoryTotals.cost * 100).toFixed(2)}%` : '—'}</td>
              <td className="p-2">{accessorySales.length === 1 ? formatDateLocal(accessorySales[0].fechaVenta) : 'Varias fechas'}</td>
              {/* Todos los accesorios van en una sola fila; el detalle queda para editar o eliminar cada venta. */}
              <td className="p-2 font-normal"><button type="button" aria-expanded={showAccessorySales} aria-controls={`accessory-sales-${sellerSlug}`} className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg border border-indigo-100 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-100" onClick={() => setShowAccessorySales((value) => !value)}>{showAccessorySales ? 'Ocultar ventas' : 'Ver ventas'} <span aria-hidden="true">{showAccessorySales ? '⌃' : '⌄'}</span></button></td>
            </tr>}
            {showAccessorySales && accessoryTotals && <tr className="border-t border-slate-100 bg-slate-50/50"><td colSpan={8} className="p-3"><AccessorySalesPanel id={`accessory-sales-${sellerSlug}`} seller={titulo} period={`${mes ? `Mes ${String(mes).padStart(2, '0')}` : 'Todos los meses'} · ${anio || 'Todos los años'}`} groups={accessoryGroups} onEdit={setEditingVenta} onResolve={handleDeleteVenta} onDelivery={setEntregaVenta} /></td></tr>}
            {rows.length === 0 && accessoryGroups.length === 0 ? (
              <tr>
                <td className="p-3 text-sm text-gray-500" colSpan={8}>
                  Sin ventas en este rango.
                </td>
              </tr>
            ) : (
              rows.map(v => {
                const p = v.producto || {};
                const codigo = saleProductCode(p, v.productoId);
                const val = p.valor || {};
                const share = Number(v.__share ?? 1);
                const split = v.__split;
                const splitCalc = split ? splitMetrics(v, sellerSlug) : null;
                const incluidos = includedAccessorySales(v);
                const costoAccesorios = incluidos.reduce((total, item) => total + Number(item.costoVendido || 0), 0) * share;
                const ingresoAccesorios = incluidos.reduce((total, item) => total + Number(item.precioVenta || 0), 0) * share;
                const precioVenta = Number(v.precioVenta ?? 0) - (incluidos.length ? Number(v.precioDevuelto || 0) : 0);
                const costoMostrar = (splitCalc?.costo ?? saleCost(v)) - costoAccesorios;
                const precioMostrar = (splitCalc?.ingreso ?? precioVenta) - ingresoAccesorios;
                const gananciaMostrar = incluidos.length ? precioMostrar - costoMostrar
                  : (splitCalc?.ganancia ?? Number(v.ganancia ?? (precioMostrar - costoMostrar)));
                const pctMostrar = costoMostrar > 0 ? gananciaMostrar / costoMostrar * 100 : 0;

                return (
                  <tr key={v.id} className="border-t">
                    <td className="p-2 align-top">
                      <div className="flex flex-col">
                        <span style={nameCellStyle} title={nombreProducto(p)}>{nombreProducto(p) || '--'}</span>
                        {codigo && <span className="text-xs text-slate-600">{codigo}</span>}
                        {share !== 1 && (
                          <span className="text-[10px] uppercase text-gray-500">
                            {v.__ajuste ? 'Compartido · reparto editado' : '50% compartido'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-2 ux-money">{v.costoPendiente ? 'Pendiente' : fmtSoles(costoMostrar)}</td>
                    <td className="p-2">
                      {val.fechaCompra ? formatDateLocal(val.fechaCompra) : '--'}
                    </td>
                    <td className="p-2 ux-money">
                      {fmtSoles(precioMostrar)}
                      <EntregaVenta venta={v} share={share} />
                    </td>
                    <td className="p-2 ux-money">{v.costoPendiente ? 'Costo pendiente' : fmtSoles(gananciaMostrar)}</td>
                    <td className="p-2">{!v.costoPendiente && isFinite(pctMostrar) ? `${pctMostrar.toFixed(2)}%` : '--'}</td>
                    <td className="p-2">
                      {v.fechaVenta ? formatDateLocal(v.fechaVenta) : '--'}
                    </td>
                    <td className="p-2">
                      <div className="flex flex-wrap gap-2">
                      <button
                        className="px-2 py-1 rounded bg-indigo-600 text-white hover:bg-indigo-700 text-xs"
                        onClick={() => setEditingVenta(v)}
                        title="Editar venta"
                      >
                        Editar
                      </button>
                      <button type="button"
                        className="px-2 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs"
                        onClick={() => setEntregaVenta(v)}
                        title="Registrar cuánto costó el delivery"
                      >
                        Delivery
                      </button>
                      <button
                        className="px-2 py-1 rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-60 text-xs"
                        onClick={() => handleDeleteVenta(v)}
                        disabled={deletingVentaId === v.id}
                        title="Devolver o corregir venta"
                      >
                        {deletingVentaId === v.id ? 'Eliminando...' : 'Eliminar'}
                      </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}

          </tbody>
        </table>
      </div>
  );

  return (
    <div className="bg-white border rounded-2xl shadow-sm p-5">
      {/* Cabecera vendedor + botones */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
        <div>
          <div className="text-sm text-gray-500">Vendedor</div>
          <div className="text-xl font-semibold">{titulo}</div>
        </div>
        <div className="flex w-full sm:w-auto gap-2">
          <button
            onClick={onSunat}
            className="w-full sm:w-auto bg-amber-600 text-white px-4 py-2 rounded-xl hover:bg-amber-700"
          >
            Calcular Sunat
          </button>
        </div>
      </div>

      {/* KPIs por vendedor + Filtros */}
      <div className="ux-profit-summary mb-4">
        <div className="ux-profit-stats">
          <Kpi titulo="Ventas" valor={totales.cantidad} />
          <Kpi titulo="Ingresos por ventas" valor={fmtSoles(totales.brutaSoles)} />
          <Kpi titulo="Ganancia comercial" valor={fmtSoles(totales.netaSoles)} />
        </div>

        <div className="ux-profit-filters">
          <div>
            <label className="block text-sm text-gray-600 mb-1" htmlFor={`profit-${sellerSlug}-month`}>Mes</label>
            <select id={`profit-${sellerSlug}-month`}
              className="border rounded px-3 py-2 w-full sm:w-auto"
              value={mes}
              onChange={e => setMes(e.target.value)}
            >
              <option value="">Todos</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(m => (
                <option key={m} value={m}>{String(m).padStart(2, '0')}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm text-gray-600 mb-1" htmlFor={`profit-${sellerSlug}-year`}>Año</label>
            <input id={`profit-${sellerSlug}-year`}
              type="number"
              className="border rounded px-3 py-2 w-full sm:w-28"
              placeholder="YYYY"
              value={anio}
              onChange={e => setAnio(e.target.value)}
            />
          </div>
          <div className="flex items-end">
            <button
              className="w-full sm:w-auto px-3 py-2 bg-gray-200 rounded hover:bg-gray-300"
              onClick={() => { setMes(''); setAnio(currentYear); }}
            >
              Limpiar
            </button>
          </div>
        </div>
      </div>

      {/* Tabla de ventas del vendedor (sin Precio DEC) */}
      {renderSalesTable(equipmentSales)}


      {deletingVentaId && <VentaResolutionModal ventaId={deletingVentaId} onClose={() => setDeletingVentaId(null)} onSaved={() => { setDeletingVentaId(null); writeCache([]); reloadVentas({ silent: true }); }} />}
      {entregaVenta && <ModalEntregaVenta venta={entregaVenta} nombre={nombreProducto(entregaVenta.producto)} onClose={() => setEntregaVenta(null)} onSaved={() => setEntregaVenta(null)} />}
      {editingVenta && (
        <ModalVenta
          producto={editingVenta?.producto || null}
          venta={editingVenta}
          onClose={() => setEditingVenta(null)}
          onSaved={(updated) => {
            // La edición termina en segundo plano: no cerrar otra venta abierta después.
            setEditingVenta((current) => (current?.id === updated?.id ? null : current));
            reloadVentas({ silent: true });
          }}
        />
      )}
    </div>
  );
}

/* =========================
   ModalSunat (por vendedor)
   ========================= */
function ModalSunat({ seller, onClose, ventas }) {
  const currentYear = String(new Date().getFullYear());
  const [mes, setMes] = useState('');
  const [anio, setAnio] = useState(currentYear);

  const sellerSlug = normalizeVendedor(seller);
  const ventasSeller = useMemo(
    () =>
      ventas
        .map((v) => {
          const share = shareForSeller(v, sellerSlug);
          if (!share) return null;
          return { ...v, __share: share, __split: share !== 1, __ajuste: share !== 1 ? ajusteReparto(v, sellerSlug) : 0 };
        })
        .filter(Boolean),
    [ventas, sellerSlug],
  );

  const rango = useMemo(() => rangoFromMesAnio(mes, anio), [mes, anio]);
  const lista = useMemo(
    () => filtraPorRango(ventasSeller, rango).sort(
      (a, b) =>
        new Date(b.fechaVenta || b.createdAt || 0) -
        new Date(a.fechaVenta || a.createdAt || 0)
    ),
    [ventasSeller, rango]
  );

  const filas = useMemo(() => {
    const detalle = lista.flatMap(v => {
      const p = v.producto || {};
      const val = p.valor || {};
      const share = Number(v.__share ?? 1);
      const isSplit = v.__split;
      const tipoCambio = isSplit ? getTipoCambioSplit(v, sellerSlug) : Number(v.tipoCambio ?? 0);
      const valorDecUSDBase = Number(val.valorDec ?? 0);
      const envioSolesBase = Number(val.costoEnvioProrrateado ?? val.costoEnvio ?? 0);
      const ventaSolesBase = Number(v.precioVenta ?? 0);

      const valorDecUSD = valorDecUSDBase * share;
      const envioSoles = envioSolesBase * share;
      const decSoles = valorDecUSD * tipoCambio;
      const accessorySale = isAccessorySale(v);
      const incluidos = includedAccessorySales(v);
      const ingresoAccesorios = incluidos.reduce((sum, item) => sum + Number(item.precioVenta || 0), 0);
      const ventaSoles = (ventaSolesBase - (incluidos.length ? Number(v.precioDevuelto || 0) : 0) - ingresoAccesorios) * share + v.__ajuste;
      const equipoOriginal = v.distribucionStock?.find((item) => Number(item.productoId) === Number(v.productoId));
      const equipoNeto = v.desgloseAccesorios?.find((item) => Number(item.productoId) === Number(v.productoId));
      const ajusteDevolucion = incluidos.length ? (Number(equipoNeto?.costo || 0) - Number(equipoOriginal?.costoUnitario || 0)) * share
        : (Number(v.precioDevuelto || 0) - Number(v.costoDevuelto || 0)) * share;
      const costoBase = v.costoPendiente ? null : accessorySale ? saleCost(v) * share : decSoles + envioSoles + ajusteDevolucion;

      return [{
        id: v.id,
        nombre: nombreProducto(p),
        codigo: saleProductCode(p, v.productoId),
        valorDecUSD,
        decSoles,
        envioSoles,
        ventaSoles,
        costoBase,
        gananciaNeta: costoBase == null ? null : ventaSoles - costoBase,
        fechaVenta: v.fechaVenta || v.createdAt || null,
        split: share !== 1,
        repartoEditado: v.__ajuste !== 0,
        accessory: accessorySale,
        units: Math.max(1, Number(v.cantidad || 1)),
      }, ...incluidos.map((item) => ({
        id: item.id, valorDecUSD: 0, decSoles: 0, envioSoles: 0,
        ventaSoles: Number(item.precioVenta || 0) * share,
        costoBase: item.costoPendiente ? null : Number(item.costoVendido) * share,
        gananciaNeta: item.costoPendiente ? null : (Number(item.precioVenta) - Number(item.costoVendido)) * share,
        ingresoPendiente: item.precioVenta == null,
        fechaVenta: item.fechaVenta, accessory: true, units: item.cantidad,
      }))];
    });
    // Los accesorios se muestran juntos en una sola fila con su cantidad total.
    const accesorios = detalle.filter((f) => f.accessory);
    if (!accesorios.length) return detalle;
    const sum = (key) => accesorios.reduce((total, f) => total + f[key], 0);
    const fechas = new Set(accesorios.map((f) => String(f.fechaVenta || '').slice(0, 10)));
    return [{
      id: 'accesorios',
      nombre: `Accesorios (${sum('units')})`,
      valorDecUSD: sum('valorDecUSD'),
      decSoles: sum('decSoles'),
      envioSoles: sum('envioSoles'),
      ventaSoles: sum('ventaSoles'),
      costoBase: accesorios.some((f) => f.costoBase == null) ? null : sum('costoBase'),
      gananciaNeta: accesorios.some((f) => f.gananciaNeta == null) ? null : sum('gananciaNeta'),
      ingresoPendiente: accesorios.some((f) => f.ingresoPendiente),
      fechaVenta: fechas.size === 1 ? accesorios[0].fechaVenta : null,
      variasFechas: fechas.size > 1,
      split: false,
    }, ...detalle.filter((f) => !f.accessory)];
  }, [lista, sellerSlug]);

  const kpis = useMemo(() => {
    let envioTotal = 0;
    let decTotalS = 0;
    let baseTotal = 0;
    let ventaTotal = 0;
    let ganTotal = 0;
    for (const f of filas) {
      envioTotal += f.envioSoles;
      decTotalS += f.decSoles;
      baseTotal += f.costoBase;
      ventaTotal += f.ventaSoles;
      ganTotal += f.gananciaNeta;
    }
    return { envioTotal, decTotalS, baseTotal, ventaTotal, ganTotal, costoPendiente: filas.some((f) => f.costoBase == null) };
  }, [filas]);

  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center z-50"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-6xl rounded-2xl shadow-lg p-4 sm:p-6 relative max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-white pt-1 pb-3 z-10">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-2xl font-semibold">Calcular Ganancia Sunat - {seller}</h2>
            <button
              className="text-gray-500 hover:text-gray-800 px-2 py-1"
              onClick={onClose}
              aria-label="Cerrar"
            >
              x
            </button>
          </div>
        </div>

        {/* Filtros Mes/Anio */}
        <div className="flex flex-col sm:flex-row gap-3 mb-4">
          <div className="w-full sm:w-auto">
            <label className="block text-sm text-gray-700 mb-1">Mes</label>
            <select
              className="border rounded px-3 py-2 w-full sm:w-auto"
              value={mes}
              onChange={e => setMes(e.target.value)}
            >
              <option value="">Todos</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(m => (
                <option key={m} value={m}>{String(m).padStart(2, '0')}</option>
              ))}
            </select>
          </div>
          <div className="w-full sm:w-auto">
            <label className="block text-sm text-gray-700 mb-1">Anio</label>
            <input
              type="number"
              className="border rounded px-3 py-2 w-full sm:w-28"
              placeholder="YYYY"
              value={anio}
              onChange={e => setAnio(e.target.value)}
            />
          </div>
          <div className="flex items-end gap-2 w-full sm:w-auto">
            <button
              className="w-full sm:w-auto px-3 py-2 bg-gray-200 rounded hover:bg-gray-300"
              onClick={() => { setMes(''); setAnio(currentYear); }}
            >
              Limpiar
            </button>
          </div>
        </div>

        {/* KPIs superiores */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
          <Kpi titulo="Envio total" valor={fmtSoles(kpis.envioTotal)} />
          <Kpi titulo="DEC total (S/)" valor={fmtSoles(kpis.decTotalS)} />
          <Kpi titulo="Costo base (S/)" valor={kpis.costoPendiente ? 'Pendiente' : fmtSoles(kpis.baseTotal)} />
          <Kpi titulo="Venta total (S/)" valor={fmtSoles(kpis.ventaTotal)} />
          <Kpi titulo="Ganancia neta (S/)" valor={kpis.costoPendiente ? 'Pendiente' : fmtSoles(kpis.ganTotal)} />
        </div>

        {/* Tabla detalle (Sunat mantiene DEC $) */}
        {filas.length === 0 ? (
          <p>No hay ventas en ese rango.</p>
        ) : (
          <div className="ux-table-wrap max-h-[60vh]" tabIndex={0} role="region" aria-label="Ventas del vendedor; tabla desplazable">
            <table className="ux-profit-table w-full text-left text-sm">
              <thead className="bg-gray-100 sticky top-0">
                <tr>
                  <th className="w-[220px] p-2">Nombre</th>
                  <th className="p-2">DEC ($)</th>
                  <th className="p-2">DEC (S/)</th>
                  <th className="p-2">Envio (S/)</th>
                  <th className="p-2">Precio venta (S/)</th>
                  <th className="p-2">Costo base (S/)</th>
                  <th className="p-2">Ganancia neta (S/)</th>
                  <th className="p-2">F. venta</th>
                </tr>
              </thead>
              <tbody>
                {filas.map(f => (
                  <tr key={f.id} className="border-t">
                    <td className="p-2 align-top">
                      <div className="flex flex-col">
                        <span style={nameCellStyle} title={f.nombre}>{f.nombre || '--'}</span>
                        {f.codigo && <span className="text-xs text-slate-600">{f.codigo}</span>}
                        {f.split && (
                          <span className="text-[10px] uppercase text-gray-500">
                            {f.repartoEditado ? 'Compartido · reparto editado' : '50% compartido'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-2 ux-money">{fmtUSD(f.valorDecUSD)}</td>
                    <td className="p-2 ux-money">{fmtSoles(f.decSoles)}</td>
                    <td className="p-2 ux-money">{fmtSoles(f.envioSoles)}</td>
                    <td className="p-2 ux-money">{f.ingresoPendiente ? 'Pendiente' : fmtSoles(f.ventaSoles)}</td>
                    <td className="p-2 ux-money">{f.costoBase == null ? 'Pendiente' : fmtSoles(f.costoBase)}</td>
                    <td className="p-2 ux-money">{f.gananciaNeta == null ? 'Pendiente' : fmtSoles(f.gananciaNeta)}</td>
                    <td className="p-2">
                      {f.variasFechas ? 'Varias fechas' : f.fechaVenta ? formatDateLocal(f.fechaVenta) : '--'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex justify-end gap-2 mt-4">
          <button
            className="w-full sm:w-auto bg-gray-300 text-gray-800 px-5 py-2 rounded hover:bg-gray-400"
            onClick={onClose}
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
