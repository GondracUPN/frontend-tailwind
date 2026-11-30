import React, { useMemo, useState } from 'react';
import api, { API_URL } from '../api';
import { isCardRefundExpense, visibleExpenseDetail } from '../utils/expenseConcepts';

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
  d.toLocaleDateString('es-PE', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
const fmtPen = (value) => `S/ ${Number(value || 0).toFixed(2)}`;
const fmtUsd = (value) => `$ ${Number(value || 0).toFixed(2)}`;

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

const isCardRefundOrCashback = (g) =>
  g?.metodoPago === 'credito'
  && (String(g?.concepto || '').trim().toLowerCase() === 'cashback' || isCardRefundExpense(g));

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

export const buildAllocatedCycles = ({ rows, creditRows, cardKeys, selectedYear, selectedMonth, billingByCard = {} }) => {
  const dates = rows.map((g) => parseYmd(g.fecha)).filter(Boolean);
  const minDate = dates.length ? new Date(Math.min(...dates.map((d) => d.getTime()))) : makeDate(selectedYear, selectedMonth, 1);
  const startMonth = addMonths(minDate.getFullYear(), minDate.getMonth() + 1, -2);
  const longestInstallmentPlan = creditRows.reduce(
    (max, row) => Math.max(max, Math.max(1, Math.floor(Number(row.cuotasMeses) || 1))),
    1,
  );
  // Conserva suficientes ciclos futuros para que ninguna cuota quede truncada.
  const endMonth = addMonths(selectedYear, selectedMonth, Math.max(4, longestInstallmentPlan));
  const months = monthsBetween(startMonth, endMonth);

  const allByKey = new Map();
  cardKeys.forEach((card) => {
    const configurations = billingByCard[card] || {};
    const isAutomaticIoCashback = (row) => cardCycleKey(card) === 'io' && isCardRefundOrCashback(row)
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
        // Si el usuario decidio a que facturacion entra la compra, manda sobre la fecha.
        const overrideIndex = g.cicloOverride
          ? cycles.findIndex((cycle) => cycle.ym === g.cicloOverride)
          : -1;
        const manualPeriodIndex = cycles.findIndex((entry) =>
          entry.manualPeriod && isDateInCycle(purchaseDate, entry.cycle));
        const baseCycleIndex = overrideIndex >= 0 ? overrideIndex : manualPeriodIndex >= 0
          ? manualPeriodIndex
          : cycles.findIndex((entry) => isDateInCycle(purchaseDate, entry.cycle));
        if (baseCycleIndex < 0) return;
        const installmentCount = Math.max(1, Math.floor(Number(g.cuotasMeses) || 1));
        const amounts = installmentAmounts(g.monto, installmentCount);
        const isRefund = isCardRefundOrCashback(g);
        amounts.forEach((rawAmount, installmentIndex) => {
          const target = cycles[baseCycleIndex + installmentIndex];
          if (!target) return;
          const amount = isRefund ? -Math.abs(rawAmount) : rawAmount;
          const allocatedItem = installmentCount > 1
            ? {
                ...g,
                monto: amount,
                montoOriginal: Number(g.monto || 0) || 0,
                cuotaNumero: installmentIndex + 1,
                cuotasMeses: installmentCount,
              }
            : isRefund ? { ...g, monto: amount } : g;
          target.items.push(allocatedItem);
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
        };
      })
      .filter((p) => p.amount > 0)
      .sort((a, b) => a.date.getTime() - b.date.getTime());

    payments.forEach((payment) => {
      let remaining = payment.amount;
      const pendingKey = payment.currency === 'USD' ? 'pendingUsdAmount' : 'pendingPenAmount';
      const paidKey = payment.currency === 'USD' ? 'paidUsdAmount' : 'paidPenAmount';
      const currency = payment.currency === 'USD' ? 'usd' : 'pen';
      for (const cycle of cycles) {
        if (remaining <= 0) break;
        if (cycle[pendingKey] <= 0) continue;
        const applied = Math.min(cycle[pendingKey], remaining);
        if (payment.refund) cycle.refunds[currency] += applied;
        else cycle[paidKey] = +(cycle[paidKey] + applied).toFixed(2);
        cycle[pendingKey] = +(cycle[pendingKey] - applied).toFixed(2);
        remaining = +(remaining - applied).toFixed(2);
      }
      if (payment.refund && remaining > 0) {
        const cycle = cycles.find((entry) => entry.manualPeriod && isDateInCycle(payment.date, entry.cycle))
          || cycles.find((entry) => isDateInCycle(payment.date, entry.cycle));
        if (cycle) cycle.refunds[currency] += remaining;
      }
    });

    cycles.forEach((cycle) => {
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

const cycleMonthForDate = (card, date, configurations = {}) => {
  if (!date) return null;
  for (const delta of [-1, 0, 1, 2, 3]) {
    const { year, month } = addMonths(date.getFullYear(), date.getMonth() + 1, delta);
    const ym = `${year}-${pad(month)}`;
    const cycle = storedCycle(configurations[ym]) || getCycle(card, year, month);
    if (cycle && isDateInCycle(date, cycle)) return ym;
  }
  return null;
};

export const cycleOptionsForMovement = ({ card, year, month, row, boundary, configurations }) => {
  const selected = addMonths(year, month, 0);
  const current = `${selected.year}-${pad(selected.month)}`;
  const dateCycle = cycleMonthForDate(card, parseYmd(row?.fecha), configurations);
  let months;
  if (isCardRefundOrCashback(row)) {
    if (!dateCycle) return [];
    const [cashbackYear, cashbackMonth] = dateCycle.split('-').map(Number);
    const next = addMonths(cashbackYear, cashbackMonth, 1);
    months = [dateCycle, `${next.year}-${pad(next.month)}`];
  } else if (boundary === 'Dia antes del inicio' || boundary === 'Primer dia') {
    const previous = addMonths(year, month, -1);
    months = [`${previous.year}-${pad(previous.month)}`, current];
  } else if (boundary) {
    const next = addMonths(year, month, 1);
    months = [current, `${next.year}-${pad(next.month)}`];
  } else if (dateCycle) {
    const [baseYear, baseMonth] = dateCycle.split('-').map(Number);
    const next = addMonths(baseYear, baseMonth, 1);
    months = [dateCycle, `${next.year}-${pad(next.month)}`];
  } else {
    months = [current];
  }
  return [...new Set([...months, row?.cicloOverride].filter(Boolean))].sort().filter((ym) => {
    const [targetYear, targetMonth] = ym.split('-').map(Number);
    return configurations?.[ym] || getCycle(card, targetYear, targetMonth);
  });
};

// Compras de una tarjeta cerca de los limites del ciclo del mes de pago elegido:
// un dia antes del inicio, el inicio, un dia antes del cierre, el cierre y el dia
// siguiente al cierre. Tambien las que el usuario ya movio a/desde este ciclo.
export const findBoundaryPurchases = ({ creditRows, card, year, month, configurations }) => {
  const ym = `${year}-${pad(month)}`;
  const cycle = storedCycle(configurations?.[ym]) || getCycle(card, year, month);
  if (!cycle) return [];
  const displayEnd = cycleDisplayEnd(cycle);
  const boundaryDays = new Map([
    [ymd(addDays(cycle.start, -1)), 'Dia antes del inicio'],
    [ymd(cycle.start), 'Primer dia'],
    [ymd(addDays(displayEnd, -1)), 'Dia antes del cierre'],
    [ymd(displayEnd), 'Ultimo dia'],
    [ymd(addDays(displayEnd, 1)), 'Dia despues del cierre'],
  ]);
  return creditRows
    .filter((g) => normalizeCard(g.tarjeta) === normalizeCard(card))
    .map((g) => {
      const date = parseYmd(g.fecha);
      return date ? { row: g, date, boundary: boundaryDays.get(ymd(date)), dateCycle: cycleMonthForDate(card, date, configurations) } : null;
    })
    .filter((item) => item && (item.boundary || item.row.cicloOverride === ym || (isCardRefundOrCashback(item.row) && item.dateCycle === ym)))
    .sort((a, b) => a.date.getTime() - b.date.getTime());
};

export default function ModalCiclosTarjeta({ rows = [], cards = [], onClose, onRowUpdated, onStatementSaved }) {
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`);
  const [savingId, setSavingId] = useState(null);
  const [overrideError, setOverrideError] = useState('');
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

  const saveCicloOverride = async (row, value) => {
    setSavingId(row.id);
    setOverrideError('');
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_URL}/gastos/${row.id}/ciclo`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ cicloOverride: value || null }),
      });
      if (!res.ok) throw new Error(await res.text());
      const updated = await res.json();
      onRowUpdated?.(updated);
    } catch (e) {
      setOverrideError('No se pudo guardar la facturacion de la compra.');
    } finally {
      setSavingId(null);
    }
  };

  const creditRows = useMemo(
    () => rows.filter((g) => g.metodoPago === 'credito'),
    [rows],
  );

  const cardKeys = useMemo(() => {
    const set = new Set();
    cards.forEach((c) => {
      const card = c?.tipo || c?.type;
      if (card) set.add(card);
    });
    creditRows.forEach((g) => g.tarjeta && set.add(g.tarjeta));
    return Array.from(set.values()).filter(Boolean).sort();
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
    });
  }, [rows, creditRows, cardKeys, month, billingByCard]);

  const boundaryPurchases = useMemo(() => {
    const [year, m] = month.split('-').map(Number);
    if (!year || !m) return [];
    return cardKeys.flatMap((card) => findBoundaryPurchases({ creditRows, card, year, month: m, configurations: billingByCard[card] })
      .map((item) => ({ ...item, card })));
  }, [cardKeys, creditRows, month, billingByCard]);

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
      acc.pendingPenAmount += row.pendingPenAmount || 0;
      acc.pendingUsdAmount += row.pendingUsdAmount || 0;
      acc.pendingPen += row.pendingPen || 0;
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
      pendingPenAmount: 0,
      pendingUsdAmount: 0,
      pendingPen: 0,
    },
  );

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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-6xl max-h-[90vh] overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
          <div>
            <h3 className="text-xl font-semibold">Pagos por ciclo de facturacion</h3>
            <p className="text-sm text-gray-600">Calcula lo usado segun el periodo de compras y la fecha limite de pago.</p>
          </div>
          <button className="text-gray-500 hover:text-gray-800" onClick={onClose}>x</button>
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
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-sm">
              <div className="rounded-lg border bg-gray-50 px-3 py-2">
                <div className="text-gray-500">Por pagar</div>
                <div className="font-semibold">{fmtPen(selectedTotal.pendingPen)}</div>
                <div className="text-xs text-gray-500">
                  {fmtUsd(selectedTotal.pendingUsdAmount)} | {fmtPen(selectedTotal.pendingPenAmount)}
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
              <table className="min-w-[980px] w-full text-sm">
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
                      <td className="p-2 font-semibold">{CARD_LABEL[row.card] || row.card}</td>
                      <td className="p-2">
                        <div>{row.cycle ? `${ymd(row.cycle.start)} al ${ymd(cycleDisplayEnd(row.cycle))}` : 'Sin ciclo configurado'}</div>
                        {cardId && <button type="button" disabled={savingPeriod} onClick={() => editPeriod(row, cardId)} className="text-xs text-indigo-700 underline">
                          Editar fechas
                        </button>}
                      </td>
                      <td className="p-2">{row.cycle ? fmtDate(row.cycle.due) : '-'}</td>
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
                        <div className="font-semibold">{fmtPen(row.pendingPen)}</div>
                        <div className="text-xs text-gray-500">
                          {fmtUsd(row.pendingUsdAmount)} | {fmtPen(row.pendingPenAmount)}
                        </div>
                      </td>
                      <td className="p-2 text-right">{row.items.length}</td>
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
                  <button type="submit" disabled={savingPeriod} className="rounded bg-indigo-700 px-3 py-1 text-white">Guardar fechas</button>
                  <button type="button" disabled={savingPeriod} onClick={() => setEditingPeriod(null)} className="px-2 text-gray-700">Cancelar</button>
                </div>
              </form>
            )}
          </div>

          <details className="rounded-xl border bg-white">
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-800">
              Compras en días límite, devoluciones y cashback ({boundaryPurchases.length})
            </summary>
            <div className="border-t">
              <p className="px-4 py-2 text-xs text-gray-500">
                Elige el ciclo de las compras en días límite, devoluciones y cashback. «Según fecha» usa el período normal. En IO conserva la distribución automática de la deuda.
              </p>
              {overrideError && <p className="px-4 pb-2 text-xs text-red-600">{overrideError}</p>}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="bg-gray-50 text-left text-gray-600">
                    <tr>
                      <th className="p-2">Fecha</th>
                      <th className="p-2">Tarjeta</th>
                      <th className="p-2">Limite</th>
                      <th className="p-2">Detalle</th>
                      <th className="p-2 text-right">Monto</th>
                      <th className="p-2">Entra en</th>
                    </tr>
                  </thead>
                  <tbody>
                    {boundaryPurchases.map(({ row, date, boundary, card }) => {
                      const isRefund = isCardRefundExpense(row);
                      const isRefundOrCashback = isCardRefundOrCashback(row);
                      const amount = isRefundOrCashback ? -Math.abs(Number(row.monto)) : row.monto;
                      return (
                      <tr key={`${card}-${row.id}`} className="border-t">
                        <td className="p-2">{ymd(date)}</td>
                        <td className="p-2">{CARD_LABEL[card] || card}</td>
                        <td className="p-2 text-gray-600">{isRefund ? 'Devolución' : isRefundOrCashback ? 'Cashback' : boundary || 'Movida manualmente'}</td>
                        <td className="p-2">{visibleExpenseDetail(row, isRefund ? '—' : row.concepto)}</td>
                        <td className="p-2 text-right">
                          {row.moneda === 'USD' ? fmtUsd(amount) : fmtPen(amount)}
                        </td>
                        <td className="p-2">
                          <select
                            aria-label={`Facturación del movimiento ${row.id}`}
                            className="rounded border px-2 py-1 text-sm"
                            value={row.cicloOverride || ''}
                            disabled={savingId === row.id || !row.id}
                            onChange={(e) => saveCicloOverride(row, e.target.value)}
                          >
                            <option value="">Según fecha</option>
                            {cycleOptionsForMovement({ card, year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)), row, boundary, configurations: billingByCard[card] }).map((ym) => (
                              <option key={ym} value={ym}>Pago de {monthLabel(ym)}</option>
                            ))}
                          </select>
                        </td>
                      </tr>
                      );
                    })}
                    {boundaryPurchases.length === 0 && (
                      <tr><td className="p-3 text-gray-500" colSpan={6}>No hay compras en los dias limite de este ciclo.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </details>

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
