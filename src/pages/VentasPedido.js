import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { recargarAlEstarVisible } from '../utils/vistaActiva';
import { FiFileText } from 'react-icons/fi';
import SaldosClientesPedido from '../components/finanzas/SaldosClientesPedido';
import ProductosPedidoPendientes from '../components/finanzas/ProductosPedidoPendientes';
import PagosVenta from '../components/finanzas/PagosVenta';
import PanelVentaCuotas from '../components/ventas/PanelVentaCuotas';
import ModalAdelantoCreate from '../components/ModalAdelantoCreate';
import useAccionEnCurso from '../hooks/useAccionEnCurso';
import { AccionesPedido, DialogoPedido, EtapaPedido, etapaPedido } from '../components/finanzas/AccionesPedido';
import { ErrorBox, money } from '../components/finanzas/ui';
import { limpiarError, sesionFinanciera } from '../services/finanzas';
import api from '../api';
import { getPedidoSalesSummary, invalidateAnalyticsCache } from '../services/analytics';

const ModalFacu = React.lazy(() => import('../components/ModalFacu'));

const fecha = value => {
  const dia = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(dia) ? dia.split('-').reverse().join('/') : '-';
};


const Currency = ({v}) => <>{money(v)}</>;
const Percent = ({v}) => <>{Number(v || 0).toFixed(2)}%</>;
const fmtDate = fecha;
const fmtSolesLocal = money;
const nombresDeMes = new Intl.DateTimeFormat('es-PE', { month: 'long', timeZone: 'UTC' });
const meses = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1).padStart(2, '0'),
  label: nombresDeMes.format(new Date(Date.UTC(2000, i, 1))),
}));
const totalesEnCero = {
  productos: 0, compras: 0, unidadesVendidas: 0, totalVendido: 0, pagados: 0, pendientes: 0,
  ventaTotal: 0, adelantos: 0, saldo: 0, costo: 0, ganancia: 0,
};
function Card({title,value,sub}) { return <div className="rounded-xl border bg-white p-4 shadow-sm"><div className="text-sm text-gray-500">{title}</div><div className="text-2xl font-semibold mt-1">{value}</div><div className="text-xs text-gray-500 mt-1">{sub}</div></div>; }

export default function VentasPedido({ setVista }) {
  const [revision, setRevision] = useState(null);
  // Última carga del servidor: marcar una entrega no cambia saldos, así que no los vuelve a pedir.
  const [cargada, setCargada] = useState(null);
  const [mes, setMes] = useState('');
  const [anio, setAnio] = useState('');
  const [clienteFiltro, setClienteFiltro] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [accion, setAccion] = useState(null);
  const { ejecutar, ocupado } = useAccionEnCurso();
  const [errorAccion, setErrorAccion] = useState('');
  const esAdmin = sesionFinanciera().esAdmin;
  const solicitud = useRef({ version: 0, enCurso: false });
  const cargar = useCallback(async () => {
    const actual = ++solicitud.current.version;
    solicitud.current.enCurso = true;
    setLoading(true);
    try {
      invalidateAnalyticsCache();
      const data = await getPedidoSalesSummary();
      if (actual !== solicitud.current.version) return;
      setRevision(data);
      setCargada(data);
      setError('');
    } catch (e) { if (actual === solicitud.current.version) setError(e.message || 'No se pudieron cargar los pedidos.'); }
    finally { if (actual === solicitud.current.version) { solicitud.current.enCurso = false; setLoading(false); } }
  }, []);
  useEffect(() => {
    const control = solicitud.current;
    cargar();
    const avisar = recargarAlEstarVisible('ventasPedido', () => cargar(), { alAbrir: true });
    window.addEventListener('ventas-updated', avisar);
    window.addEventListener('productos-updated', avisar);
    return () => {
      control.version++;
      avisar.cancelar();
      window.removeEventListener('ventas-updated', avisar);
      window.removeEventListener('productos-updated', avisar);
    };
  }, [cargar]);
  const pedidoData = revision, pedidoLoading = loading, pedidoError = error, loadPedido = cargar;
 const anios = useMemo(() => [...new Set((pedidoData?.rows || []).map((row) => String(row.fecha || '').slice(0, 4))
  .filter((value) => /^\d{4}$/.test(value)))].sort((a, b) => Number(b) - Number(a)), [pedidoData]);
 const pedidoResumen = useMemo(() => {
 const rowsAll = Array.isArray(pedidoData?.rows) ? pedidoData.rows : [];
 const inRange = (row) => {
 const fecha = String(row?.fecha || '');
 return (!mes || fecha.slice(5, 7) === mes) && (!anio || fecha.slice(0, 4) === anio);
 };
 const rows = rowsAll.filter(inRange);
 const totals = { ...totalesEnCero };
 const byClient = new Map();
 rows.forEach((row) => {
 const cliente = row.cliente || 'Sin cliente';
 const current = byClient.get(cliente) || { cliente, ...totalesEnCero };
 const add = (target) => {
 target.productos += 1;
 if (row.ventaId && row.estadoComercial !== 'reservada') {
   target.compras += 1;
   target.unidadesVendidas += Number(row.cantidad ?? 1);
   target.totalVendido += Number(row.montoVenta || 0);
 }
 target.pagados += row.estadoPago === 'pagado' ? 1 : 0;
 target.pendientes += row.estadoPago === 'pagado' ? 0 : 1;
 target.ventaTotal += Number(row.montoVenta || 0);
 target.adelantos += Number(row.montoAdelanto || 0);
 target.saldo += Number(row.saldo || 0);
 target.costo += Number(row.costo || 0);
 target.ganancia += Number(row.ganancia || 0);
 };
 add(current);
 add(totals);
 byClient.set(cliente, current);
 });
 const finalize = (item) => {
 const ventaTotal = Number(item.ventaTotal || 0);
 const costo = Number(item.costo || 0);
 const ganancia = Number(item.ganancia || 0);
 return {
 ...item,
 ventaTotal,
 costo,
 ganancia,
 utilidadPct: ventaTotal ? (ganancia / ventaTotal) * 100 : 0,
 markupPct: costo ? (ganancia / costo) * 100 : 0,
 };
 };
 return {
 totals: finalize(clienteFiltro ? (byClient.get(clienteFiltro) || totalesEnCero) : totals),
 clients: Array.from(byClient.values()).map(finalize).sort((a, b) => b.totalVendido - a.totalVendido),
 rows: clienteFiltro ? rows.filter((row) => row.cliente === clienteFiltro) : rows,
 };
 }, [mes, anio, clienteFiltro, pedidoData]);
 const pedidoVendidosRows = useMemo(
 () => (pedidoResumen.rows || []).filter((row) => row.estadoPago === 'pagado'),
 [pedidoResumen.rows],
 );
 const pedidoCaminoRows = useMemo(
 () => (pedidoResumen.rows || []).filter((row) => row.estadoPago !== 'pagado'),
 [pedidoResumen.rows],
 );
 const renderPedidoMoney = (row, field) =>
 row.estadoPago === 'sin_pago' && !row.ventaId ? '-' : <Currency v={row?.[field]} />;
 const renderPedidoEstado = (row) => {
 if (row.estadoPago === 'pagado') return { label: 'Pagado', cls: 'bg-emerald-100 text-emerald-700' };
 if (row.estadoPago === 'adelanto') return { label: 'Pagó una parte', cls: 'bg-amber-100 text-amber-700' };
 return { label: 'Sin pago', cls: 'bg-red-100 text-red-700' };
 };
 const pedidosSinReembolso = useMemo(
 () => pedidoResumen.rows.filter(row => !row.tieneReembolso),
 [pedidoResumen.rows],
 );
 const pedidoPorEntregarRows = useMemo(
 () => pedidosSinReembolso.filter(row => row.entregado === false && etapaPedido(row) === 3), // En Lima
 [pedidosSinReembolso],
 );
 const cerrarAccion = useCallback(() => setAccion(null), []);
 const marcarEntrega = async (row, entregado) => {
 setErrorAccion('');
 try {
 const marca = await api.patch('/ventas/a-pedido/entrega', { ...(row.ventaId ? { ventaId: row.ventaId } : { adelantoId: row.adelantoId }), entregado });
 invalidateAnalyticsCache();
 // Una carga ya en curso traería el estado anterior: en ese caso se vuelve a pedir.
 if (solicitud.current.enCurso) cargar();
 setRevision((current) => current && ({ ...current, rows: (current.rows || []).map((item) =>
 (row.ventaId ? item.ventaId === row.ventaId : !item.ventaId && item.adelantoId === row.adelantoId)
 ? { ...item, entregado, fechaEntrega: marca?.fechaEntrega ?? null } : item) }));
 } catch (e) { setErrorAccion(limpiarError(e)); }
 };
 const renderAcciones = (row) => esAdmin ? <AccionesPedido row={row} ocupado={ocupado(row.id)} onEntrega={(r, entregado) => ejecutar(r.id, () => marcarEntrega(r, entregado))}
 onPagar={(r) => setAccion({ tipo: 'pago', row: r })} /> : null;
 const tablaProps = { loading: pedidoLoading, fmtDate, renderEstado: renderPedidoEstado, renderMoney: renderPedidoMoney,
 renderEtapa: (row) => <EtapaPedido row={row} />, etapaDe: etapaPedido, renderAcciones };

 return <main className="min-h-screen bg-gray-50 p-4 sm:p-6"><div className="mx-auto max-w-7xl">
<div className="mb-4 flex flex-wrap items-center gap-3">
  <label className="text-sm">Mes<select className="ml-2 rounded border bg-white p-2" value={mes} onChange={(event) => { setMes(event.target.value); setClienteFiltro(''); }}>
    <option value="">Todos los meses</option>{meses.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
  </select></label>
  <label className="text-sm">Año<select className="ml-2 rounded border bg-white p-2" value={anio} onChange={(event) => { setAnio(event.target.value); setClienteFiltro(''); }}>
    <option value="">Todos los años</option>{anios.map((value) => <option key={value}>{value}</option>)}
  </select></label>
  <button type="button" className="rounded border bg-white px-3 py-2 text-sm disabled:opacity-50" disabled={!mes && !anio && !clienteFiltro}
    onClick={() => { setMes(''); setAnio(''); setClienteFiltro(''); }}>Limpiar filtros</button>
</div>
 <div className="space-y-6 mb-8">
 <SaldosClientesPedido revision={cargada} onComprar={setVista ? () => setVista('inventario') : undefined} />
 <div className="bg-white rounded-xl border shadow-sm p-5">
 <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
 <div>
 <h2 className="text-lg font-semibold">Ventas a pedido</h2>
 <div className="text-sm text-gray-500">{clienteFiltro || 'Todos los clientes'} · {pedidoResumen.totals.compras} {pedidoResumen.totals.compras === 1 ? 'compra' : 'compras'} · {pedidoResumen.totals.unidadesVendidas} {pedidoResumen.totals.unidadesVendidas === 1 ? 'unidad vendida' : 'unidades vendidas'}</div>
 </div>
 <div className="flex flex-wrap items-center gap-2">
 <button type="button" onClick={() => setAccion({ tipo: 'factura' })} disabled={pedidoLoading || !pedidosSinReembolso.length}
 className="inline-flex whitespace-nowrap items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-60">
 <FiFileText /> Factura US
 </button>
 <button
 className="px-3 py-1.5 rounded border text-sm bg-white hover:bg-gray-50 disabled:opacity-60"
 onClick={loadPedido}
 disabled={pedidoLoading}
 >
 {pedidoLoading ? 'Actualizando...' : 'Actualizar'}
 </button>
 </div>
 {accion?.tipo === 'factura' && <React.Suspense fallback={<span>Cargando factura…</span>}>
 <ModalFacu pedidoRows={pedidosSinReembolso} onClose={() => setAccion(null)} />
 </React.Suspense>}
 </div>

 {pedidoError ? <div className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{pedidoError}</div> : null}

 <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
 <Card
 title="Productos"
 value={pedidoResumen.totals.productos}
 sub={`${pedidoResumen.totals.pagados} cancelados - ${pedidoResumen.totals.pendientes} pendientes`}
 />
 <Card
 title="Vendido"
 value={<Currency v={pedidoResumen.totals.totalVendido} />}
 sub={`Adelantos: ${fmtSolesLocal(pedidoResumen.totals.adelantos)} - Saldo: ${fmtSolesLocal(pedidoResumen.totals.saldo)}`}
 />
 <Card
 title="Ganancia"
 value={<Currency v={pedidoResumen.totals.ganancia} />}
 sub={`Utilidad: ${pedidoResumen.totals.utilidadPct.toFixed(2)}%`}
 />
 <Card
 title="Markup"
 value={<Percent v={pedidoResumen.totals.markupPct} />}
 sub={`Costo: ${fmtSolesLocal(pedidoResumen.totals.costo)}`}
 />
 </div>
 </div>

 <div className="bg-white rounded-xl border shadow-sm p-5">
 <div className="mb-3 flex items-center justify-between gap-3">
   <h3 className="text-base font-semibold">Clientes</h3>
   {clienteFiltro && <button type="button" onClick={() => setClienteFiltro('')} className="rounded border px-3 py-1.5 text-sm">Todos los clientes</button>}
 </div>
 <div className="overflow-x-auto">
 <table className="min-w-full text-sm">
 <thead>
 <tr className="text-left text-gray-500 border-b">
 <th className="py-2 pr-4">Cliente</th>
 <th className="py-2 pr-4">Compras</th>
 <th className="py-2 pr-4">Unidades vendidas</th>
 <th className="py-2 pr-4">Productos</th>
 <th className="py-2 pr-4">Vendido</th>
 <th className="py-2 pr-4">Adelantos</th>
 <th className="py-2 pr-4">Saldo</th>
 <th className="py-2 pr-4">Ganancia</th>
 <th className="py-2 pr-4">Utilidad</th>
 <th className="py-2 pr-4">Markup</th>
 </tr>
 </thead>
 <tbody>
 {pedidoResumen.clients.length ? pedidoResumen.clients.map((client) => (
 <tr key={client.cliente} className="border-b last:border-b-0">
 <td className="py-2 pr-4"><button type="button" onClick={() => setClienteFiltro((actual) => actual === client.cliente ? '' : client.cliente)}
   aria-pressed={clienteFiltro === client.cliente} className={`rounded-full px-3 py-1 font-medium ${clienteFiltro === client.cliente ? 'bg-slate-900 text-white' : 'bg-slate-100 hover:bg-slate-200'}`}>{client.cliente}</button></td>
 <td className="py-2 pr-4">{client.compras}</td>
 <td className="py-2 pr-4">{client.unidadesVendidas}</td>
 <td className="py-2 pr-4">{client.productos} <span className="text-xs text-gray-500">({client.pagados} pagados, {client.pendientes} pendientes)</span></td>
 <td className="py-2 pr-4"><Currency v={client.totalVendido} /></td>
 <td className="py-2 pr-4"><Currency v={client.adelantos} /></td>
 <td className="py-2 pr-4"><Currency v={client.saldo} /></td>
 <td className="py-2 pr-4"><Currency v={client.ganancia} /></td>
 <td className="py-2 pr-4"><Percent v={client.utilidadPct} /></td>
 <td className="py-2 pr-4"><Percent v={client.markupPct} /></td>
 </tr>
 )) : (
 <tr>
 <td className="py-3 text-gray-500" colSpan={10}>{pedidoLoading ? 'Cargando ventas a pedido...' : 'No hay ventas a pedido en este período.'}</td>
 </tr>
 )}
 </tbody>
 </table>
 </div>
 </div>

 <ErrorBox error={errorAccion} />
 <div className="grid grid-cols-1 gap-6">
 <div className="bg-white rounded-xl border shadow-sm p-5">
 <h3 className="text-base font-semibold mb-3">Faltan entregar al cliente ({pedidoPorEntregarRows.length})</h3>
 <ProductosPedidoPendientes rows={pedidoPorEntregarRows} soloDeuda={false} etiqueta="Pedidos por entregar" vacio="No hay pedidos en Lima pendientes de entrega en este rango." {...tablaProps} />
 </div>

 <div className="bg-white rounded-xl border shadow-sm p-5">
 <h3 className="text-base font-semibold mb-3">Productos faltos de pago</h3>
 <ProductosPedidoPendientes rows={pedidoCaminoRows} {...tablaProps} />
 </div>

 <div className="bg-white rounded-xl border shadow-sm p-5">
 <h3 className="text-base font-semibold mb-3">Productos pagados</h3>
 <div className="overflow-x-auto">
 <table className="min-w-full text-sm">
 <thead>
 <tr className="text-left text-gray-500 border-b">
 <th className="py-2 pr-4">Fecha</th>
 <th className="py-2 pr-4">Cliente</th>
 <th className="py-2 pr-4">SKU</th>
 <th className="py-2 pr-4">Producto</th>
 <th className="py-2 pr-4">Unidades</th>
 <th className="py-2 pr-4">Pago</th>
 <th className="py-2 pr-4">Envío</th>
 <th className="py-2 pr-4">Venta</th>
 <th className="py-2 pr-4">Adelanto</th>
 <th className="py-2 pr-4">Saldo</th>
 <th className="py-2 pr-4">Ganancia</th>
 <th className="py-2 pr-4">Porcentaje</th>
 <th className="py-2 pr-4">Acciones</th>
 </tr>
 </thead>
 <tbody>
 {pedidoVendidosRows.length ? pedidoVendidosRows.map((row) => {
 const estado = renderPedidoEstado(row);
 return (
 <tr key={row.id} className="border-b last:border-b-0">
 <td className="py-2 pr-4 whitespace-nowrap">{fmtDate(row.fecha)}</td>
 <td className="py-2 pr-4 font-medium">{row.cliente}</td>
 <td className="py-2 pr-4 whitespace-nowrap">
   {row.codigoProducto || (row.productoId ? `MS-${row.productoId}` : '-')}
   {row.codigosAccesorios?.map((sku) => <div key={sku} className="text-xs text-gray-500">{sku}</div>)}
 </td>
 <td className="py-2 pr-4">{row.producto || '-'}</td>
 <td className="py-2 pr-4">{row.cantidad ?? 1}</td>
 <td className="py-2 pr-4">
 <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${estado.cls}`}>
 {estado.label}
 </span>
 </td>
 <td className="py-2 pr-4"><EtapaPedido row={row} /></td>
 <td className="py-2 pr-4"><Currency v={row.montoVenta} /></td>
 <td className="py-2 pr-4"><Currency v={row.montoAdelanto} /></td>
 <td className="py-2 pr-4"><Currency v={row.saldo} /></td>
 <td className="py-2 pr-4"><Currency v={row.ganancia} /></td>
 <td className="py-2 pr-4"><Percent v={row.markupPct} /></td>
 <td className="py-2 pr-4">{renderAcciones(row)}</td>
 </tr>
 );
 }) : (
 <tr>
 <td className="py-3 text-gray-500" colSpan={13}>{pedidoLoading ? 'Cargando vendidos...' : 'No hay productos pagados en este período.'}</td>
 </tr>
 )}
 </tbody>
 </table>
 </div>
 </div>
 </div>
 </div>
 {accion?.tipo === 'pago' && accion.row.ventaId && <DialogoPedido titulo={`Pago · ${accion.row.codigoProducto} · ${accion.row.cliente}`} onClose={cerrarAccion}>
 <p className="text-sm text-gray-500">Puedes cambiar el importe para registrar solo una parte; el resto queda como deuda.</p>
 <PagosVenta ventaId={accion.row.ventaId} compact iniciarPago onChanged={cargar} />
 </DialogoPedido>}
 {accion?.tipo === 'pago' && !accion.row.ventaId && accion.row.adelantoId && <PanelVentaCuotas adelantoId={accion.row.adelantoId} iniciarPago onClose={cerrarAccion} onChanged={cargar} />}
 {accion?.tipo === 'pago' && !accion.row.ventaId && !accion.row.adelantoId && <ModalAdelantoCreate producto={{ id: accion.row.productoId }} onClose={cerrarAccion} onSaved={cerrarAccion} />}
</div></main>;
}
