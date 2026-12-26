import React, { useEffect } from 'react';
import { btnCls, fecha } from './ui';

const ETAPAS = ['Comprado', 'Camino a Eshopex', 'En Eshopex', 'En Lima', 'Entregado al cliente'];
const POR_TRACKING = { comprado_en_camino: 1, en_eshopex: 2, recogido: 3 };

/** Recorrido del pedido: tracking hasta Lima y entrega marcada a mano al cliente. */
export function etapaPedido(row) {
  if (row.entregado) return 4;
  if (String(row.estadoPedido || '').startsWith('recogido') || row.estadoPedido === 'cancelado_entregado') return 3;
  if (!row.trackingEstado && String(row.codigoProducto || '').startsWith('ACC-')) return 3; // accesorio del stock de Lima
  return POR_TRACKING[row.trackingEstado] ?? 0;
}

export function EtapaPedido({ row }) {
  const etapa = etapaPedido(row);
  return <div className="whitespace-nowrap">
    <span className={`text-xs font-medium ${etapa === 4 ? 'text-emerald-700' : 'text-slate-700'}`}>{ETAPAS[etapa]}</span>
    {row.entregado && row.fechaEntrega && <span className="ml-1 text-xs text-gray-500">{fecha(row.fechaEntrega)}</span>}
    <span className="mt-1 flex gap-0.5" aria-hidden="true">{ETAPAS.map((nombre, i) =>
      <span key={nombre} title={nombre} className={`h-1.5 w-5 rounded-full ${i <= etapa ? (etapa === 4 ? 'bg-emerald-500' : 'bg-sky-500') : 'bg-slate-200'}`} />)}</span>
  </div>;
}

export function AccionesPedido({ row, ocupado, onEntrega, onPagar }) {
  const nombre = row.codigoProducto || row.producto;
  const marcable = row.ventaId || row.adelantoId;
  const boton = `${btnCls} whitespace-nowrap`;
  return <div className="flex flex-wrap gap-1.5">
    {marcable && <button type="button" className={boton} disabled={ocupado} aria-busy={ocupado} aria-label={`${row.entregado ? 'Marcar no entregado' : 'Marcar entregado'} ${nombre}`}
      onClick={() => onEntrega(row, !row.entregado)}>{ocupado ? 'Guardando…' : row.entregado ? 'No entregado' : 'Marcar entregado'}</button>}
    {row.estadoPago !== 'pagado' && <button type="button" className={boton} disabled={ocupado} aria-label={`${marcable ? 'Registrar pago' : 'Registrar adelanto'} ${nombre}`}
      onClick={() => onPagar(row)}>{marcable ? 'Registrar pago' : 'Registrar adelanto'}</button>}
  </div>;
}

export function DialogoPedido({ titulo, onClose, children }) {
  useEffect(() => {
    const tecla = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [onClose]);
  return <div role="dialog" aria-modal="true" aria-label={titulo} className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
    <div className="max-h-[90vh] w-full max-w-3xl space-y-3 overflow-auto rounded-xl bg-white p-5">
      <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">{titulo}</h2>
        <button type="button" className={btnCls} onClick={onClose}>Cerrar</button></div>
      {children}
    </div>
  </div>;
}
