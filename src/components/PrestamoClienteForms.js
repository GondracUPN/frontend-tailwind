import React, { useState } from 'react';
import api from '../api';
import { COBRO_BANCOS } from './CobroVentaForm';
import { localDateInputValue } from '../utils/dates';

const input = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600';
const cuentas = { efectivo: 'Efectivo', ...COBRO_BANCOS };
const validAmount = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 && Math.round(amount * 100) / 100 === amount ? amount : null;
};
const ownerQuery = (ownerUserId) => (ownerUserId ? `?userId=${ownerUserId}` : '');

const archiveClientLoan = (id) => api.patch(`/gastos/prestamos-cliente/${id}/archivar`, {});
/** Pide confirmación y envía el préstamo a la papelera de Servicios. Devuelve false si se cancela. */
export const deleteClientLoan = async (id) => {
  if (!window.confirm('¿Eliminar este préstamo y sus devoluciones? El saldo de la cuenta se ajustará. Podrás restaurarlo en Servicios durante 24 horas.')) return false;
  return api.del(`/gastos/prestamos-cliente/${id}`);
};

// Dinero que el usuario presta a alguien: sale del saldo del banco elegido.
export function NuevoPrestamoForm({ ownerUserId, onCancel, onSaved }) {
  const [persona, setPersona] = useState('');
  const [monto, setMonto] = useState('');
  const [banco, setBanco] = useState('efectivo');
  const [fecha, setFecha] = useState(localDateInputValue);
  const [notas, setNotas] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (event) => {
    event.preventDefault();
    setError('');
    const amount = validAmount(monto);
    if (!persona.trim()) return setError('Indica el nombre de la persona.');
    if (!amount) return setError('Ingresa un monto válido.');
    if (!fecha) return setError('Indica la fecha del préstamo.');
    setSaving(true);
    try {
      const loan = await api.post(`/gastos/prestamos-cliente${ownerQuery(ownerUserId)}`, {
        persona: persona.trim(), monto: amount, banco, fecha, ...(notas.trim() ? { notas: notas.trim() } : {}),
      });
      await onSaved?.(loan);
    } catch (err) {
      setError(err?.message || 'No se pudo guardar el préstamo.');
    } finally {
      setSaving(false);
    }
  };

  return <form onSubmit={save} className="mt-4 space-y-3 rounded-xl border border-slate-200 p-4" aria-label="Nuevo préstamo">
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="block text-sm">Nombre de la persona
        <input name="persona" autoComplete="off" maxLength={80} value={persona} onChange={(event) => setPersona(event.target.value)} className={input} />
      </label>
      <label className="block text-sm">Monto prestado (S/)
        <input name="monto" autoComplete="off" inputMode="decimal" type="number" min="0.01" step="0.01" value={monto} onChange={(event) => setMonto(event.target.value)} className={input} />
      </label>
      <label className="block text-sm">Cuenta de donde sale
        <select name="banco" value={banco} onChange={(event) => setBanco(event.target.value)} className={`${input} bg-white`}>
          {Object.entries(cuentas).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="block text-sm">Fecha del préstamo
        <input name="fecha" type="date" value={fecha} onChange={(event) => setFecha(event.target.value)} className={input} />
      </label>
    </div>
    <label className="block text-sm">Nota (opcional)
      <input name="notas" autoComplete="off" maxLength={500} value={notas} onChange={(event) => setNotas(event.target.value)} className={input} />
    </label>
    <p className="text-xs text-slate-500">El monto se descuenta del saldo de la cuenta elegida.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex justify-end gap-2">
      <button type="button" onClick={onCancel} className="rounded border border-slate-300 px-4 py-2 hover:bg-slate-50">Cancelar</button>
      <button type="submit" aria-busy={saving} disabled={saving} className="rounded bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">{saving ? 'Guardando…' : 'Guardar préstamo'}</button>
    </div>
  </form>;
}

function PrestamoPersonaForm({ debt, onSaved }) {
  const [persona, setPersona] = useState(debt.clienteNombre || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (event) => {
    event.preventDefault();
    if (saving) return;
    const nombre = persona.trim();
    if (!nombre) return setError('Indica el nombre de la persona.');
    setSaving(true);
    setError('');
    try {
      const updated = await api.patch(`/gastos/prestamos-cliente/${debt.loanId}/persona`, { persona: nombre });
      await onSaved(updated);
    } catch (err) {
      setError(err?.message || 'No se pudo guardar el nombre.');
    } finally {
      setSaving(false);
    }
  };

  return <form onSubmit={save} className="space-y-3" aria-label="Nombre del prestatario">
    <label className="block text-sm">A quién le prestaste
      <input value={persona} maxLength={80} onChange={(event) => setPersona(event.target.value)} className={input} />
    </label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex justify-end gap-2">
      <button type="submit" aria-busy={saving} disabled={saving} className="rounded bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Guardando…' : 'Guardar nombre'}</button>
    </div>
  </form>;
}

const loanMoney = (debt, value) => `${debt.moneda === 'USD' ? '$' : 'S/'} ${Number(value || 0).toFixed(2)}`;

export function DetallePrestamo({ debt, onChanged }) {
  const [editName, setEditName] = useState(!debt.clienteNombre);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const money = (value) => loanMoney(debt, value);

  const run = async (action, fallback) => {
    setSaving(true);
    setError('');
    try {
      const updated = await action();
      if (updated !== false) await onChanged?.(updated);
    } catch (err) {
      setError(err?.message || fallback);
    } finally {
      setSaving(false);
    }
  };

  return <div className="space-y-3">
    {editName ? <PrestamoPersonaForm debt={debt} onSaved={async (updated) => {
      await onChanged?.(updated);
      setEditName(false);
    }} /> : <button type="button" onClick={() => setEditName(true)} className="text-sm font-medium text-emerald-700 underline">Editar nombre</button>}
    {debt.history.some((payment) => payment.id) && <ul className="space-y-1 text-sm text-slate-700" aria-label="Devoluciones registradas">
      {debt.history.map((payment) => <li key={payment.id} className="flex items-center justify-between gap-3">
        <span>{payment.date}{payment.bank ? ` · ${cuentas[payment.bank] || payment.bank}` : ''}</span>
        <span className="flex items-center gap-2"><strong className="tabular-nums">{money(payment.amount)}</strong>
          <button type="button" disabled={saving} onClick={() => run(() => api.del(`/gastos/prestamos-cliente/devoluciones/${payment.id}`), 'No se pudo anular la devolución.')}
            aria-label={`Anular devolución de ${money(payment.amount)} del ${payment.date}`} className="text-xs font-medium text-red-700 hover:underline disabled:opacity-50">Anular</button></span>
      </li>)}
    </ul>}
    {saving && <p role="status" className="text-sm text-slate-600">Guardando…</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
      <p className="text-xs text-slate-500">Al quitarlo de D.Extra, el préstamo sigue en Gastos.</p>
      <div className="flex flex-wrap gap-2">
      <button type="button" disabled={saving} onClick={() => run(
        () => archiveClientLoan(debt.loanId), 'No se pudo quitar el préstamo de D.Extra.',
      )} className="rounded border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
        Quitar de D.Extra
      </button>
      <button type="button" disabled={saving} onClick={() => run(
        () => deleteClientLoan(debt.loanId), 'No se pudo eliminar el préstamo.',
      )} className="rounded border border-red-300 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">
        Eliminar préstamo
      </button>
      </div>
    </div>
  </div>;
}

export function ModalDevolucionPrestamo({ debt, onClose, onSaved }) {
  const [monto, setMonto] = useState('');
  const [fecha, setFecha] = useState(localDateInputValue);
  const [banco, setBanco] = useState(cuentas[debt.loanBank] ? debt.loanBank : 'efectivo');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const pending = loanMoney(debt, debt.pending);

  const save = async (event) => {
    event.preventDefault();
    if (saving) return;
    const amount = validAmount(monto);
    if (!amount) return setError('Ingresa un monto válido.');
    if (Math.round(amount * 100) > Math.round(debt.pending * 100)) return setError(`La devolución no puede superar ${pending}.`);
    if (!fecha) return setError('Indica la fecha de la devolución.');
    setError('');
    setSaving(true);
    let payment;
    try {
      payment = await api.post(`/gastos/prestamos-cliente/${debt.loanId}/devoluciones`, { monto: amount, banco, fecha });
    } catch (err) {
      setError(err?.message || 'No se pudo registrar la devolución.');
      setSaving(false);
      return;
    }
    onClose();
    await onSaved?.(payment);
  };

  return <div role="dialog" aria-modal="true" aria-label="Registrar devolución" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
    <form onSubmit={save} noValidate className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
      <div>
        <h2 className="text-xl font-semibold">Registrar devolución</h2>
        <p className="text-sm text-slate-600">{debt.title} · Pendiente {pending}</p>
      </div>
      <label className="block text-sm">Monto devuelto
        <input name="monto" autoFocus autoComplete="off" inputMode="decimal" type="number" min="0.01" max={debt.pending} step="0.01" value={monto} onChange={(event) => setMonto(event.target.value)} className={input} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm">Fecha de la devolución
          <input name="fecha" type="date" value={fecha} onChange={(event) => setFecha(event.target.value)} className={input} />
        </label>
        <label className="block text-sm">Cuenta donde entra
          <select name="banco" value={banco} onChange={(event) => setBanco(event.target.value)} className={`${input} bg-white`}>
            {Object.entries(cuentas).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={saving} onClick={onClose} className="rounded border border-slate-300 px-4 py-2 hover:bg-slate-50">Cancelar</button>
        <button type="submit" aria-busy={saving} disabled={saving} className="rounded bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">{saving ? 'Guardando…' : 'Registrar devolución'}</button>
      </div>
    </form>
  </div>;
}
