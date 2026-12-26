import React, { useState } from 'react';
import api from '../api';
import useAccionEnCurso from '../hooks/useAccionEnCurso';
import { notifySalesChanged } from '../utils/salesSync';
import { costoEntrega, cuerpoEntrega, entregaGuardada, entregaValida } from '../utils/entrega';
import { formatDisplayMoney } from './ui/VisualUI';
import EntregaControl from './EntregaControl';
import ModalCloseButton from './ModalCloseButton';

export default function ModalEntregaVenta({ venta, nombre, onClose, onSaved }) {
  const { ejecutar, ocupado } = useAccionEnCurso();
  const [entrega, setEntrega] = useState(() => entregaGuardada(venta));
  const [error, setError] = useState('');
  const cobrada = Number(venta.entregaCobrada || 0);
  const guardar = async () => {
    if (!entregaValida(entrega)) { setError('Ingresa cuánto costó el taxi.'); return; }
    try {
      await api.patch(`/ventas/${venta.id}/delivery`, cuerpoEntrega(entrega));
      notifySalesChanged({ source: 'delivery', action: 'delivery', productoId: venta.productoId });
      onSaved();
    } catch (err) {
      setError(err?.message || 'No se pudo guardar el delivery.');
    }
  };
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
    <div role="dialog" aria-modal="true" aria-label="Delivery de la venta" className="relative w-full max-w-md rounded-xl bg-white p-6 shadow-lg">
      <ModalCloseButton onClick={onClose} />
      <h2 className="mb-1 pr-10 text-xl font-semibold">Delivery de la venta</h2>
      <p className="mb-4 text-sm text-slate-600">{nombre}</p>
      <EntregaControl etiqueta="la entrega" value={entrega} onChange={(value) => { setEntrega(value); setError(''); }} disabled={ocupado('guardar')} />
      <p className="mt-3 text-sm text-slate-700">
        Cobrado al cliente {formatDisplayMoney(cobrada)}
        {entrega.medio && entregaValida(entrega) && ` · Diferencia ${formatDisplayMoney(cobrada - costoEntrega(entrega))}`}
      </p>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" className="rounded bg-gray-200 px-4 py-2" onClick={onClose} disabled={ocupado('guardar')}>Cancelar</button>
        <button type="button" className="rounded bg-emerald-700 px-4 py-2 text-white disabled:opacity-50" onClick={() => ejecutar('guardar', guardar)}
          disabled={ocupado('guardar')} aria-busy={ocupado('guardar')}>{ocupado('guardar') ? 'Guardando…' : 'Guardar delivery'}</button>
      </div>
    </div>
  </div>;
}
