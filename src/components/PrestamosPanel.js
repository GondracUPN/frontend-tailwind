import React, { useId, useState } from 'react';
import { FiArrowDown, FiArrowUp } from 'react-icons/fi';
import api from '../api';
import { nuevaClave } from '../services/finanzas';
import { notifyGastosChanged } from '../utils/gastosSync';
import { setStoredValue } from '../utils/storageEvents';

const inputClass = 'mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm';
const secondaryButton = 'rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50';
const primaryButton = 'rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const money = (currency, value) => `${currency === 'USD' ? '$' : 'S/'} ${Number(value).toLocaleString('es-PE', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
})}`;

function newLoan() {
  const date = today();
  const [year, month] = date.split('-').map(Number);
  const nextMonth = Number(date.slice(8)) < 28 ? date.slice(0, 7) : new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
  return { name: '', currency: 'PEN', principal: '', tea: '', months: '', customPayment: '', day: 28, nextMonth, requestKey: nuevaClave() };
}

function LoanForm({ loan, busy, onCancel, onSave }) {
  const [form, setForm] = useState(() => loan ? {
    name: loan.name, currency: loan.currency, principal: loan.principal, tea: loan.tea,
    months: loan.months, customPayment: loan.customPayment ?? '', day: loan.day, nextMonth: loan.nextMonth,
  } : newLoan());
  const field = (name) => ({ value: form[name], onChange: (event) => setForm((value) => ({ ...value, [name]: event.target.value })) });
  const principal = Number(form.principal);
  const months = Number(form.months);
  const rate = Math.expm1(Math.log1p(Number(form.tea) / 100) / 12);
  const estimate = rate ? principal * rate / -Math.expm1(-months * Math.log1p(rate)) : principal / months;

  const submit = (event) => {
    event.preventDefault();
    onSave({ ...form, principal, months, tea: Number(form.tea), day: Number(form.day),
      customPayment: form.customPayment === '' ? null : Number(form.customPayment) });
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
      <h4 className="mb-3 font-semibold text-gray-900">{loan ? 'Editar préstamo' : 'Nuevo préstamo'}</h4>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-medium">Nombre
          <input className={inputClass} required maxLength={100} placeholder="Banco o referencia" {...field('name')} />
        </label>
        <label className="text-sm font-medium">Moneda
          <select className={inputClass} disabled={Boolean(loan?.payments.length)} {...field('currency')}>
            <option value="PEN">Soles</option><option value="USD">Dólares</option>
          </select>
        </label>
        <label className="text-sm font-medium">Monto pedido
          <input className={inputClass} type="number" step="0.01" min="0.01" max="99999999.99" required {...field('principal')} />
        </label>
        <label className="text-sm font-medium">TEA (%)
          <input className={inputClass} type="number" step="0.0001" min="0" max="10000" required {...field('tea')} />
        </label>
        <label className="text-sm font-medium">Número total de cuotas
          <input className={inputClass} type="number" step="1" min={Math.max(1, loan?.payments.length ?? 0)} max="360" required {...field('months')} />
        </label>
        <label className="text-sm font-medium">Cuota pactada (opcional)
          <input className={inputClass} type="number" step="0.01" min="0.01" max="99999999.99" placeholder="Calcular con TEA" {...field('customPayment')} />
        </label>
        <label className="text-sm font-medium">Día de pago mensual
          <input className={inputClass} type="number" step="1" min="1" max="31" required {...field('day')} />
        </label>
        <label className="text-sm font-medium">Mes de {loan ? 'la próxima' : 'la primera'} cuota
          <input className={inputClass} type="month" required {...field('nextMonth')} />
        </label>
      </fieldset>
      {form.customPayment === '' && form.tea !== '' && principal > 0 && months > 0 && Number.isFinite(estimate) && (
        <p className="mt-3 text-sm text-gray-700">Cuota estimada {money(form.currency, estimate)} al mes, antes de seguros y comisiones.</p>
      )}
      <p className="mt-2 text-sm text-gray-600">{loan ? 'Si corriges el monto pedido, se ajustará la diferencia en efectivo.' : 'Al guardar, el monto pedido se suma al efectivo.'}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className={primaryButton} aria-busy={busy} disabled={busy}>{busy ? 'Guardando…' : 'Guardar préstamo'}</button>
        <button className={secondaryButton} type="button" disabled={busy} onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

function LoanCard({ loan, busy, paying, onEdit, onStartPayment, onCancel, onPay, moveEarlier, moveLater }) {
  const next = loan.upcoming[0];
  const date = today();
  const remainingAmount = loan.upcoming.reduce((sum, row) => sum + row.amount, 0);

  return (
    <article className="min-w-0 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="break-words font-semibold text-gray-900">{loan.name}</h4>
          <p className="mt-1 text-xl font-semibold text-gray-900">{money(loan.currency, loan.principal)}</p>
          <p className="text-xs text-gray-500">Monto pedido · TEA {loan.tea}%</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(moveEarlier || moveLater) && (
            <div className="flex gap-1" role="group" aria-label={`Orden de ${loan.name}`}>
              <button type="button" className={secondaryButton} disabled={!moveEarlier || busy}
                aria-label={`Mover ${loan.name} a la posición anterior`} title="Mover a la posición anterior" onClick={moveEarlier}>
                <FiArrowUp aria-hidden="true" />
              </button>
              <button type="button" className={secondaryButton} disabled={!moveLater || busy}
                aria-label={`Mover ${loan.name} a la posición siguiente`} title="Mover a la posición siguiente" onClick={moveLater}>
                <FiArrowDown aria-hidden="true" />
              </button>
            </div>
          )}
          <button type="button" className={secondaryButton} disabled={busy} onClick={onEdit}>Editar préstamo</button>
        </div>
      </div>
      <dl className="my-3 grid grid-cols-2 gap-3 border-y border-gray-100 py-3 text-sm">
        <div>
          <dt className="text-gray-500">{next ? 'Próxima cuota' : 'Estado'}</dt>
          <dd className="font-semibold text-gray-900">{next ? money(loan.currency, next.amount) : 'Completado'}</dd>
          {next && <dd className={next.dueDate < date ? 'text-xs font-medium text-red-700' : 'text-xs text-gray-600'}>
            {next.dueDate < date ? 'Vencida · ' : next.dueDate === date ? 'Vence hoy · ' : ''}{next.dueDate}
          </dd>}
        </div>
        <div>
          <dt className="text-gray-500">Total pendiente en cuotas</dt>
          <dd className="font-semibold text-gray-900">{money(loan.currency, remainingAmount)}</dd>
          <dd className="text-xs text-gray-600">{loan.payments.length} de {loan.months} registradas · día {loan.day}</dd>
        </div>
      </dl>

      {next && (paying ? (
        <form className="mb-3 flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          onPay(next, new FormData(event.currentTarget).get('paidDate'));
        }}>
          <label className="text-sm font-medium">Fecha del pago
            <input className={inputClass} type="date" name="paidDate" defaultValue={date} max={date} required disabled={busy} />
          </label>
          <button className={primaryButton} disabled={busy}>Confirmar {money(loan.currency, next.amount)}</button>
          <button className={secondaryButton} type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
        </form>
      ) : <button className={`${primaryButton} mb-3`} type="button" disabled={busy} onClick={onStartPayment}>Registrar pago</button>)}

      <details className="rounded-lg bg-gray-50 px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium text-gray-800">Cronograma mensual</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="text-gray-500"><th scope="col" className="py-1">Cuota</th><th scope="col">Monto</th><th scope="col">Estado</th></tr></thead>
            <tbody>
              {loan.payments.map((row) => <tr key={row.id} className="border-t border-gray-200">
                <td className="py-1.5">{row.period}</td><td>{money(loan.currency, row.amount)}</td><td>Registrada {row.paidDate}</td>
              </tr>)}
              {loan.upcoming.map((row) => <tr key={row.dueDate} className="border-t border-gray-200">
                <td className="py-1.5">{row.dueDate}</td><td>{money(loan.currency, row.amount)}</td>
                <td>{row.dueDate < date ? 'Vencida' : 'Pendiente'}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </details>
    </article>
  );
}

export default function PrestamosPanel({ userId, isAdmin, loans }) {
  const orderKey = `gastos:prestamos-orden:${userId}`;
  const [cardOrder, setCardOrder] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(orderKey));
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  });
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const [edit, setEdit] = useState(null);
  const [paying, setPaying] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const query = isAdmin ? `?userId=${encodeURIComponent(userId)}` : '';
  const base = '/schedules/loans';
  const positions = new Map(cardOrder.map((id, index) => [id, index]));
  const orderedLoans = [...(loans ?? [])].sort((a, b) =>
    (positions.get(a.id) ?? cardOrder.length) - (positions.get(b.id) ?? cardOrder.length),
  );

  const moveCard = (index, offset) => {
    const nextOrder = orderedLoans.map(({ id }) => id);
    const target = index + offset;
    [nextOrder[index], nextOrder[target]] = [nextOrder[target], nextOrder[index]];
    setCardOrder(nextOrder);
    try { setStoredValue(orderKey, JSON.stringify(nextOrder)); } catch { /* Sigue disponible durante la sesión. */ }
  };

  const save = async (operation) => {
    setBusy(true);
    setSaveError('');
    try {
      await operation();
      setEdit(null);
      setPaying(null);
      notifyGastosChanged({ action: 'prestamo', userId });
    } catch (error) {
      const message = error.data?.message;
      setSaveError(Array.isArray(message) ? message.join('. ') : message || 'No se pudo guardar el cambio.');
      if (error.status === 409) notifyGastosChanged({ action: 'prestamo', userId });
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (value) => { setSaveError(''); setPaying(null); setEdit(value); };

  return (
    <section aria-label="Préstamos" className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-gray-200">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h3 className="text-lg font-semibold text-gray-900">Préstamos</h3>
          {!expanded && loans?.length > 0 && <span className="text-sm text-gray-600">{loans.length} {loans.length === 1 ? 'registrado' : 'registrados'}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className={secondaryButton} type="button" aria-expanded={expanded} aria-controls={contentId}
            onClick={() => setExpanded((value) => !value)}>{expanded ? 'Ocultar préstamos' : 'Mostrar préstamos'}</button>
          <button className={primaryButton} type="button" disabled={busy} onClick={() => { setExpanded(true); startEdit('new'); }}>Nuevo préstamo</button>
        </div>
      </header>
      <div id={contentId} hidden={!expanded} className="mt-4 space-y-4">
        {saveError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{saveError}</p>}
        {edit && <LoanForm key={edit === 'new' ? 'new' : edit.id} loan={edit === 'new' ? null : edit} busy={busy}
          onCancel={() => startEdit(null)} onSave={(data) => save(() => edit === 'new' ? api.post(`${base}${query}`, data) : api.patch(`${base}/${edit.id}${query}`, data))} />}
        {loans?.length === 0 && !edit && <p className="text-sm text-gray-500">Aún no hay préstamos registrados.</p>}
        {loans?.length > 0 && <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
          {orderedLoans.map((loan, index) => <LoanCard key={loan.id} loan={loan} busy={busy}
            moveEarlier={index > 0 ? () => moveCard(index, -1) : undefined}
            moveLater={index < orderedLoans.length - 1 ? () => moveCard(index, 1) : undefined}
            paying={paying?.id === loan.id && paying.dueDate === loan.upcoming[0]?.dueDate && paying.amount === loan.upcoming[0]?.amount}
            onEdit={() => startEdit(loan)} onStartPayment={() => { startEdit(null); setPaying({ id: loan.id, ...loan.upcoming[0] }); }} onCancel={() => startEdit(null)}
            onPay={({ dueDate, amount }, paidDate) => save(() => api.post(`${base}/${loan.id}/payments${query}`, { dueDate, paidDate, expectedAmount: amount }))} />)}
        </div>}
      </div>
    </section>
  );
}
