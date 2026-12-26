import React, { useState } from 'react';
import api from '../api';
import { localDateInputValue } from '../utils/dates';

const inputClass = 'mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2';

export default function ModalDeudaManual({ debt, ownerUserId, onClose, onSaved }) {
  const [monto, setMonto] = useState('');
  const [moneda, setMoneda] = useState(debt?.moneda ?? 'PEN');
  const [fecha, setFecha] = useState(localDateInputValue);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const title = debt ? 'Registrar pago de deuda' : 'Añadir deuda';
  const symbol = moneda === 'USD' ? '$' : 'S/';

  const save = async (event) => {
    event.preventDefault();
    if (saving) return;
    const amount = Number(monto);
    if (!Number.isFinite(amount) || amount < 0.01 || amount > 9999999 || Math.round(amount * 100) / 100 !== amount) {
      setError('Ingresa un monto válido con hasta dos decimales.');
      return;
    }
    if (debt && amount > debt.pending) {
      setError(`El pago no puede superar ${symbol} ${debt.pending.toFixed(2)}.`);
      return;
    }
    if (!fecha || (debt && fecha < debt.startedAt)) {
      setError(debt ? 'Elige una fecha igual o posterior a la de la deuda.' : 'Indica la fecha de la deuda.');
      return;
    }
    const ownerQuery = ownerUserId ? `?userId=${encodeURIComponent(ownerUserId)}` : '';
    const path = debt ? `/gastos/deudas/${debt.manualDebtId}/pagos` : `/gastos/deudas${ownerQuery}`;
    setError('');
    setSaving(true);
    let saved;
    try {
      saved = await api.post(path, debt ? { monto: amount, fecha } : { monto: amount, fecha, moneda });
    } catch (err) {
      setError(err?.message || 'No se pudo guardar.');
      setSaving(false);
      return;
    }
    onClose();
    await onSaved?.(saved);
  };

  return <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
    <form onSubmit={save} noValidate className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
      <h2 className="text-xl font-semibold">{title}</h2>
      {debt && <p className="text-sm text-slate-600">{debt.title} · Pendiente {symbol} {debt.pending.toFixed(2)}</p>}
      {!debt && <label className="block text-sm">Moneda
        <select className={inputClass} value={moneda} onChange={(event) => setMoneda(event.target.value)}>
          <option value="PEN">Soles (S/)</option>
          <option value="USD">Dólares ($)</option>
        </select>
      </label>}
      <label className="block text-sm">{debt ? 'Monto pagado' : 'Monto de la deuda'} ({symbol})
        <input autoFocus type="number" inputMode="decimal" min="0.01" max={debt?.pending ?? 9999999} step="0.01"
          className={inputClass} value={monto} onChange={(event) => setMonto(event.target.value)} />
      </label>
      <label className="block text-sm">{debt ? 'Fecha del pago' : 'Fecha de la deuda'}
        <input type="date" min={debt?.startedAt} className={inputClass} value={fecha} onChange={(event) => setFecha(event.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button disabled={saving} type="button" onClick={onClose} className="rounded border px-4 py-2">Cancelar</button>
        <button aria-busy={saving} disabled={saving} type="submit" className="rounded bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-60">
          {saving ? 'Guardando…' : debt ? 'Registrar pago' : 'Guardar deuda'}
        </button>
      </div>
    </form>
  </div>;
}
