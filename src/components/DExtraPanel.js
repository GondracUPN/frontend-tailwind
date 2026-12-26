import React, { useState } from 'react';
import CobroVentaForm from './CobroVentaForm';
import { DetallePrestamo, ModalDevolucionPrestamo } from './PrestamoClienteForms';
import ModalDeudaManual from './ModalDeudaManual';
import api from '../api';
import { debtCurrencySymbol } from '../utils/extraDebts';

const money = (amount, currency) => `${debtCurrencySymbol(currency)} ${Number(amount || 0).toFixed(2)}`;
const kindName = { advance: 'Adelanto', card: 'Tarjeta', debt: 'x500', direct: 'Directo', cash: 'Efectivo', loan: 'Préstamo', manual: 'Deuda' };
const iconButton = 'inline-flex h-7 w-7 items-center justify-center rounded border text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600';

function DetalleDeudaManual({ debt, onChanged }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const run = async (action, fallback) => {
    setSaving(true);
    setError('');
    try {
      await onChanged?.(await action());
    } catch (err) {
      setError(err?.message || fallback);
    } finally {
      setSaving(false);
    }
  };
  const removePayment = (payment) => {
    if (!window.confirm(`¿Anular el pago de ${money(payment.amount, debt.moneda)} del ${payment.date}?`)) return;
    run(() => api.del(`/gastos/deudas/${debt.manualDebtId}/pagos/${payment.paymentIndex}`), 'No se pudo anular el pago.');
  };
  const removeDebt = () => {
    if (!window.confirm(`¿Eliminar la deuda #${debt.manualDebtId} y todos sus pagos? Podrás restaurarla en Servicios durante 24 horas.`)) return;
    run(() => api.del(`/gastos/deudas/${debt.manualDebtId}`), 'No se pudo eliminar la deuda.');
  };
  return <div className="space-y-2">
    {debt.history.length > 0 && <ul className="space-y-1 text-sm text-slate-700" aria-label="Pagos registrados">
      {debt.history.map((payment) => <li key={payment.paymentIndex} className="flex items-center justify-between gap-3">
        <span>{payment.date}</span>
        <span className="flex items-center gap-2"><strong className="tabular-nums">{money(payment.amount, debt.moneda)}</strong>
          <button type="button" disabled={saving} onClick={() => removePayment(payment)}
            aria-label={`Anular pago de ${money(payment.amount, debt.moneda)} del ${payment.date}`} className="text-xs font-medium text-red-700 hover:underline disabled:opacity-50">Anular</button></span>
      </li>)}
    </ul>}
    {saving && <p role="status" className="text-sm text-slate-600">Guardando…</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex justify-end border-t border-slate-200 pt-3">
      <button type="button" disabled={saving} onClick={removeDebt}
        className="rounded border border-red-300 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">Eliminar deuda</button>
    </div>
  </div>;
}

export default function DExtraPanel({ debts, ownerUserId, onClose, onCollected, onAdvance, onLoansChanged, onManualDebtSaved }) {
  const [openId, setOpenId] = useState(null);
  const [rowId, setRowId] = useState(null);
  const [paymentId, setPaymentId] = useState(null);
  const [creatingDebt, setCreatingDebt] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const visibleDebts = debts.filter((debt) => showHistory ? debt.pending <= 0 : debt.pending > 0);
  const paymentDebt = debts.find((debt) => debt.id === paymentId);
  const modalAbove = creatingDebt || Boolean(paymentDebt);
  const totals = visibleDebts.reduce((sum, debt) => {
    const currency = debt.moneda === 'USD' ? 'USD' : 'PEN';
    sum[currency] += Number(debt.pending || 0);
    return sum;
  }, { PEN: 0, USD: 0 });
  const toggle = (debt) => {
    const opening = openId !== debt.id;
    setOpenId(opening ? debt.id : null);
    setRowId(opening ? debt.collectionRows[0]?.id ?? null : null);
  };
  return <>
  <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal={!modalAbove} aria-hidden={modalAbove || undefined} inert={modalAbove} aria-label="D.Extra">
    <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-2xl bg-white p-5 shadow-xl">
      <div className="flex items-start justify-between gap-4">
        <div><h2 className="text-xl font-semibold">D.Extra</h2><p className="text-sm text-slate-600">Cobros, adelantos, préstamos y deudas</p></div>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => { setShowHistory(false); setCreatingDebt(true); }} className="rounded border border-emerald-300 px-3 py-1 text-emerald-800">Añadir deuda</button>
          <button type="button" onClick={onClose} className="rounded border px-3 py-1">Cerrar</button>
        </div>
      </div>
      <div role="group" aria-label="Estado de las deudas" className="mt-4 flex gap-1 rounded-xl bg-slate-100 p-1">
        {[false, true].map((history) => <button key={String(history)} type="button" aria-pressed={showHistory === history}
          onClick={() => { setShowHistory(history); setOpenId(null); }}
          className={`flex-1 rounded-lg py-2 text-sm font-semibold ${showHistory === history ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
          {history ? 'Historial' : 'Pendientes'}
        </button>)}
      </div>
      {!showHistory && <div className="mt-4 rounded-xl bg-amber-50 p-4 text-amber-950"><span className="text-sm">Total pendiente</span><strong className="block text-2xl tabular-nums">{money(totals.PEN)}{totals.USD > 0 && ` · ${money(totals.USD, 'USD')}`}</strong></div>}
      <div className="mt-4 space-y-3">
        {visibleDebts.length === 0 && <p className="rounded border p-4 text-sm text-slate-600">{showHistory ? 'No hay deudas pagadas.' : 'No hay saldos pendientes.'}</p>}
        {visibleDebts.map((debt) => {
          const open = openId === debt.id;
          const row = debt.collectionRows.find((item) => item.id === rowId);
          const trackedDebt = debt.loanId || debt.manualDebtId;
          const paidDate = showHistory ? debt.history[debt.history.length - 1]?.date : null;
          return <article key={debt.id} className="rounded-xl border border-slate-200 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="truncate font-semibold">{debt.title}</h3>
                <p className="text-xs text-slate-500">Inicio: {debt.startedAt || '-'} · {debt.kinds.map((kind) => kindName[kind] || kind).join(' + ')}</p>
                {debt.loanId && <button type="button" onClick={() => toggle(debt)} aria-expanded={open} className="text-xs font-medium text-emerald-700 underline">
                  {open ? 'Ocultar detalles' : !debt.clienteNombre ? 'Agregar nombre' : debt.history.length ? 'Ver pagos y detalles' : 'Ver detalles'}
                </button>}
                {debt.manualDebtId && <button type="button" onClick={() => toggle(debt)} aria-expanded={open} className="text-xs font-medium text-emerald-700 underline">
                  {open ? 'Ocultar pagos' : debt.history.length ? 'Ver pagos' : 'Opciones'}
                </button>}
                {debt.note && <p className="break-words text-sm text-slate-600">{debt.note}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <div className="text-right text-sm font-semibold tabular-nums">
                  {debt.loanId && <div className="text-red-700">− {money(debt.total, debt.moneda)}</div>}
                  {debt.manualDebtId && <div className="text-slate-600">Pagado {money(debt.received, debt.moneda)}</div>}
                  {showHistory
                    ? <div className="text-emerald-700">✓ Deuda pagada</div>
                    : <div className="text-amber-800">Falta {money(debt.pending, debt.moneda)}</div>}
                  {!open && paidDate && <div className="text-xs font-normal text-slate-500">{paidDate}</div>}
                </div>
                {trackedDebt ? debt.pending > 0 && <button type="button" onClick={() => setPaymentId(debt.id)} aria-haspopup="dialog"
                  aria-label={`${debt.loanId ? 'Registrar devolución de' : 'Registrar pago de'} ${debt.title}`}
                  className={`${iconButton} border-emerald-300 text-emerald-700 hover:bg-emerald-50`}>{debtCurrencySymbol(debt.moneda)}</button>
                  : <button type="button" onClick={() => toggle(debt)} aria-expanded={open} aria-label={`${open ? 'Ocultar cobro de' : debt.pending === 0 ? 'Ver pagos de' : 'Cobrar'} ${debt.title}`} title={open ? 'Ocultar' : debt.pending === 0 ? 'Ver pagos' : 'Cobrar'}
                    className={`${iconButton} ${open ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'}`}>{debtCurrencySymbol(debt.moneda)}</button>}
              </div>
            </div>
            {open && <div className="mt-3 space-y-3 border-t border-slate-200 pt-3">
              {!debt.loanId && !debt.manualDebtId && debt.history.length > 0 && <ul className="text-xs text-slate-600">{debt.history.map((payment, index) => <li key={`${payment.date}-${index}`} className="flex justify-between gap-3"><span>{payment.date || 'Fecha anterior'} · {kindName[payment.type] || payment.type}</span><span className="tabular-nums">{money(payment.amount, debt.moneda)}</span></li>)}</ul>}
              <p className="flex justify-between text-sm"><span className="text-emerald-700">{debt.manualDebtId ? 'Pagado' : 'Recibido'} {money(debt.received, debt.moneda)}</span><span className="text-slate-600">Total {money(debt.total, debt.moneda)}</span></p>
              {debt.collectionRows.length > 1 && <div className="flex flex-wrap gap-2" role="group" aria-label="Elegir cobro">
                {debt.collectionRows.map((item) => <button key={item.id} type="button" aria-pressed={item.id === rowId} onClick={() => setRowId(item.id)}
                  className={`rounded border px-3 py-1 text-xs font-medium ${item.id === rowId ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 text-slate-700'}`}>{kindName[item.salePaymentType] || item.salePaymentType} · {money(Number(item.monto) - Number(item.saleReceivedAmount || 0))}</button>)}
              </div>}
              {row && <CobroVentaForm key={`${row.id}:${row.saleReceivedAmount}`} compact gasto={row} onCancel={() => setOpenId(null)} onSaved={(updated) => onCollected?.(updated)} />}
              {debt.loanId && <DetallePrestamo debt={debt} onChanged={onLoansChanged} />}
              {debt.manualDebtId && <DetalleDeudaManual debt={debt} onChanged={onManualDebtSaved} />}
              {debt.adelantoId && <button type="button" onClick={() => onAdvance?.(debt.adelantoId)} className="min-h-[44px] rounded bg-slate-900 px-3 py-2 text-sm text-white hover:bg-slate-800 focus-visible:ring-2">Registrar pago del adelanto</button>}
            </div>}
          </article>;
        })}
      </div>
    </div>
  </div>
  {paymentDebt?.loanId && <ModalDevolucionPrestamo debt={paymentDebt} onClose={() => setPaymentId(null)} onSaved={onLoansChanged} />}
  {paymentDebt?.manualDebtId && <ModalDeudaManual debt={paymentDebt} onClose={() => setPaymentId(null)} onSaved={onManualDebtSaved} />}
  {creatingDebt && <ModalDeudaManual ownerUserId={ownerUserId} onClose={() => setCreatingDebt(false)} onSaved={onManualDebtSaved} />}
  </>;
}
