import React, { useState } from 'react';
import api from '../api';
import { COBRO_BANCOS } from './CobroVentaForm';
import { notifyGastosChanged } from '../utils/gastosSync';

const CUENTAS = { ...COBRO_BANCOS, efectivo: 'Efectivo' };
const input = 'mt-1 w-full rounded border bg-white px-3 py-2';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
const money = (currency, value) => `${currency === 'USD' ? '$' : 'S/'} ${Number(value).toFixed(2)}`;

/** Paga la próxima cuota de un préstamo bancario. `loans` solo trae préstamos con cuotas pendientes. */
export default function PagoPrestamoForm({ loans, userId, onCancel, onSaved }) {
  const [loanId, setLoanId] = useState('');
  const [banco, setBanco] = useState('bcp');
  const [fecha, setFecha] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const loan = loans.find(({ id }) => String(id) === loanId) ?? loans[0];
  const next = loan.upcoming[0];

  const save = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      await api.post(`/schedules/loans/${loan.id}/payments${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`, {
        dueDate: next.dueDate, paidDate: fecha, expectedAmount: next.amount, banco,
      });
      // La respuesta solo trae el id: el panel recarga gastos y préstamos.
      onSaved?.();
    } catch (err) {
      const message = err?.data?.message;
      setError(Array.isArray(message) ? message.join('. ') : message || 'No se pudo registrar el pago.');
      if (err?.status === 409) notifyGastosChanged({ action: 'prestamo', userId });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="mt-3 grid gap-3" aria-label="Pago de préstamo">
      <label className="text-sm">Préstamo a pagar
        <select className={input} value={String(loan.id)} onChange={(event) => setLoanId(event.target.value)} disabled={saving}>
          {loans.map(({ id, name }) => <option key={id} value={String(id)}>{name}</option>)}
        </select>
      </label>
      <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
        <div className="font-semibold text-gray-900">Cuota {loan.months - loan.upcoming.length + 1} de {loan.months}: {money(loan.currency, next.amount)}</div>
        <div className={next.dueDate < today() ? 'text-red-700' : 'text-gray-600'}>{next.dueDate < today() ? 'Venció' : 'Vence'} el {next.dueDate}</div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="text-sm">Fecha de pago
          <input type="date" className={input} value={fecha} max={today()} onChange={(event) => setFecha(event.target.value)} required disabled={saving} />
        </label>
        <label className="text-sm">Cuenta de donde sale
          <select className={input} value={banco} onChange={(event) => setBanco(event.target.value)} disabled={saving}>
            {Object.entries(CUENTAS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" className="rounded bg-gray-200 px-4 py-2 text-gray-800 hover:bg-gray-300" onClick={onCancel}>Cancelar</button>
        <button type="submit" aria-busy={saving} disabled={saving} className="rounded bg-emerald-600 px-5 py-2 text-white hover:bg-emerald-700 disabled:opacity-60">{saving ? 'Guardando...' : `Pagar ${money(loan.currency, next.amount)}`}</button>
      </div>
    </form>
  );
}
