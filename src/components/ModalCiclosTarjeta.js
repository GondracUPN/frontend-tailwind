import React, { useMemo, useState } from 'react';
import CloseX from './CloseX';
import api from '../api';
import { isCardRefundExpense, isCreditRefundExpense, visibleExpenseDetail } from '../utils/expenseConcepts';

const TIPO_CAMBIO = 3.7;

const CARD_LABEL = {
  interbank: 'Interbank',
  bcp: 'BCP Visa',
  bcp_amex: 'BCP Amex',
  bcp_visa: 'BCP Visa',
  visa_qore: 'Visa Qore',
  bbva: 'BBVA',
  io: 'IO',
  saga: 'Saga',
};

const MONTHS = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const FIXED_CYCLES = {
  bcp_amex: [
    [11, 21, 12, 22, 1, 18],
    [12, 22, 1, 22, 2, 18],
    [1, 23, 2, 20, 3, 18],
    [2, 21, 3, 20, 4, 20],
    [3, 21, 4, 22, 5, 18],
    [4, 23, 5, 22, 6, 18],
    [5, 23, 6, 22, 7, 20],
    [6, 23, 7, 22, 8, 18],
    [7, 23, 8, 21, 9, 21],
    [8, 22, 9, 22, 10, 19],
    [9, 23, 10, 22, 11, 18],
    [10, 23, 11, 20, 12, 21],
  ],
  bcp_visa: [
    [11, 26, 12, 24, 1, 20],
    [12, 25, 1, 23, 2, 23],
    [1, 24, 2, 25, 3, 23],
    [2, 26, 3, 25, 4, 21],
    [3, 26, 4, 24, 5, 20],
    [4, 25, 5, 25, 6, 22],
    [5, 26, 6, 25, 7, 21],
    [6, 26, 7, 24, 8, 20],
    [7, 25, 8, 25, 9, 22],
    [8, 26, 9, 25, 10, 20],
    [9, 26, 10, 23, 11, 23],
    [10, 24, 11, 25, 12, 22],
  ],
  interbank: [
    [11, 27, 12, 23, 1, 20],
    [12, 27, 1, 26, 2, 20],
    [1, 27, 2, 26, 3, 20],
    [2, 27, 3, 26, 4, 20],
    [3, 27, 4, 24, 5, 20],
    [4, 25, 5, 26, 6, 22],
    [5, 27, 6, 26, 7, 20],
    [6, 27, 7, 24, 8, 20],
    [7, 25, 8, 26, 9, 21],
    [8, 27, 9, 25, 10, 20],
    [9, 26, 10, 26, 11, 20],
    [10, 27, 11, 26, 12, 21],
  ],
};

const cardCycleKey = (card) => {
  const key = String(card || '').trim().toLowerCase();
  if (key === 'visa_qore') return 'bcp_visa';
  if (key === 'bcp') return 'bcp_visa';
  return key;
};
const normalizeCard = (card) => String(card || '').trim().toLowerCase();

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const makeDate = (year, month, day) => new Date(year, month - 1, day);
const addDays = (date, days) => {
  const out = new Date(date);
  out.setDate(out.getDate() + days);
  return out;
};
const addMonths = (year, month, delta) => {
  const d = new Date(year, month - 1 + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
};
const shiftCycleMonth = (ym, delta) => {
  const [year, month] = ym.split('-').map(Number);
  const target = addMonths(year, month, delta);
  return `${target.year}-${pad(target.month)}`;
};
const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6;
const nextBusinessDay = (d) => {
  const out = new Date(d);
  while (isWeekend(out)) out.setDate(out.getDate() + 1);
  return out;
};
const parseYmd = (value) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return makeDate(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return makeDate(Number(m[1]), Number(m[2]), Number(m[3]));
};
const inRange = (date, start, end, endExclusive = false) => {
  if (!date) return false;
  const t = date.getTime();
  return t >= start.getTime() && (endExclusive ? t < end.getTime() : t <= end.getTime());
};
const fmtDate = (d) =>
  `${pad(d.getDate())} ${MONTHS[d.getMonth()].slice(0, 3).toLowerCase()} .${d.getFullYear()}`;
const fmtPen = (value) => `S/ ${Number(value || 0).toFixed(2)}`;
const fmtUsd = (value) => `$ ${Number(value || 0).toFixed(2)}`;

const fmtBalance = ({ pen, usd }) => [usd > 0 && fmtUsd(usd), pen > 0 && fmtPen(pen)].filter(Boolean).join(' | ');

const cycleBalance = (row) => row.carriedOut || { pen: row.pendingPenAmount, usd: row.pendingUsdAmount };

function PendingAmount({ balance: { pen, usd }, overdue }) {
  return (
    <>
      <div className={overdue ? 'font-semibold text-red-600' : 'font-semibold'}>{fmtPen(pen + usd * TIPO_CAMBIO)}</div>
      <div className={overdue ? 'text-xs text-red-600' : 'text-xs text-gray-500'}>
        {fmtUsd(usd)} | {fmtPen(pen)}
      </div>
    </>
  );
}

const fixedCycle = (key, year, month) => {
  const row = FIXED_CYCLES[key]?.[month - 1];
  if (!row) return null;
  const [sm, sd, em, ed, dm, dd] = row;
  const startYear = sm > month ? year - 1 : year;
  const endYear = em > month ? year - 1 : year;
  const dueYear = dm < month ? year + 1 : year;
  const isBcp = key === 'bcp_amex' || key === 'bcp_visa';
  const configuredStart = makeDate(startYear, sm, sd);
  return {
    // En BCP el propio dia de cierre ya pertenece a la facturacion siguiente.
    // Las tablas historicas guardaban el inicio un dia despues del cierre
    // anterior; al usar cierre exclusivo recuperamos ese dia como nuevo inicio.
    start: isBcp ? addDays(configuredStart, -1) : configuredStart,
    end: makeDate(endYear, em, ed),
    due: makeDate(dueYear, dm, dd),
    endExclusive: isBcp,
  };
};

const dynamicCycle = (key, year, month) => {
  if (key === 'io') {
    const start = addMonths(year, month, -2);
    const end = addMonths(year, month, -1);
    return {
      start: makeDate(start.year, start.month, 26),
      end: makeDate(end.year, end.month, 25),
      due: makeDate(year, month, 12),
    };
  }

  if (key === 'bbva') {
    const start = addMonths(year, month, -2);
    const end = addMonths(year, month, -1);
    return {
      start: makeDate(start.year, start.month, 21),
      end: makeDate(end.year, end.month, 20),
      due: nextBusinessDay(makeDate(year, month, 16)),
    };
  }

  return null;
};

const getCycle = (card, year, month) => {
  const key = cardCycleKey(card);
  return fixedCycle(key, year, month) || dynamicCycle(key, year, month);
};

const isDateInCycle = (date, cycle) =>
  inRange(date, cycle.start, cycle.end, Boolean(cycle.endExclusive));

const resolvePurchaseCycle = (cycles, date, override) => {
  if (override) {
    const index = cycles.findIndex((entry) => entry.ym === override);
    if (index >= 0) return { index };
  }
  if (!date) return { index: -1 };
  const manual = cycles.findIndex((entry) => entry.manualPeriod && isDateInCycle(date, entry.cycle));
  if (manual >= 0) return { index: manual };
  const matching = cycles.findIndex((entry) => isDateInCycle(date, entry.cycle));
  if (matching >= 0) return { index: matching };
  // Un cierre y el inicio siguiente pueden dejar días sin cubrir. No cambiar las fechas guardadas.
  const next = cycles.findIndex((entry) => entry.cycle.start > date);
  return next > 0 ? { index: next, outsidePeriod: true } : { index: -1 };
};

const installmentAmounts = (amount, count) => {
  const installments = Math.max(1, Math.floor(Number(count) || 1));
  const totalCents = Math.round(Math.abs(Number(amount || 0)) * 100);
  const regularCents = Math.floor(totalCents / installments);
  return Array.from({ length: installments }, (_, index) => (
    index === installments - 1
      ? (totalCents - regularCents * (installments - 1)) / 100
      : regularCents / 100
  ));
};

const getPaymentAllocation = (g) => {
  const amount = Number(g?.monto || 0) || 0;
  const usdApplied = Number(g?.montoUsdAplicado);
  const hasUsdApplied = g?.montoUsdAplicado != null && Number.isFinite(usdApplied) && usdApplied > 0;
  const tc = (() => {
    const rate = Number(g?.tasaUsdPen);
    if (Number.isFinite(rate) && rate > 0) return rate;
    if (hasUsdApplied && amount > 0) {
      const derived = amount / usdApplied;
      if (Number.isFinite(derived) && derived > 0) return derived;
    }
    return TIPO_CAMBIO;
  })();
  const explicitUsd = g?.pagoObjetivo === 'USD';
  const explicitPen = g?.pagoObjetivo === 'PEN';
  const targetUsd = explicitUsd || hasUsdApplied || g?.moneda === 'USD' || !explicitPen;

  if (targetUsd) {
    const amountUsd = g?.moneda === 'USD'
      ? amount
      : (hasUsdApplied ? usdApplied : amount / tc);
    return { currency: 'USD', amount: Number.isFinite(amountUsd) ? amountUsd : 0 };
  }

  const amountPen = g?.moneda === 'USD' ? amount * tc : amount;
  return { currency: 'PEN', amount: Number.isFinite(amountPen) ? amountPen : 0 };
};

const isCardPayment = (g) =>
  g?.metodoPago === 'debito' && String(g?.concepto || '').trim().toLowerCase() === 'pago_tarjeta';

const paymentDetail = ({ row, currency, amount }, applied, timing, month) => {
  const manual = row.ajustePago?.tipos?.[month];
  const moved = row.ajustePago?.ciclo === month;
  const partial = applied < +amount.toFixed(2);
  const source = row.moneda === 'USD' ? fmtUsd : fmtPen;
  return {
    id: row.id, fecha: row.fecha, moneda: currency, monto: applied, timing, partial,
    adjusted: !!manual || moved,
    deductedAtClose: timing === 'early' && !moved,
    advance: timing !== 'late' && (manual ? manual === 'anticipado' : timing === 'early'),
    original: partial || row.moneda !== currency ? source(row.monto) : null,
  };
};

const monthIndex = (year, month) => year * 12 + month;
const monthsBetween = (from, to) => {
  const out = [];
  const start = monthIndex(from.year, from.month);
  const end = monthIndex(to.year, to.month);
  for (let i = start; i <= end; i += 1) {
    const year = Math.floor((i - 1) / 12);
    const month = ((i - 1) % 12) + 1;
    out.push({ year, month });
  }
  return out;
};

const storedCycle = (config) => config && ({
  start: parseYmd(config.from),
  end: parseYmd(config.to),
  due: parseYmd(config.due),
  endExclusive: false,
});

export const buildAllocatedCycles = ({ rows, creditRows, cardKeys, selectedYear, selectedMonth, billingByCard = {}, today = null }) => {
  const selectedDate = makeDate(selectedYear, selectedMonth, 1);
  let minDate = selectedDate;
  let maxDate = today && today > selectedDate ? today : selectedDate;
  rows.forEach((row) => {
    const dates = [parseYmd(row.fecha), parseYmd(row.cicloOverride && `${row.cicloOverride}-01`)];
    dates.filter(Boolean).forEach((date) => {
      if (date < minDate) minDate = date;
      if (date > maxDate) maxDate = date;
    });
  });
  const startMonth = addMonths(minDate.getFullYear(), minDate.getMonth() + 1, -3);
  const longestInstallmentPlan = creditRows.reduce(
    (max, row) => Math.max(max, Math.max(1, Math.floor(Number(row.cuotasMeses) || 1))),
    1,
  );
  // Conserva suficientes ciclos futuros para que ninguna cuota quede truncada.
  const endMonth = addMonths(maxDate.getFullYear(), maxDate.getMonth() + 1, Math.max(4, longestInstallmentPlan + 2));
  const months = monthsBetween(startMonth, endMonth);

  const allByKey = new Map();
  cardKeys.forEach((card) => {
    const configurations = billingByCard[card] || {};
    const isAutomaticIoCashback = (row) => cardCycleKey(card) === 'io' && isCreditRefundExpense(row)
      && !isCardRefundExpense(row) && !row.cicloOverride;
    const cycles = months
      .map(({ year, month }) => {
        const ym = `${year}-${pad(month)}`;
        const config = configurations[ym];
        const cycle = storedCycle(config) || getCycle(card, year, month);
        if (!cycle) return null;
        return {
          card,
          year,
          month,
          ym,
          cycle,
          manualPeriod: Boolean(config),
          items: [],
          cashbackItems: [],
          totals: { pen: 0, usd: 0, totalPen: 0 },
          charges: { pen: 0, usd: 0 },
          refunds: { pen: 0, usd: 0 },
          usedPen: 0,
          paidPenAmount: 0,
          paidUsdAmount: 0,
          paidPen: 0,
          pendingPenAmount: 0,
          pendingUsdAmount: 0,
          pendingPen: 0,
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.cycle.due.getTime() - b.cycle.due.getTime());

    creditRows
      .filter((g) => normalizeCard(g.tarjeta) === normalizeCard(card))
      .filter((g) => !isAutomaticIoCashback(g))
      .forEach((g) => {
        const purchaseDate = parseYmd(g.fecha);
        const { index: baseCycleIndex, outsidePeriod } = resolvePurchaseCycle(cycles, purchaseDate, g.cicloOverride);
        if (baseCycleIndex < 0) return;
        const installmentCount = Math.max(1, Math.floor(Number(g.cuotasMeses) || 1));
        const amounts = installmentAmounts(g.monto, installmentCount);
        const isRefund = isCreditRefundExpense(g);
        amounts.forEach((rawAmount, installmentIndex) => {
          const target = cycles[baseCycleIndex + installmentIndex];
          if (!target) return;
          const amount = isRefund ? -Math.abs(rawAmount) : rawAmount;
          const allocatedItem = installmentCount > 1
            ? {
                ...g,
                monto: amount,
                montoOriginal: Number(g.monto || 0) || 0,
                primerCiclo: cycles[baseCycleIndex].ym,
                cuotaNumero: installmentIndex + 1,
                cuotasMeses: installmentCount,
              }
            : isRefund ? { ...g, monto: amount } : g;
          target.items.push(outsidePeriod && installmentIndex === 0
            ? { ...allocatedItem, outsidePeriod: true } : allocatedItem);
          const currency = g.moneda === 'USD' ? 'usd' : 'pen';
          target.totals[currency] += amount;
          if (isRefund) target.refunds[currency] += Math.abs(amount);
          else target.charges[currency] += amount;
        });
      });

    let creditPen = 0;
    let creditUsd = 0;
    cycles.forEach((cycle) => {
      cycle.totals.pen = +cycle.totals.pen.toFixed(2);
      cycle.totals.usd = +cycle.totals.usd.toFixed(2);
      cycle.totals.totalPen = +(cycle.totals.pen + cycle.totals.usd * TIPO_CAMBIO).toFixed(2);
      cycle.usedPen = +(cycle.charges.pen + cycle.charges.usd * TIPO_CAMBIO).toFixed(2);
      const netPen = +(cycle.totals.pen - creditPen).toFixed(2);
      const netUsd = +(cycle.totals.usd - creditUsd).toFixed(2);
      cycle.pendingPenAmount = Math.max(0, netPen);
      cycle.pendingUsdAmount = Math.max(0, netUsd);
      creditPen = Math.max(0, -netPen);
      creditUsd = Math.max(0, -netUsd);
    });

    const payments = rows
      .filter((g) => (
        (isCardPayment(g) && normalizeCard(g.tarjetaPago) === normalizeCard(card))
        || (isAutomaticIoCashback(g) && normalizeCard(g.tarjeta) === normalizeCard(card))
      ))
      .map((g) => {
        const refund = isAutomaticIoCashback(g);
        const allocation = refund
          ? { currency: g.moneda, amount: Math.abs(Number(g.monto)) }
          : getPaymentAllocation(g);
        return {
          date: parseYmd(g.fecha) || makeDate(1900, 1, 1),
          ...allocation,
          refund,
          target: !refund && g.ajustePago?.ciclo,
          row: g,
        };
      })
      .filter((p) => p.amount > 0)
      .sort((a, b) => a.date.getTime() - b.date.getTime());

    // Reconstruir el saldo al cierre antes de que pagos posteriores cambien la deuda histórica.
    const billedCents = { PEN: 0, USD: 0 };
    cycles.forEach((entry) => {
      const start = addDays(cycleDisplayEnd(entry.cycle), 1);
      billedCents.PEN += Math.round(entry.totals.pen * 100);
      billedCents.USD += Math.round(entry.totals.usd * 100);
      const balance = { ...billedCents };
      const coveredCents = { PEN: 0, USD: 0 };
      entry.paymentItems = [];
      for (const payment of payments) {
        const { date, refund, currency, amount } = payment;
        const cents = Math.round(amount * 100);
        if (payment.target) {
          if (payment.target > entry.ym) continue;
          if (payment.target < entry.ym) {
            balance[currency] -= cents;
            continue;
          }
          const timing = date > entry.cycle.due ? 'late' : date < start ? 'early' : 'period';
          entry.paymentItems.push(paymentDetail(payment, cents / 100, timing, entry.ym));
          coveredCents[currency] += cents;
          continue;
        }
        if (date > entry.cycle.due) {
          // La deuda al vencer incluye saldos anteriores. Mostrar solo la parte que la cubre.
          const outstanding = balance[currency] - coveredCents[currency];
          if (outstanding <= 0) continue;
          const applied = Math.min(outstanding, cents);
          if (!refund) entry.paymentItems.push(paymentDetail(payment, applied / 100, 'late', entry.ym));
          coveredCents[currency] += applied;
          continue;
        }
        if (date < start || refund) {
          balance[currency] -= cents;
          continue;
        }
        entry.paymentItems.push(paymentDetail(payment, cents / 100, 'period', entry.ym));
        coveredCents[currency] += cents;
      }
      entry.amountDue = { PEN: Math.max(0, balance.PEN) / 100, USD: Math.max(0, balance.USD) / 100 };
    });

    payments.forEach((payment) => {
      let remaining = payment.amount;
      const pendingKey = payment.currency === 'USD' ? 'pendingUsdAmount' : 'pendingPenAmount';
      const paidKey = payment.currency === 'USD' ? 'paidUsdAmount' : 'paidPenAmount';
      const currency = payment.currency === 'USD' ? 'usd' : 'pen';
      if (payment.target) {
        const target = cycles.find(cycle => cycle.ym === payment.target);
        if (target) {
          target[paidKey] = +(target[paidKey] + remaining).toFixed(2);
          target[pendingKey] = +(target[pendingKey] - remaining).toFixed(2);
          return;
        }
      }
      for (const cycle of cycles) {
        if (remaining <= 0) break;
        if (cycle[pendingKey] <= 0) continue;
        const applied = Math.min(cycle[pendingKey], remaining);
        if (payment.refund) {
          cycle.refunds[currency] += applied;
          cycle.cashbackItems.push({ ...payment.row, monto: -applied });
        } else {
          cycle[paidKey] = +(cycle[paidKey] + applied).toFixed(2);
          if (!payment.target && payment.date <= cycleDisplayEnd(cycle.cycle)) {
            cycle.paymentItems.push(paymentDetail(payment, +applied.toFixed(2), 'early', cycle.ym));
          }
        }
        cycle[pendingKey] = +(cycle[pendingKey] - applied).toFixed(2);
        remaining = +(remaining - applied).toFixed(2);
      }
      if (payment.refund && remaining > 0) {
        const { index, outsidePeriod } = resolvePurchaseCycle(cycles, parseYmd(payment.row.fecha));
        const cycle = cycles[index];
        if (cycle) {
          cycle.refunds[currency] += remaining;
          const applied = cycle.cashbackItems.find((item) => item.id === payment.row.id);
          if (applied) applied.monto -= remaining;
          else cycle.cashbackItems.push({ ...payment.row, monto: -remaining, outsidePeriod });
        }
      }
    });

    // El excedente manual se aplica una sola vez. La deuda solo pasa al vencer.
    const startOfToday = today && makeDate(today.getFullYear(), today.getMonth() + 1, today.getDate());
    cycles.forEach((cycle, index) => {
      const next = cycles[index + 1];
      const expired = next && startOfToday && cycle.cycle.due < startOfToday;
      const transfer = (key) => {
        const value = cycle[key];
        if (!expired && value >= 0) return 0;
        cycle[key] = 0;
        if (next) next[key] = +(next[key] + value).toFixed(2);
        return Math.max(0, value);
      };
      const pen = transfer('pendingPenAmount');
      const usd = transfer('pendingUsdAmount');
      if (pen || usd) {
        cycle.carriedOut = { pen, usd };
        next.carriedIn = cycle.carriedOut;
      }
    });

    cycles.forEach((cycle) => {
      cycle.paymentItems.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
      const paidPen = cycle.paidPenAmount + cycle.paidUsdAmount * TIPO_CAMBIO;
      const pendingPen = cycle.pendingPenAmount + cycle.pendingUsdAmount * TIPO_CAMBIO;
      allByKey.set(`${card}:${cycle.ym}`, {
        ...cycle,
        paidPenAmount: +cycle.paidPenAmount.toFixed(2),
        paidUsdAmount: +cycle.paidUsdAmount.toFixed(2),
        paidPen: +paidPen.toFixed(2),
        pendingPenAmount: +Math.max(0, cycle.pendingPenAmount).toFixed(2),
        pendingUsdAmount: +Math.max(0, cycle.pendingUsdAmount).toFixed(2),
        pendingPen: +Math.max(0, pendingPen).toFixed(2),
      });
    });
  });

  return allByKey;
};

const monthLabel = (value) => {
  const [year, month] = String(value || '').split('-').map(Number);
  return year && month ? `${MONTHS[month - 1]} ${year}` : '';
};

const cycleDisplayEnd = (cycle) => cycle?.endExclusive ? addDays(cycle.end, -1) : cycle?.end;

function CardCycleDetail({ card, month, showPayments, onViewChange, allocatedCycles, onNavigate, onBack, onRowUpdated, onEditExpense, onCreateExpense, onDeleteExpense }) {
  const [selectedIds, setSelectedIds] = useState([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const entry = allocatedCycles.get(`${card}:${month}`);
  const cycle = entry?.cycle;
  const view = showPayments ? 'Pagos' : 'Gastos';
  const start = cycle && (showPayments ? addDays(cycleDisplayEnd(cycle), 1) : cycle.start);
  const end = cycle && (showPayments ? cycle.due : cycleDisplayEnd(cycle));
  const pastDue = cycle && new Date() >= addDays(cycle.due, 1);
  const items = showPayments ? (entry?.paymentItems || []) : [...(entry?.items || []), ...(entry?.cashbackItems || [])]
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  // Una deuda a cuotas solo se mueve desde la cuota 1; las demás se corren con ella.
  const isMovable = (item) => item.id != null && !(item.cuotaNumero > 1);
  const movable = items.filter(isMovable);
  const selected = showPayments || items.length > 1 ? movable.filter((item) => selectedIds.includes(item.id))
    : items.length === 1 ? movable : [];
  const cardCycles = [...allocatedCycles.values()].filter((item) => item.card === card);
  const expenseMonths = cardCycles.filter((item) => item.items.length || item.cashbackItems.length)
    .map((item) => item.ym).sort();
  const months = showPayments
    ? cardCycles.map((item) => item.ym)
      .filter((ym) => ym >= expenseMonths[0] && ym <= expenseMonths[expenseMonths.length - 1]).sort()
    : expenseMonths;
  const previous = months.filter((ym) => ym < month).pop();
  const next = months.find((ym) => ym > month);
  const currencies = [
    { code: 'PEN', name: 'Soles', format: fmtPen },
    { code: 'USD', name: 'Dólares', format: fmtUsd },
  ].map((currency) => {
    const group = items.filter((item) => (item.moneda === 'USD' ? 'USD' : 'PEN') === currency.code);
    const total = group.reduce((sum, item) => sum + Number(item.monto || 0), 0);
    const sumTiming = (timing) => group.reduce((sum, item) => item.timing === timing ? sum + item.monto : sum, 0);
    // Los anticipos ya se descontaron al calcular el saldo al cierre.
    const due = group.reduce((sum, item) => item.deductedAtClose ? sum + item.monto : sum,
      entry?.amountDue?.[currency.code] || 0);
    const advances = group.reduce((sum, item) => item.advance ? sum + item.monto : sum, 0);
    const afterAdvances = Math.max(0, +(due - advances).toFixed(2));
    const late = sumTiming('late');
    const atDue = Math.max(0, +(due - total + late).toFixed(2));
    const remaining = Math.max(0, +(due - total).toFixed(2));
    return { ...currency, group, total, due, afterAdvances, remaining, late, atDue };
  });

  const targetMonth = (item, delta) => shiftCycleMonth(item.primerCiclo || month, delta);
  const createExpense = () => {
    const today = new Date();
    const fecha = ymd(today < start ? start : today > end ? end : today);
    onCreateExpense({ tarjeta: card, cicloOverride: month, fecha });
  };
  const deleteExpense = async (id) => {
    setSaving(true);
    setMessage('');
    try {
      await onDeleteExpense(id);
    } finally {
      setSaving(false);
    }
  };
  const adjustPayments = async (accion, ciclo = month) => {
    setSaving(true);
    setMessage('');
    const changes = selected.filter(item => accion !== 'restaurar' || item.adjusted);
    const results = await Promise.allSettled(changes.map(async item =>
      api.patch(`/gastos/${item.id}/ajuste-pago`, { accion, ciclo })));
    const failed = [];
    results.forEach((result, i) => {
      if (result.status === 'fulfilled') onRowUpdated?.(result.value);
      else failed.push(changes[i].id);
    });
    setSelectedIds(failed);
    setMessage(failed.length ? 'No se pudieron guardar los pagos seleccionados. Vuelve a intentarlo.' :
      accion === 'mover' ? `Pagos movidos a ${monthLabel(ciclo)}.` : 'Pagos actualizados.');
    setSaving(false);
  };
  const canMove = (delta) => !saving && selected.length > 0 && selected.every((item) => (
    allocatedCycles.has(`${card}:${targetMonth(item, delta)}`)
  ));
  const move = async (delta) => {
    setSaving(true);
    setMessage('');
    const changes = delta === 0 ? selected.filter((item) => item.cicloOverride) : selected;
    const results = await Promise.allSettled(changes.map(async (item) => api.patch(`/gastos/${item.id}/ciclo`, {
      cicloOverride: delta === 0 ? null : targetMonth(item, delta),
    })));
    const updated = results.filter((result) => result.status === 'fulfilled');
    const failed = changes.filter((_, index) => results[index].status === 'rejected');
    updated.forEach(({ value }) => onRowUpdated?.(value));
    setSelectedIds(failed.map((item) => item.id));
    setMessage(failed.length ? `Se guardaron ${updated.length} de ${changes.length} movimientos. Puedes reintentar los pendientes.`
      : `Se actualizaron ${updated.length} movimientos.`);
    setSaving(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="card-cycle-detail-title" className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-auto rounded-2xl bg-white shadow-xl">
        <header className="shrink-0 space-y-3 border-b p-4 sm:p-5">
          <button type="button" autoFocus disabled={saving} onClick={onBack} className="text-sm font-medium text-indigo-700">← Volver a tarjetas</button>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 id="card-cycle-detail-title" className="text-xl font-semibold">{view} de {CARD_LABEL[card] || card}</h3>
              <p className="text-sm text-gray-700">Pago de {monthLabel(month)}</p>
              <p className="text-sm text-gray-600">{cycle ? `${ymd(start)} al ${ymd(end)}` : 'Sin ciclo configurado'}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" aria-label={showPayments ? 'Ver ciclo anterior' : 'Ver ciclo anterior con gastos'} disabled={saving || !previous} onClick={() => onNavigate(previous)} className="rounded-lg border px-3 py-2 disabled:opacity-40">←</button>
              <button type="button" aria-label={showPayments ? 'Ver ciclo siguiente' : 'Ver ciclo siguiente con gastos'} disabled={saving || !next} onClick={() => onNavigate(next)} className="rounded-lg border px-3 py-2 disabled:opacity-40">→</button>
            </div>
          </div>
          <div role="group" aria-label="Detalle del ciclo" className="flex gap-1 rounded-lg bg-gray-100 p-1 text-sm font-medium">
            {['Gastos', 'Pagos'].map((label) => (
              <button key={label} type="button" disabled={saving} aria-pressed={view === label}
                onClick={() => { setSelectedIds([]); setMessage(''); onViewChange(label === 'Pagos'); }}
                className={`flex-1 rounded-md py-2 ${view === label ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-600'}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {currencies.map(({ code, name, format, total, due, afterAdvances, remaining, late, atDue }) => (
              <div key={code} className="rounded-lg border bg-gray-50 px-3 py-2">
                <div className="text-sm text-gray-600">{showPayments ? 'Pagado' : 'Total'} en {name.toLowerCase()}</div>
                <div className="text-lg font-semibold">{format(total)}</div>
                {showPayments && cycle && (
                  <div className="mt-1 border-t pt-1 text-sm">
                    <div className="text-gray-600">Total a pagar: {format(due)}</div>
                    <div className="text-gray-600">Total − adelanto: {format(afterAdvances)}</div>
                    {pastDue && late > 0 && <div className="text-gray-600">Faltaba al vencer: {format(atDue)}</div>}
                    <div className={remaining ? 'font-semibold text-red-600' : 'font-semibold text-emerald-700'}>
                      {pastDue && !late ? 'Faltaba al vencer' : 'Por pagar'}: {format(remaining)}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
          {!showPayments && <>
          <div className="flex flex-wrap gap-2 text-sm">
            <button type="button" disabled={!canMove(-1)} onClick={() => move(-1)} className="rounded-lg border px-3 py-1.5 text-indigo-700 disabled:opacity-40">Mover al ciclo anterior</button>
            <button type="button" disabled={!canMove(1)} onClick={() => move(1)} className="rounded-lg border px-3 py-1.5 text-indigo-700 disabled:opacity-40">Mover al ciclo siguiente</button>
            {onCreateExpense && cycle && (
              <button type="button" disabled={saving} onClick={createExpense}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-40">
                <span aria-hidden="true">+ </span>Nuevo gasto
              </button>
            )}
            {selected.some((item) => item.cicloOverride) && (
              <button type="button" disabled={saving} onClick={() => move(0)} className="rounded-lg border px-3 py-1.5 text-indigo-700 disabled:opacity-40">Restaurar según fecha</button>
            )}
          </div>
          {items.length > 1 && movable.length > 0 && (
            <p className="text-xs text-gray-600">{selected.length ? `Gastos seleccionados (${selected.length})` : 'Marca los gastos que quieras mover.'}</p>
          )}
          {selected.some((item) => item.cuotaNumero || entry?.cashbackItems.includes(item)) && (
            <p className="text-xs text-gray-600">Se moverá el movimiento completo, incluidas sus cuotas o el cashback aplicado en otros ciclos.</p>
          )}
          </>}
          {showPayments && movable.length > 0 && <>
            <div className="flex flex-wrap gap-2 text-sm">
              {[
                ['Mover al ciclo anterior', 'mover', previous],
                ['Mover al ciclo siguiente', 'mover', next],
                ['Marcar como anticipado', 'anticipado', month],
                ['Marcar como normal', 'normal', month],
                ['Restaurar según fecha', 'restaurar', month],
              ].map(([label, action, target]) => {
                if (action === 'restaurar' && !selected.some(item => item.adjusted)) return null;
                const locked = action !== 'mover' && action !== 'restaurar' && selected.some(item => item.timing === 'late');
                return <button key={label} type="button" disabled={saving || !target || !selected.length || locked}
                  onClick={() => adjustPayments(action, target)}
                  className="rounded-lg border px-3 py-1.5 text-indigo-700 disabled:opacity-40">{label}</button>;
              })}
            </div>
            <p className="text-xs text-gray-600">{selected.length ? `Pagos seleccionados (${selected.length})` : 'Marca los pagos que quieras mover o clasificar.'}
              {selected.some(item => item.partial) && ' Al mover se traslada el pago completo.'}
              {selected.some(item => item.timing === 'late') && ' Los pagos posteriores al vencimiento conservan su fecha real.'}
            </p>
          </>}
          {(saving || message) && <p role="status" className="text-sm text-gray-700">{saving ? 'Guardando cambios…' : message}</p>}
        </header>
        <div className="min-h-24 space-y-4 overflow-y-auto p-4 sm:p-5">
          {items.length === 0 && <p className="text-sm text-gray-600">{showPayments ? 'No hay pagos en este periodo.' : 'No hay gastos en este ciclo.'}</p>}
          {currencies.filter(({ group }) => group.length > 0).map(({ code, name, group, format }) => (
            <section key={code} aria-label={name} className="rounded-xl border">
              <h4 className="border-b bg-gray-50 px-3 py-2 font-semibold">{name}</h4>
              <ul className="divide-y">
                {group.map((item) => {
                  if (showPayments) return (
                    <li key={item.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                      <label className="flex items-center gap-2">
                        {isMovable(item) && <input type="checkbox" disabled={saving} checked={selectedIds.includes(item.id)}
                          aria-label={`Pago ${item.fecha} ${format(item.monto)}`}
                          onChange={(event) => setSelectedIds((ids) => event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))} />}
                        <span>{String(item.fecha).slice(0, 10)}</span>
                      </label>
                      {(item.advance || item.timing === 'late') && (
                        <span className="mr-auto text-xs text-indigo-700">
                          {item.timing === 'late' ? 'Después del vencimiento' : 'Anticipado'}
                        </span>
                      )}
                      <span className="text-right">
                        <span className="block font-semibold">{format(item.monto)}</span>
                        {item.original && <span className="text-xs text-gray-600">{item.partial ? 'Del pago de' : 'Pagado con'} {item.original}</span>}
                      </span>
                    </li>
                  );
                  const isRefund = isCreditRefundExpense(item);
                  const detail = visibleExpenseDetail(item, isRefund ? '' : item.concepto);
                  return (
                    <li key={item.id} className="flex items-start justify-between gap-2 px-3 py-2 text-sm">
                      <label className="flex min-w-0 items-start gap-2">
                        {items.length > 1 && isMovable(item) && (
                          <input type="checkbox" className="mt-1" checked={selectedIds.includes(item.id)} disabled={saving}
                            onChange={(event) => setSelectedIds((ids) => event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))} />
                        )}
                        <span className="min-w-0 break-words">
                          <span className="block font-medium">{detail}</span>
                          <span className="text-xs text-gray-600">{String(item.fecha || '').slice(0, 10)}</span>
                          {item.outsidePeriod && <span className="ml-2 text-xs font-semibold text-amber-700">Fuera de periodo</span>}
                          {isRefund && <span className="ml-2 text-xs font-semibold text-emerald-800">Reembolso</span>}
                        </span>
                      </label>
                      <span className="ml-auto shrink-0 text-right">
                        <span className="block font-semibold">{format(item.cuotaNumero ? Math.sign(item.monto) * Math.abs(item.montoOriginal) : item.monto)}</span>
                        {item.cuotaNumero && <span className="text-xs text-gray-600">{format(item.monto)} · {item.cuotaNumero}/{item.cuotasMeses}</span>}
                      </span>
                      {onEditExpense && item.id != null && (
                        <button type="button" title="Editar gasto" aria-label={`Editar gasto ${detail} del ${String(item.fecha).slice(0, 10)}`}
                          disabled={saving} onClick={() => onEditExpense(item.id)}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-indigo-700 hover:bg-indigo-50 disabled:opacity-40">
                          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                            <path d="m15 5 4 4M4 16 17 3a2.83 2.83 0 0 1 4 4L8 20l-5 1z" />
                          </svg>
                        </button>
                      )}
                      {onDeleteExpense && item.id != null && (
                        <button type="button" title="Eliminar gasto" aria-label={`Eliminar gasto ${detail} del ${String(item.fecha).slice(0, 10)}`}
                          disabled={saving} onClick={() => deleteExpense(item.id)}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-red-600 hover:bg-red-50 disabled:opacity-40">
                          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                            <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
                          </svg>
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function ModalCiclosTarjeta({ rows = [], cards = [], onClose, onRowUpdated, onStatementSaved, onEditExpense, onCreateExpense, onDeleteExpense, editing }) {
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`);
  const [detail, setDetail] = useState(null);
  const [editingPeriod, setEditingPeriod] = useState(null);
  const [savingPeriod, setSavingPeriod] = useState(false);
  const [periodError, setPeriodError] = useState('');
  const billingByCard = useMemo(() => Object.fromEntries(
    cards.map((card) => [card.tipo || card.type, card.billingCycles || {}]),
  ), [cards]);

  const editPeriod = (row, cardId) => {
    setPeriodError('');
    setEditingPeriod({
      cardId,
      card: row.card,
      from: row.cycle ? ymd(row.cycle.start) : '',
      to: row.cycle ? ymd(cycleDisplayEnd(row.cycle)) : '',
      due: row.cycle ? ymd(row.cycle.due) : '',
    });
  };

  const savePeriod = async (event) => {
    event.preventDefault();
    if (savingPeriod) return;
    const { cardId, from, to, due } = editingPeriod;
    setSavingPeriod(true);
    setPeriodError('');
    try {
      const updated = await api.patch(`/cards/${cardId}/billing-cycles/${month}`, { from, to, due });
      onStatementSaved?.(updated);
      setEditingPeriod(null);
    } catch (error) {
      setPeriodError(error?.data?.message || 'No se pudieron guardar las fechas del ciclo.');
    } finally {
      setSavingPeriod(false);
    }
  };

  const creditRows = useMemo(
    () => rows.filter((g) => g.metodoPago === 'credito'),
    [rows],
  );

  const cardKeys = useMemo(() => {
    const registered = new Set(cards.map((card) => card?.tipo || card?.type).filter(Boolean));
    const historical = new Set(creditRows.map((row) => row.tarjeta).filter((card) => card && !registered.has(card)));
    return [...registered, ...[...historical].sort()];
  }, [cards, creditRows]);

  const allocatedCycles = useMemo(() => {
    const [year, m] = month.split('-').map(Number);
    if (!year || !m) return new Map();
    return buildAllocatedCycles({
      rows,
      creditRows,
      cardKeys,
      selectedYear: year,
      selectedMonth: m,
      billingByCard,
      today: new Date(),
    });
  }, [rows, creditRows, cardKeys, month, billingByCard]);

  const selectedRows = useMemo(() => {
    const [year, m] = month.split('-').map(Number);
    if (!year || !m) return [];
    return cardKeys.map((card) => {
      const row = allocatedCycles.get(`${card}:${year}-${pad(m)}`);
      if (row) return row;
      const cycle = getCycle(card, year, m);
      if (!cycle) {
        return {
          card,
          cycle: null,
          items: [],
          totals: { pen: 0, usd: 0, totalPen: 0 },
          usedPen: 0,
          paidPenAmount: 0,
          paidUsdAmount: 0,
          paidPen: 0,
          pendingPenAmount: 0,
          pendingUsdAmount: 0,
          pendingPen: 0,
        };
      }
      return {
        card,
        cycle,
        items: [],
        totals: { pen: 0, usd: 0, totalPen: 0 },
        usedPen: 0,
        paidPenAmount: 0,
        paidUsdAmount: 0,
        paidPen: 0,
        pendingPenAmount: 0,
        pendingUsdAmount: 0,
        pendingPen: 0,
      };
    });
  }, [cardKeys, allocatedCycles, month]);

  const selectedTotal = selectedRows.reduce(
    (acc, row) => {
      acc.pen += row.charges?.pen || 0;
      acc.usd += row.charges?.usd || 0;
      acc.usedPen += row.usedPen || 0;
      acc.refundPen += row.refunds?.pen || 0;
      acc.refundUsd += row.refunds?.usd || 0;
      acc.paidPenAmount += row.paidPenAmount || 0;
      acc.paidUsdAmount += row.paidUsdAmount || 0;
      acc.paidPen += row.paidPen || 0;
      const balance = cycleBalance(row);
      acc.pending.pen += balance.pen;
      acc.pending.usd += balance.usd;
      if (row.carriedOut) acc.overdue = true;
      return acc;
    },
    {
      pen: 0,
      usd: 0,
      usedPen: 0,
      refundPen: 0,
      refundUsd: 0,
      paidPenAmount: 0,
      paidUsdAmount: 0,
      paidPen: 0,
      pending: { pen: 0, usd: 0 },
      overdue: false,
    },
  );

  // Solo la cuota que toca en el mes elegido, no el total de cada deuda.
  const installmentDebts = selectedRows.flatMap((row) => row.items.filter((item) => item.cuotaNumero));
  const installmentTotal = installmentDebts.reduce((acc, item) => {
    acc[item.moneda === 'USD' ? 'usd' : 'pen'] += Number(item.monto || 0);
    return acc;
  }, { pen: 0, usd: 0 });

  const nextMonths = useMemo(() => {
    const [year, m] = month.split('-').map(Number);
    if (!year || !m) return [];
    return [0, 1, 2, 3].map((delta) => {
      const target = addMonths(year, m, delta);
      const ym = `${target.year}-${pad(target.month)}`;
      const total = cardKeys.reduce((sum, card) => {
        const row = allocatedCycles.get(`${card}:${ym}`);
        return sum + Number(row?.pendingPen || 0);
      }, 0);
      return { ym, total };
    });
  }, [cardKeys, allocatedCycles, month]);

  if (detail) {
    return (
      <div hidden={editing}>
        <CardCycleDetail key={`${detail.card}:${detail.month}`} card={detail.card} month={detail.month}
          showPayments={detail.showPayments} onViewChange={(showPayments) => setDetail({ ...detail, showPayments })}
          allocatedCycles={allocatedCycles} onRowUpdated={onRowUpdated}
          onEditExpense={onEditExpense && ((id) => onEditExpense(creditRows.find((row) => row.id === id)))}
          onCreateExpense={onCreateExpense}
          onDeleteExpense={onDeleteExpense && ((id) => onDeleteExpense(creditRows.find((row) => row.id === id)))}
          onNavigate={(month) => setDetail({ ...detail, month })} onBack={() => setDetail(null)} />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-6xl max-h-[90vh] overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
          <div>
            <h3 className="text-xl font-semibold">Pagos por ciclo de facturacion</h3>
            <p className="text-sm text-gray-600">Calcula lo usado segun el periodo de compras y la fecha limite de pago.</p>
          </div>
          <CloseX inline ariaLabel="Cerrar pagos por ciclo" onClick={onClose} />
        </div>

        <div className="max-h-[78vh] overflow-auto p-5 space-y-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <label className="text-sm text-gray-700">
              Mes de pago
              <input
                type="month"
                className="mt-1 block rounded-lg border px-3 py-2 text-sm"
                value={month}
                disabled={savingPeriod}
                onChange={(e) => { setMonth(e.target.value); setEditingPeriod(null); }}
              />
            </label>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 text-sm">
              <div className="rounded-lg border bg-gray-50 px-3 py-2">
                <div className="text-gray-500">Por pagar</div>
                <PendingAmount balance={selectedTotal.pending} overdue={selectedTotal.overdue} />
              </div>
              <div role="group" aria-label="Deudas a cuotas del mes" className="rounded-lg border bg-gray-50 px-3 py-2">
                <div className="text-gray-500">Deudas a cuotas</div>
                <div className="font-semibold">{installmentDebts.length} · {fmtPen(installmentTotal.pen + installmentTotal.usd * TIPO_CAMBIO)}</div>
                <div className="text-xs text-gray-500">
                  {fmtUsd(installmentTotal.usd)} | {fmtPen(installmentTotal.pen)}
                </div>
              </div>
              <div className="rounded-lg border bg-gray-50 px-3 py-2">
                <div className="text-gray-500">Usado</div>
                <div className="font-semibold">{fmtPen(selectedTotal.usedPen)}</div>
                <div className="text-xs text-gray-500">
                  {fmtUsd(selectedTotal.usd)} | {fmtPen(selectedTotal.pen)}
                </div>
              </div>
              <div className="rounded-lg border bg-gray-50 px-3 py-2">
                <div className="text-gray-500">Pagado</div>
                <div className="font-semibold">{fmtPen(selectedTotal.paidPen)}</div>
                <div className="text-xs text-gray-500">
                  {fmtUsd(selectedTotal.paidUsdAmount)} | {fmtPen(selectedTotal.paidPenAmount)}
                </div>
              </div>
              <div className="rounded-lg border bg-gray-50 px-3 py-2">
                <div className="text-gray-500">Reem/Cash</div>
                <div className="font-semibold">{fmtPen(selectedTotal.refundPen + selectedTotal.refundUsd * TIPO_CAMBIO)}</div>
                <div className="text-xs text-gray-500">
                  {fmtUsd(selectedTotal.refundUsd)} | {fmtPen(selectedTotal.refundPen)}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border">
            <div className="border-b bg-gray-50 px-4 py-3">
              <div className="font-semibold">Mes de pago: {monthLabel(month)}</div>
              <div className="text-xs text-gray-500">TC referencial {TIPO_CAMBIO}</div>
            </div>
            <div className="overflow-x-auto">
              <table aria-label="Ciclos por tarjeta" className="min-w-[980px] w-full text-sm">
                <thead className="bg-white text-left text-gray-600">
                  <tr>
                    <th className="p-2">Tarjeta</th>
                    <th className="p-2">Periodo de compras</th>
                    <th className="p-2">Fecha de pago</th>
                    <th className="p-2 text-right">Usado</th>
                    <th className="p-2 text-right">Pagado</th>
                    <th className="p-2 text-right">Reem/Cash</th>
                    <th className="p-2 text-right">Por pagar</th>
                    <th className="p-2 text-right">Movs.</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedRows.map((row) => {
                    const cardId = cards.find((card) => (card.tipo || card.type) === row.card)?.id;
                    return (
                    <tr key={row.card} className="border-t">
                      <td className="p-2 font-semibold">
                        <button type="button" disabled={savingPeriod} onClick={() => setDetail({ card: row.card, month })}
                          className="text-left text-indigo-700 underline decoration-indigo-300 underline-offset-2">
                          {CARD_LABEL[row.card] || row.card}
                        </button>
                      </td>
                      <td className="p-2">
                        <div>{row.cycle ? `${ymd(row.cycle.start)} al ${ymd(cycleDisplayEnd(row.cycle))}` : 'Sin ciclo configurado'}</div>
                        {(row.items.some((item) => item.outsidePeriod) || row.cashbackItems?.some((item) => item.outsidePeriod)) && (
                          <div className="text-xs text-amber-700">Incluye movimientos fuera de periodo</div>
                        )}
                        {cardId && <button type="button" disabled={savingPeriod} onClick={() => editPeriod(row, cardId)} className="text-xs text-indigo-700 underline">
                          Editar fechas
                        </button>}
                      </td>
                      <td className="whitespace-nowrap p-2">
                        {row.cycle ? <time dateTime={ymd(row.cycle.due)}>{fmtDate(row.cycle.due)}</time> : '-'}
                      </td>
                      <td className="p-2 text-right">
                        <div className="font-semibold">{fmtPen(row.usedPen)}</div>
                        <div className="text-xs text-gray-500">
                          {fmtUsd(row.charges?.usd)} | {fmtPen(row.charges?.pen)}
                        </div>
                      </td>
                      <td className="p-2 text-right">
                        <div className="font-semibold text-emerald-700">{fmtPen(row.paidPen)}</div>
                        <div className="text-xs text-gray-500">
                          {fmtUsd(row.paidUsdAmount)} | {fmtPen(row.paidPenAmount)}
                        </div>
                      </td>
                      <td className="p-2 text-right">
                        <div className="font-semibold">{fmtPen((row.refunds?.pen || 0) + (row.refunds?.usd || 0) * TIPO_CAMBIO)}</div>
                        <div className="text-xs text-gray-500">
                          {fmtUsd(row.refunds?.usd)} | {fmtPen(row.refunds?.pen)}
                        </div>
                      </td>
                      <td className="p-2 text-right">
                        <PendingAmount balance={cycleBalance(row)} overdue={row.carriedOut} />
                        {row.carriedIn && <div className="text-xs text-amber-700">Saldo anterior: {fmtBalance(row.carriedIn)}</div>}
                      </td>
                      <td className="p-2 text-right">{row.items.length + (row.cashbackItems?.length || 0)}</td>
                    </tr>
                    );
                  })}
                  {selectedRows.length === 0 && (
                    <tr>
                      <td className="p-3 text-gray-500" colSpan={8}>No hay tarjetas ni consumos de credito.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {editingPeriod && (
              <form onSubmit={savePeriod} className="grid gap-2 border-t bg-white p-3 text-sm">
                <div className="font-semibold">Fechas de {CARD_LABEL[editingPeriod.card] || editingPeriod.card}</div>
                <div className="flex flex-wrap gap-3">
                  {[['from', 'Inicio'], ['to', 'Cierre'], ['due', 'Vencimiento']].map(([field, label]) => (
                    <label key={field} className="grid gap-1">
                      {label}
                      <input type="date" required value={editingPeriod[field]} disabled={savingPeriod}
                        onChange={(event) => setEditingPeriod((current) => ({ ...current, [field]: event.target.value }))}
                        className="rounded border px-2 py-1" />
                    </label>
                  ))}
                </div>
                {periodError && <div role="alert" className="text-red-700">{periodError}</div>}
                <div className="flex gap-3">
                  <button type="submit" disabled={savingPeriod} aria-busy={savingPeriod} className="rounded bg-indigo-700 px-3 py-1 text-white">{savingPeriod ? 'Guardando…' : 'Guardar fechas'}</button>
                  <button type="button" disabled={savingPeriod} onClick={() => setEditingPeriod(null)} className="px-2 text-gray-700">Cancelar</button>
                </div>
              </form>
            )}
          </div>

          <div>
            <div className="mb-2 text-sm font-semibold text-gray-800">Proximos meses</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {nextMonths.map((row) => (
                <div key={row.ym} className="rounded-xl border bg-gray-50 p-3">
                  <div className="text-sm text-gray-600">{monthLabel(row.ym)}</div>
                  <div className="mt-1 text-lg font-semibold">{fmtPen(row.total)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
