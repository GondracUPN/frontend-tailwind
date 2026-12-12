import VentaResolutionModal from '../components/VentaResolutionModal';
import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import api from '../api';
import EditarIngresoVenta from '../components/ventas/EditarIngresoVenta';

import ModalGastoDebito from '../components/ModalGastoDebito';
import ModalGastoCredito from '../components/ModalGastoCredito';
import ModalTarjetas from '../components/ModalTarjetas';
import { CARD_GRID_CLASS } from '../components/OrdenTarjetas';
import ModalCuotasYGastos from '../components/ModalCuotasYGastos';
import ModalEditarGasto from '../components/ModalEditarGasto';
import ModalCobroVenta from '../components/ModalCobroVenta';
import ModalEditarVentaIngreso from '../components/ModalEditarVentaIngreso';
import PanelVentaCuotas from '../components/ventas/PanelVentaCuotas';
import DExtraPanel from '../components/DExtraPanel';
import ModalDeudaManual from '../components/ModalDeudaManual';
import { archiveClientLoan, ModalDevolucionPrestamo } from '../components/PrestamoClienteForms';
import ModalEditarEfectivo from '../components/ModalEditarEfectivo';
import PrestamosPanel from '../components/PrestamosPanel';
import ModalAnalisisGastosMes from '../components/ModalAnalisisGastosMes';
import ModalCiclosTarjeta from '../components/ModalCiclosTarjeta';
import ModalImportarOperacionBancaria from '../components/ModalImportarOperacionBancaria';
import { buildExpenseConceptCategoryMap, isCreditRefundExpense, isIncomeExpenseConcept, isLoanReturnConcept, isLoanToClientConcept, LOAN_TO_CLIENT, MANUAL_DEBT, normalizeExpenseConcept, visibleExpenseDetail, visibleExpenseNotes } from '../utils/expenseConcepts';
import { getAnalyticsSummary } from '../services/analytics';
import { EXPENSE_CONCEPTS_CHANGED, getExpenseConcepts } from '../services/expenseConceptCatalog';
import { notifyGastosChanged, subscribeGastosChanges } from '../utils/gastosSync';
import { notifySalesChanged } from '../utils/salesSync';
import { hideMonthlyExpense } from '../utils/monthlyExpenses';
import { getPending500 } from '../utils/pending500';
import { buildExtraDebts, debtCurrencySymbol } from '../utils/extraDebts';
import { setStoredValue } from '../utils/storageEvents';

const ModalGastoCreditoMasivo = lazy(() => import('../components/ModalGastoCreditoMasivo'));


  const fmtMoney = (moneda, monto) => {
  const n = Number(monto);
  if (!isFinite(n)) return '-';
  const symbol = moneda === 'USD' ? '$' : 'S/';
  return `${symbol} ${n.toFixed(2)}`;
};

const CARD_LABEL = {
  interbank: 'Interbank',
  bcp: 'BCP',
  bcp_amex: 'BCP Amex',
  bcp_visa: 'BCP Visa',
  visa_qore: 'Visa Qore',
  bbva: 'BBVA',
  io: 'IO',
  saga: 'Saga',
  efectivo: 'Efectivo',
};

const INVESTMENT_EXCLUDED_CARD_TYPES = new Set(['interbank', 'bbva']);
const debitFilterConcept = (concept) => isLoanToClientConcept(concept) ? LOAN_TO_CLIENT : normalizeExpenseConcept(concept);
const LOAN_ACTION_CLASS = 'inline-flex h-7 w-7 items-center justify-center rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-50';

const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutos
const CACHE_VERSION = 4;

const fmtUsd = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '$ 0.00';
  return `$ ${n.toFixed(2)}`;
};

const fmtPen = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 'S/ 0.00';
  return `S/ ${n.toFixed(2)}`;
};

export const receivedIncomeAmount = (gasto) => {
  if (gasto?.salePaymentType) return Number(gasto.saleReceivedAmount) || 0;
  const quantity = Number(gasto?.cantidad500);
  return Number.isInteger(quantity) && quantity > 0
    ? quantity * 500
    : Number(gasto?.monto) || 0;
};

export const debitPendingBalance = (gasto) => {
  if (['debt', 'card', 'cash'].includes(gasto?.salePaymentType)) {
    return { label: gasto.salePaymentType === 'cash' && !gasto.saleClientDebt ? 'Por depositar' : gasto.salePaymentType === 'debt' ? 'x500' : 'Deuda', amount: Math.max(0, Number(gasto.monto || 0) - Number(gasto.saleReceivedAmount || 0)) };
  }
  if (Number(gasto?.cantidad500) > 0) {
    return { label: 'x500', amount: getPending500(gasto.monto, gasto.cantidad500).amount };
  }
  return null;
};

// Una reserva con varios pagos se muestra como una sola venta: lo cobrado hasta hoy y, debajo, lo que falta.
export const groupAdvanceRows = (rows, advanceDetails = {}, extraDebts = []) => {
  const advanceIdOf = (row) => String(row.notas || '').match(/^__SALE_ADVANCE__:(\d+):\d+$/)?.[1] || null;
  const saleToAdvance = new Map();
  rows.forEach((row) => {
    const id = advanceIdOf(row);
    const ventaId = id && (advanceDetails[id]?.ventaId || row.saleId);
    if (ventaId) saleToAdvance.set(Number(ventaId), id);
  });
  const historicalAdvanceIdOf = (row) => {
    if (row.saleId != null || row.concepto !== 'ingreso') return null;
    const matches = Object.entries(advanceDetails).filter(([, detail]) => {
      if (!detail.ventaId || !detail.productoId) return false;
      const canonical = `__SALE_INCOME__:${detail.productoId}:${detail.ventaId}`;
      const legacy = `__SALE_INCOME__:${detail.productoId}`;
      const reference = String(row.notas || '');
      const variants = (base) => [base, ...['direct', 'card', 'debt', 'cash'].map((type) => `${base}:${type}`)];
      return variants(canonical).includes(reference) || (
        [String(detail.productoId), ...variants(legacy)].includes(reference)
        && String(row.fecha).slice(0, 10) === String(detail.fechaVenta).slice(0, 10)
      );
    });
    return matches.length === 1 ? matches[0][0] : null;
  };
  const groups = new Map();
  const output = [];
  rows.forEach((row) => {
    const id = advanceIdOf(row) || (row.saleId && saleToAdvance.get(Number(row.saleId))) || historicalAdvanceIdOf(row);
    if (!id) { output.push(row); return; }
    if (!groups.has(id)) {
      const group = { adelantoId: Number(id), rows: [] };
      groups.set(id, group);
      output.push({ ...row, id: `advance-${id}`, __advanceGroup: group });
    }
    groups.get(id).rows.push(row);
  });
  return output.map((row) => {
    const group = row.__advanceGroup;
    if (!group) return row;
    const detail = advanceDetails[group.adelantoId];
    const openDebt = extraDebts.find((debt) => debt.id === `advance-${group.adelantoId}`);
    const creditRows = group.rows.filter((item) => ['card', 'debt', 'cash'].includes(item.salePaymentType));
    const creditPending = creditRows.reduce((sum, item) => sum + Number(debitPendingBalance(item)?.amount || 0), 0);
    const hasSummary = detail && Number.isFinite(Number(detail.cobrado)) && Number.isFinite(Number(detail.falta));
    const share = String(detail?.producto?.vendedor || '').toLowerCase() === 'ambos' ? 0.5 : 1;
    const banks = [...new Set((hasSummary ? detail.pagos?.map((item) => item.banco) : group.rows.map((item) => item.tarjeta))?.filter(Boolean))];
    return {
      ...row,
      saleSku: group.rows.find((item) => item.saleSku)?.saleSku || detail?.producto?.codigo || row.saleSku,
      saleId: group.rows.find((item) => item.saleId)?.saleId || detail?.ventaId || null,
      tarjeta: banks.length === 1 ? banks[0] : 'Varias',
      __advanceGroup: {
        ...group,
        received: hasSummary ? Math.round(Number(detail.cobrado) * share * 100) / 100 : group.rows.reduce((sum, item) => sum + Number(receivedIncomeAmount(item) || 0), 0),
        pending: hasSummary ? Math.round(Number(detail.falta) * share * 100) / 100 : openDebt ? Number(openDebt.pending || 0) : creditPending,
        paid: Boolean(hasSummary && detail.estado !== 'cancelado' && Number(detail.falta) === 0 && Number(detail.cobrado) >= Number(detail.precio)),
        summaryKnown: Boolean(hasSummary),
        total: hasSummary ? Math.round(Number(detail.precio) * share * 100) / 100 : null,
        collectRow: openDebt ? null : creditRows.find((item) => Number(debitPendingBalance(item)?.amount || 0) > 0) || null,
        open: Boolean(openDebt),
      },
    };
  });
};


const fmtSignedMoney = (moneda, monto, sign) => {
  const n = Math.abs(Number(monto));
  if (!Number.isFinite(n)) return '-';
  const symbol = moneda === 'USD' ? '$' : 'S/';
  return `${sign} ${symbol} ${n.toFixed(2)}`;
};

const formatExpenseDate = (value) => {
  const match = String(value || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value || '-');
};

export const buildCreditExpensesText = (rows, options = {}) => {
  const list = Array.isArray(rows) ? rows : [];
  const conceptLabel = typeof options.conceptLabel === 'function'
    ? options.conceptLabel
    : (value) => String(value || '-').replace(/_/g, ' ');
  const range = options.from || options.to
    ? `Periodo: ${options.from ? formatExpenseDate(options.from) : 'inicio'} al ${options.to ? formatExpenseDate(options.to) : 'hoy'}`
    : 'Periodo: todas las fechas';
  const lines = ['Gastos de tarjeta de crédito', range, ''];
  let totalPen = 0;
  let totalUsd = 0;

  list.forEach((row, index) => {
    const isRefund = isCreditRefundExpense(row);
    const amount = Math.abs(Number(row?.monto || 0)) * (isRefund ? -1 : 1);
    if (row?.moneda === 'USD') totalUsd += amount;
    else totalPen += amount;
    const card = CARD_LABEL[row?.tarjeta] || row?.tarjeta || '-';
    const notes = visibleExpenseDetail(row);
    const concept = isRefund ? 'Reembolso' : conceptLabel(row?.concepto, row?.metodoPago);
    lines.push(`${index + 1}. ${formatExpenseDate(row?.fecha)} | ${card} | ${concept} | ${notes} | ${fmtSignedMoney(row?.moneda, amount, amount < 0 ? '-' : '+')}`);
  });

  if (!list.length) lines.push('Sin movimientos en este rango.');
  lines.push('', `Total PEN: ${fmtPen(totalPen)}`, `Total USD: ${fmtUsd(totalUsd)}`, `Movimientos: ${list.length}`);
  return lines.join('\n');
};

const parseUsdAmountsText = (value) => {
  const matches = String(value || '').match(/-?\d+(?:[.,]\d+)?/g) || [];
  return matches.reduce((sum, raw) => {
    const n = Number(String(raw).replace(',', '.'));
    return Number.isFinite(n) ? sum + n : sum;
  }, 0);
};

const parsePositiveAmountsText = (value) => {
  const matches = String(value || '').match(/\d+(?:[.,]\d+)?/g) || [];
  return matches
    .map((raw) => Number(String(raw).replace(',', '.')))
    .filter((n) => Number.isFinite(n) && n > 0);
};

const normalizeSellerSlug = (value) => {
  const raw = String(value || '').trim().toLowerCase();
  if (raw.includes('gonzalo')) return 'gonzalo';
  if (raw.includes('renato')) return 'renato';
  if (raw === 'ambos') return 'ambos';
  return '';
};

const sellerLabel = (slug) => {
  if (slug === 'gonzalo') return 'Gonzalo';
  if (slug === 'renato') return 'Renato';
  return '';
};

export default function GastosPanel({ userId: externalUserId, setVista }) {
  const [rows, setRows] = useState([]);
  const [returnSaleId, setReturnSaleId] = useState(null);
  const [cardsSummary, setCardsSummary] = useState([]);
  const [wallet, setWallet] = useState({ efectivoPen: 0, efectivoUsd: 0 });
  const [loans, setLoans] = useState(null);
  const [expenseConcepts, setExpenseConcepts] = useState([]);
  const [conceptCategories, setConceptCategories] = useState({});
  const [loading, setLoading] = useState(true);
  const [isInitialLoadDone, setIsInitialLoadDone] = useState(false);
  const [err, setErr] = useState('');

  // Modales
  const [showDeb, setShowDeb] = useState(false);
  const [showCre, setShowCre] = useState(false);
  const [showCreBulk, setShowCreBulk] = useState(false);
  const [showDebBulk, setShowDebBulk] = useState(false);
  const [showTar, setShowTar] = useState(false);
  const [savedCardOrder, setSavedCardOrder] = useState(null);
  const [showCG, setShowCG] = useState(false);
  const [showAnalisisMes, setShowAnalisisMes] = useState(false);
  const [showCiclosTarjeta, setShowCiclosTarjeta] = useState(false);
  const [showEfec, setShowEfec] = useState(false);
  const [showBankImport, setShowBankImport] = useState(false);
  const [showDExtra, setShowDExtra] = useState(false);
  const [repayingLoanId, setRepayingLoanId] = useState(null);
  const [payingManualDebtId, setPayingManualDebtId] = useState(null);
  const [archivingLoan, setArchivingLoan] = useState(null);
  const [loanArchiveError, setLoanArchiveError] = useState(null);
  const [activeAdelantos, setActiveAdelantos] = useState([]);
  const [showLinePlanner, setShowLinePlanner] = useState(false);
  const [showCompraBudget, setShowCompraBudget] = useState(false);
  const [compraBudgetLoading, setCompraBudgetLoading] = useState(false);
  const [compraBudgetError, setCompraBudgetError] = useState('');
  const [compraBudget, setCompraBudget] = useState(null);
  const [compraBudgetTc, setCompraBudgetTc] = useState('3.5');
  const [compraBudgetThirdParty, setCompraBudgetThirdParty] = useState('');
  const [compraBudgetExtras, setCompraBudgetExtras] = useState('');
  const [showCompraBudgetTotals, setShowCompraBudgetTotals] = useState(false);
  const [compraBudgetCustomPct, setCompraBudgetCustomPct] = useState('20');
  const [linePlannerAmount, setLinePlannerAmount] = useState('');
  const [editingGasto, setEditingGasto] = useState(null);
  const [collectingSale, setCollectingSale] = useState(null);
  const [editingSaleId, setEditingSaleId] = useState(null);
  const [editingAdvance, setEditingAdvance] = useState(null);
  const [advanceDetails, setAdvanceDetails] = useState({});
  const advanceIdsSignature = [...new Set(rows.map((row) => String(row.notas || '').match(/^__SALE_ADVANCE__:(\d+):/)?.[1]).filter(Boolean))].sort((a, b) => Number(a) - Number(b)).join(',');
  useEffect(() => {
    let current = true;
    const loadDetails = () => {
      if (!advanceIdsSignature) { setAdvanceDetails({}); return; }
      api.post('/ventas/adelantos/resumen', { ids: advanceIdsSignature.split(',').map(Number) })
        .then((data) => { if (current) setAdvanceDetails(Object.fromEntries((Array.isArray(data) ? data : []).map((row) => [String(row.id), row]))); })
        .catch(() => {});
    };
    loadDetails();
    const unsubscribe = subscribeGastosChanges(loadDetails);
    return () => { current = false; unsubscribe(); };
  }, [advanceIdsSignature]);
  const [debitConceptFilter, setDebitConceptFilter] = useState('all');
  const [debitPaymentCardFilter, setDebitPaymentCardFilter] = useState('all');
  const [creditCardFilter, setCreditCardFilter] = useState('all');
  const [creditCurrencyFilter, setCreditCurrencyFilter] = useState('all');
  const [creditDateFrom, setCreditDateFrom] = useState('');
  const [creditDateTo, setCreditDateTo] = useState('');
  const [showCreditText, setShowCreditText] = useState(false);
  const [mobileExpenseTab, setMobileExpenseTab] = useState('debito');
  const [creditTextCopied, setCreditTextCopied] = useState(false);
  const [creditTextError, setCreditTextError] = useState('');

  const token = localStorage.getItem('token');
  const user = useMemo(() => {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localStorage.getItem('user')]);
  const isAdmin = user?.role === 'admin';
  const targetUserId = isAdmin ? (externalUserId ?? user?.id) : user?.id;
  const externalConceptUserId = isAdmin && String(targetUserId) !== String(user?.id) ? targetUserId : undefined;
  const cardOrderKey = `gastos:tarjetas-orden:${targetUserId ?? 'self'}`;
  const cardOrder = useMemo(() => {
    if (savedCardOrder?.key === cardOrderKey) return savedCardOrder.ids;
    try {
      const stored = JSON.parse(localStorage.getItem(cardOrderKey));
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  }, [cardOrderKey, savedCardOrder]);
  const orderedCards = useMemo(() => {
    const positions = new Map(cardOrder.map((id, index) => [id, index]));
    return [...cardsSummary].sort((a, b) =>
      (positions.get(String(a.id)) ?? cardOrder.length) - (positions.get(String(b.id)) ?? cardOrder.length),
    );
  }, [cardsSummary, cardOrder]);

  const moveCard = (id, targetId) => {
    const ids = orderedCards.map((card) => String(card.id));
    const from = ids.indexOf(id);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    // Intercambia las dos tarjetas; las demás no se mueven.
    [ids[from], ids[to]] = [ids[to], ids[from]];
    setSavedCardOrder({ key: cardOrderKey, ids });
    try { setStoredValue(cardOrderKey, JSON.stringify(ids)); } catch { /* Conserva el orden durante la sesión. */ }
  };
  const selectedUser = useMemo(() => {
    if (String(targetUserId || '') === String(user?.id || '')) return user;
    try {
      const stored = JSON.parse(localStorage.getItem('gastos:selectedUser') || 'null');
      if (stored && String(stored.id || '') === String(targetUserId || '')) return stored;
    } catch {}
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUserId, user?.id, user?.username]);
  const targetSellerSlug = selectedUser?.role === 'admin'
    ? 'gonzalo'
    : normalizeSellerSlug(selectedUser?.username || user?.username || '');
  const extraDebts = useMemo(() => buildExtraDebts(rows, activeAdelantos, targetSellerSlug), [rows, activeAdelantos, targetSellerSlug]);
  const loansById = useMemo(() => new Map(extraDebts.filter((debt) => debt.loanId)
    .map((debt) => [String(debt.loanId), debt])), [extraDebts]);
  const repayingLoan = loansById.get(repayingLoanId);
  const payingManualDebt = extraDebts.find((debt) => debt.manualDebtId === payingManualDebtId);
  const targetOwnerName = sellerLabel(targetSellerSlug)
    || selectedUser?.username
    || user?.username
    || 'este usuario';
  const cacheKey = useMemo(() => `gastos-panel-cache:${targetUserId ?? 'self'}`, [targetUserId]);
  const rememberTargetUser = () => {
    if (targetUserId == null) return;
    try {
      localStorage.setItem('gastos:selectedUserId', String(targetUserId));
    } catch {}
  };

  const TIPO_CAMBIO = 3.7;

  const sortRows = (list) => {
    return [...list].sort((a, b) => {
      if (a.fecha === b.fecha) return Number(b.id || 0) - Number(a.id || 0);
      return String(b.fecha || '').localeCompare(String(a.fecha || ''));
    });
  };

  const cardsTotals = useMemo(() => {
    const pen = (cardsSummary || []).reduce((acc, c) => acc + Number(c.usedPen || 0), 0);
    const usd = (cardsSummary || []).reduce((acc, c) => acc + Number(c.usedUsd || 0), 0);
    return {
      pen: pen.toFixed(2),
      usd: usd.toFixed(2),
      totalPen: (pen + usd * TIPO_CAMBIO).toFixed(2),
    };
  }, [cardsSummary]);

  const cardsLineUsable = useMemo(() => {
    const pen = (cardsSummary || []).reduce((sum, c) => {
      if (INVESTMENT_EXCLUDED_CARD_TYPES.has(String(c.tipo || '').toLowerCase())) return sum;
      return sum + (Number(c.available) || 0);
    }, 0);
    return {
      pen,
      usd: pen / TIPO_CAMBIO,
    };
  }, [cardsSummary]);

  const linePlanner = useMemo(() => {
    const purchasesUsd = parsePositiveAmountsText(linePlannerAmount);
    const purchases = purchasesUsd.map((usd, index) => ({
      id: index + 1,
      usd,
      pen: usd * TIPO_CAMBIO,
    }));
    const purchaseUsd = purchases.reduce((sum, item) => sum + item.usd, 0);
    const purchasePen = purchaseUsd * TIPO_CAMBIO;
    const cards = (cardsSummary || [])
      .filter((c) => !INVESTMENT_EXCLUDED_CARD_TYPES.has(String(c.tipo || '').toLowerCase()))
      .map((c) => ({
        id: c.id,
        tipo: c.tipo,
        label: CARD_LABEL[c.tipo] || c.tipo,
        creditLine: Number(c.creditLine || 0) || 0,
        available: Math.max(0, Number(c.available || 0) || 0),
        remaining: Math.max(0, Number(c.available || 0) || 0),
        allocations: [],
      }))
      .sort((a, b) => {
        if (b.available !== a.available) return b.available - a.available;
        return String(a.label || '').localeCompare(String(b.label || ''));
      });

    const unassignedPurchases = [];
    [...purchases]
      .sort((a, b) => {
        if (b.pen !== a.pen) return b.pen - a.pen;
        return a.id - b.id;
      })
      .forEach((purchase) => {
        const card = cards
          .filter((c) => c.remaining >= purchase.pen)
          .sort((a, b) => {
            const afterA = a.remaining - purchase.pen;
            const afterB = b.remaining - purchase.pen;
            if (afterA !== afterB) return afterA - afterB;
            return b.remaining - a.remaining;
          })[0];

        if (!card) {
          unassignedPurchases.push(purchase);
          return;
        }

        card.allocations.push(purchase);
        card.remaining -= purchase.pen;
      });

    const rows = cards.map((c) => {
      const use = c.available - c.remaining;
      return {
        ...c,
        use,
        remainingAfter: c.remaining,
      };
    });
    const uncoveredPen = unassignedPurchases.reduce((sum, item) => sum + item.pen, 0);

    return {
      purchasePen,
      purchaseUsd,
      purchasesUsd,
      unassignedPurchases,
      rows,
      coveredPen: purchasePen - uncoveredPen,
      uncoveredPen,
      totalAfterPen: rows.reduce((sum, row) => sum + row.remainingAfter, 0),
    };
  }, [cardsSummary, linePlannerAmount]);

  const readCache = () => {
    if (!cacheKey) return null;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.ts) return null;
      if (parsed.version !== CACHE_VERSION) return null;
      if (Date.now() - parsed.ts > CACHE_TTL_MS) return null;
      return parsed;
    } catch {
      return null;
    }
  };

  const writeCache = (data) => {
    if (!cacheKey) return;
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ ...data, version: CACHE_VERSION, ts: Date.now() }));
    } catch {
      /* ignore cache write errors */
    }
  };

  const reloadAll = async ({ forceSpinner = false, includeGastos = true, useCache = true, silent = false } = {}) => {
    if (!token) return;
    if (!silent) {
      if (!isInitialLoadDone || forceSpinner) setLoading(true);
      setErr('');
    }
    try {
      const cached = useCache ? readCache() : null;
      if (cached && !forceSpinner) {
        if (includeGastos && Array.isArray(cached.rows)) setRows(sortRows(cached.rows));
        if (Array.isArray(cached.cardsSummary)) setCardsSummary(cached.cardsSummary);
        if (cached.wallet) setWallet(cached.wallet);
        if (Array.isArray(cached.loans)) setLoans(cached.loans);
        if (Array.isArray(cached.expenseConcepts)) setExpenseConcepts(cached.expenseConcepts);
        if (cached.conceptCategories) setConceptCategories(cached.conceptCategories);
        setIsInitialLoadDone(true);
        if (!silent) {
          setLoading(false);
        }
        return;
      }

      const shouldLoadGastos = includeGastos || !isInitialLoadDone;
      const userIdParam = (isAdmin && targetUserId != null && /^\d+$/.test(String(targetUserId)))
        ? `?userId=${encodeURIComponent(String(targetUserId))}`
        : '';

      const gastosUrl = isAdmin ? `/gastos/all${userIdParam}` : '/gastos';
      const cardsUrl = isAdmin && userIdParam ? `/cards/summary-by-user${userIdParam}` : '/cards/summary';
      const walletUrl = `/wallet${userIdParam}`;
      const [gData, cData, wData, conceptsData] = await Promise.all([
        shouldLoadGastos ? api.get(gastosUrl) : Promise.resolve(null),
        api.get(cardsUrl), api.get(walletUrl),
        getExpenseConcepts({ userId: externalConceptUserId }).catch(() => null),
      ]);

      const nextRows = shouldLoadGastos && gData ? sortRows(Array.isArray(gData) ? gData : []) : rows;
      if (shouldLoadGastos && gData) setRows(nextRows);
      setCardsSummary(Array.isArray(cData) ? cData : []);
      const nextExpenseConcepts = Array.isArray(conceptsData) ? conceptsData : (readCache()?.expenseConcepts || []);
      setExpenseConcepts(nextExpenseConcepts);
      const nextConceptCategories = buildExpenseConceptCategoryMap(nextExpenseConcepts);
      setConceptCategories(nextConceptCategories);
      const nextWallet = {
        efectivoPen: Number(wData?.efectivoPen || 0),
        efectivoUsd: Number(wData?.efectivoUsd || 0),
      };
      setWallet(nextWallet);
      const nextLoans = Array.isArray(wData?.loans) ? wData.loans : [];
      setLoans(nextLoans);
      writeCache({
        rows: nextRows,
        cardsSummary: Array.isArray(cData) ? cData : [],
        wallet: nextWallet,
        loans: nextLoans,
        expenseConcepts: nextExpenseConcepts,
        conceptCategories: nextConceptCategories,
      });
      setIsInitialLoadDone(true);
    } catch (e) {
      console.error('[GastosPanel] load error:', e);
      if (!silent) setErr('No se pudo cargar la informacion.');
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  };
  const refreshTotals = async () => reloadAll({ includeGastos: false, useCache: false, silent: true });
  const onBillingCycleSaved = (updated) => {
    if (!updated?.id) return;
    setCardsSummary((current) => current.map((card) => card.id === updated.id ? { ...card, billingCycles: updated.billingCycles } : card));
    refreshTotals();
  };

  const displayConcepto = (c, metodoPago = '') => {
    const n = String(c || '').toLowerCase().replace(/\s+/g,'_');
    if (n === 'gastos_recurrentes') return 'Gastos mensuales';
    if (n === 'cashback') return 'Devo/Cash';
    if (n === 'bolsa') return 'Bolsa';
    if (n === 'itf') return 'ITF';
    if (n === 'cuota_prestamo') return 'Cuota de préstamo';
    if (metodoPago === 'debito' && isLoanToClientConcept(n)) return 'Préstamo';
    if (n === 'devolucion_prestamo') return 'Devolución de préstamo';
    if (n === MANUAL_DEBT) return 'Deuda';
    if (n === 'inversion') return metodoPago === 'debito' ? 'Bolsa' : 'Inversion';
    return String(c || '').replace(/_/g,' ');
  };
  const getDebitUsdEquivalent = (g) => {
    if (!g || g.metodoPago !== 'debito' || g.moneda !== 'PEN') return null;
    const isUsdTarget = g.pagoObjetivo === 'USD' || g.montoUsdAplicado != null;
    if (!isUsdTarget) return null;
    const explicitUsd = Number(g.montoUsdAplicado);
    if (Number.isFinite(explicitUsd) && explicitUsd > 0) return explicitUsd;
    const amountPen = Number(g.monto);
    const tc = Number(g.tasaUsdPen);
    if (!Number.isFinite(amountPen) || amountPen <= 0 || !Number.isFinite(tc) || tc <= 0) return null;
    return amountPen / tc;
  };

  useEffect(() => {
    const cached = readCache();
    setLoans(Array.isArray(cached?.loans) ? cached.loans : null);
    if (cached) {
      if (Array.isArray(cached.rows)) setRows(sortRows(cached.rows));
      if (Array.isArray(cached.cardsSummary)) setCardsSummary(cached.cardsSummary);
      if (cached.wallet) setWallet(cached.wallet);
      if (Array.isArray(cached.expenseConcepts)) setExpenseConcepts(cached.expenseConcepts);
      if (cached.conceptCategories) setConceptCategories(cached.conceptCategories);
      setIsInitialLoadDone(true);
      setLoading(false);
      reloadAll({ includeGastos: true, useCache: false, silent: true });
      return;
    }
    reloadAll({ forceSpinner: true });
    /* eslint-disable-next-line */
  }, [token, isAdmin, targetUserId]);

  useEffect(() => {
    if (!token || targetUserId == null) return undefined;
    let active = true;
    const refreshConcepts = (event) => {
      if (String(event.detail?.userId) !== String(targetUserId)) return;
      getExpenseConcepts({ userId: externalConceptUserId, refresh: true }).then((items) => {
        if (!active || !Array.isArray(items)) return;
        setExpenseConcepts(items);
        setConceptCategories(buildExpenseConceptCategoryMap(items));
      }).catch(() => {});
    };
    window.addEventListener(EXPENSE_CONCEPTS_CHANGED, refreshConcepts);
    return () => { active = false; window.removeEventListener(EXPENSE_CONCEPTS_CHANGED, refreshConcepts); };
  }, [token, targetUserId, externalConceptUserId]);

  // Marca de una recarga propia ya en curso: el aviso que emitimos no debe disparar otra.
  const ownReloadAtRef = useRef(0);
  useEffect(() => {
    if (!token) return undefined;
    return subscribeGastosChanges(() => {
      if (Date.now() - ownReloadAtRef.current < 1000) return;
      reloadAll({ includeGastos: true, useCache: false, silent: true });
    });
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [token, isAdmin, targetUserId]);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    api.get('/ventas/adelantos/ultimos')
      .then((data) => {
        if (!active) return;
        setActiveAdelantos(Array.isArray(data) ? data : []);
      })
      .catch(() => { if (active) setActiveAdelantos([]); });
    return () => { active = false; };
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [token, targetUserId]);

  // Efectivo calculado (PEN)
  const efectivoPenCalc = useMemo(() => {
    let delta = 0;
    for (const g of rows) {
      const m = Number(g.monto) || 0;
      if (g.moneda === 'USD') continue;
      if (g.metodoPago !== 'debito') continue;
      if (isLoanReturnConcept(g.concepto)) delta += m;
      else if (isIncomeExpenseConcept(g.concepto, conceptCategories)) delta += receivedIncomeAmount(g); else delta -= m;
    }
    return (Number(wallet.efectivoPen || 0) + delta).toFixed(2);
  }, [rows, wallet.efectivoPen, conceptCategories]);

  // Efectivo calculado (USD)
  const efectivoUsdCalc = useMemo(() => {
    let delta = 0;
    for (const g of rows) {
      const m = Number(g.monto) || 0;
      if (g.moneda !== 'USD') continue;
      if (g.metodoPago !== 'debito') continue;
      if (isLoanReturnConcept(g.concepto)) delta += m;
      else if (isIncomeExpenseConcept(g.concepto, conceptCategories)) delta += receivedIncomeAmount(g); else delta -= m;
    }
    return (Number(wallet.efectivoUsd || 0) + delta).toFixed(2);
  }, [rows, wallet.efectivoUsd, conceptCategories]);

  const openDeb = () => setShowDeb(true);
  const openCre = () => setShowCre(true);
  const openCreBulk = () => setShowCreBulk(true);
  const openTar = () => setShowTar(true);
  const openCG = () => setShowCG(true);
  const openCiclosTarjeta = () => setShowCiclosTarjeta(true);
  const openEfec = () => setShowEfec(true);
  const openEdit = (g) => setEditingGasto(g);
  const openCompraBudget = async () => {
    setShowCompraBudget(true);
    setCompraBudgetError('');
    setCompraBudgetLoading(true);
    setShowCompraBudgetTotals(false);
    try {
      const [analytics, adelantosData] = targetSellerSlug
        ? await Promise.all([
            getAnalyticsSummary({ vendedor: targetSellerSlug }),
            api.get('/ventas/adelantos/ultimos')
              .catch(() => []),
          ])
        : [null, []];
      const summary = analytics?.summary || {};
      const comprasPeriodo = Array.isArray(analytics?.comprasPeriodo) ? analytics.comprasPeriodo : [];
      const productShareById = new Map(
        comprasPeriodo.map((p) => [Number(p?.productoId), Number(p?.participacion ?? 1) || 1]),
      );
      const activeAdelantos = (Array.isArray(adelantosData) ? adelantosData : []).filter((a) =>
        productShareById.has(Number(a?.productoId)),
      );
      const adelantosPen = activeAdelantos.reduce((sum, a) => {
        const share = productShareById.get(Number(a?.productoId)) || 1;
        const amount = Number(a?.montoAdelanto || 0);
        return Number.isFinite(amount) ? sum + amount * share : sum;
      }, 0);
      const adelantosSaldoPen = activeAdelantos.reduce((sum, a) => {
        const share = productShareById.get(Number(a?.productoId)) || 1;
        const venta = Number(a?.montoVenta || 0);
        const adelanto = Number(a?.montoAdelanto || 0);
        const saldo = Math.max(0, venta - adelanto);
        return Number.isFinite(saldo) ? sum + saldo * share : sum;
      }, 0);

      setCompraBudget({
        seller: sellerLabel(targetSellerSlug),
        totalCardUsd: Number(cardsTotals.usd || 0),
        totalCardPen: Number(cardsTotals.pen || 0),
        capitalInmovilizadoProductoPen: Number(summary?.capitalInmovilizadoProducto || 0),
        capitalInmovilizadoEnvioPen: Number(summary?.capitalInmovilizadoEnvio || 0),
        capitalInmovilizadoPen: Number(summary?.capitalInmovilizado || 0),
        adelantosPen,
        adelantosSaldoPen,
        activeAdelantosCount: activeAdelantos.length,
        investmentRowsCount: comprasPeriodo.length,
        activeCount: Number(summary?.inventoryActiveUnits || 0),
      });
    } catch (e) {
      console.error('[GastosPanel] presupuesto comprar:', e);
      setCompraBudgetError('No se pudo calcular el presupuesto para comprar.');
      setCompraBudget(null);
    } finally {
      setCompraBudgetLoading(false);
    }
  };

  const upsertRow = (row) => {
    if (!row || !row.id) return;
    setRows((prev) => sortRows([row, ...prev.filter((r) => r.id !== row.id)]));
    notifyGastosChanged({ action: 'upsert', userId: targetUserId, gastoId: row.id });
  };

  const debitRows = useMemo(
    () => rows.filter((g) => g.metodoPago === 'debito'),
    [rows],
  );
  const creditRows = useMemo(
    () => rows.filter((g) => g.metodoPago === 'credito'),
    [rows],
  );
  const debitConceptOptions = useMemo(() => {
    const set = new Set();
    debitRows.forEach((r) => {
      const concept = debitFilterConcept(r.concepto);
      if (concept) set.add(concept);
    });
    return Array.from(set.values()).sort((a, b) =>
      displayConcepto(a, 'debito').localeCompare(displayConcepto(b, 'debito')),
    );
  }, [debitRows]);

  const debitPaymentCardOptions = useMemo(() => {
    const set = new Set();
    debitRows.forEach((r) => {
      if (String(r.concepto || '').trim().toLowerCase().replace(/\s+/g, '_') !== 'pago_tarjeta') return;
      const card = r.tarjetaPago || 'N/A';
      if (card) set.add(card);
    });
    return Array.from(set.values()).sort();
  }, [debitRows]);

  const debitRowsFiltered = useMemo(() => {
    return debitRows.filter((g) => {
      const concept = debitFilterConcept(g.concepto);
      if (debitConceptFilter !== 'all' && concept !== debitConceptFilter) return false;
      if (debitConceptFilter === 'pago_tarjeta' && debitPaymentCardFilter !== 'all') {
        return (g.tarjetaPago || 'N/A') === debitPaymentCardFilter;
      }
      return true;
    });
  }, [debitRows, debitConceptFilter, debitPaymentCardFilter]);

  const debitDisplayRows = useMemo(() => groupAdvanceRows(debitRowsFiltered, advanceDetails, extraDebts), [debitRowsFiltered, advanceDetails, extraDebts]);

  const creditRowsFiltered = useMemo(() => {
    return creditRows.filter((g) => {
      const card = g.tarjeta || g.tarjetaPago || 'N/A';
      if (creditCardFilter !== 'all' && card !== creditCardFilter) return false;
      if (creditCurrencyFilter !== 'all' && g.moneda !== creditCurrencyFilter) return false;
      const date = String(g.fecha || '').slice(0, 10);
      if (creditDateFrom && date < creditDateFrom) return false;
      if (creditDateTo && date > creditDateTo) return false;
      return true;
    });
  }, [creditRows, creditCardFilter, creditCurrencyFilter, creditDateFrom, creditDateTo]);

  const creditExportText = buildCreditExpensesText(creditRowsFiltered, {
    from: creditDateFrom,
    to: creditDateTo,
    conceptLabel: displayConcepto,
  });

  const copyCreditExpensesText = async () => {
    try {
      await navigator.clipboard.writeText(creditExportText);
      setCreditTextCopied(true);
      setCreditTextError('');
      window.setTimeout(() => setCreditTextCopied(false), 1600);
    } catch {
      setCreditTextError('No se pudo copiar automáticamente. Selecciona el texto y cópialo manualmente.');
    }
  };

  const creditCardOptions = useMemo(() => {
    const set = new Set();
    creditRows.forEach((r) => {
      const card = r.tarjeta || r.tarjetaPago || 'N/A';
      if (card) set.add(card);
    });
    return Array.from(set.values()).sort();
  }, [creditRows]);

  const mostUsedCreditCard = useMemo(() => {
    const counts = new Map();
    creditRows.forEach((r) => {
      const card = r.tarjeta || r.tarjetaPago;
      if (!card) return;
      counts.set(card, (counts.get(card) || 0) + 1);
    });
    const sorted = Array.from(counts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return String(a[0] || '').localeCompare(String(b[0] || ''));
    });
    return sorted[0]?.[0] || '';
  }, [creditRows]);

  const [creditCardForCreate, setCreditCardForCreate] = useState('');

  useEffect(() => {
    if (debitConceptFilter !== 'pago_tarjeta' && debitPaymentCardFilter !== 'all') {
      setDebitPaymentCardFilter('all');
    }
  }, [debitConceptFilter, debitPaymentCardFilter]);

  useEffect(() => {
    if (creditCardFilter && creditCardFilter !== 'all') {
      setCreditCardForCreate(creditCardFilter);
      return;
    }

    const preferred = mostUsedCreditCard || creditCardOptions[0] || '';
    if (!preferred) return;

    const shouldUsePreferred =
      !creditCardForCreate ||
      (creditCardFilter === 'all' && creditCardForCreate !== preferred && !creditCardOptions.includes(creditCardForCreate));

    if (shouldUsePreferred) {
      setCreditCardForCreate(preferred);
    }
  }, [creditCardFilter, creditCardOptions, creditCardForCreate, mostUsedCreditCard]);
  const closeEdit = () => setEditingGasto(null);
  const onEdited = (row) => {
    setEditingGasto(null);
    if (row) upsertRow(row);
    reloadAll({ includeGastos: true, useCache: false, silent: true });
  };
  const onDelete = async (g) => {
    if (!g?.id) return;
    if (!window.confirm('Eliminar este gasto?')) return;
    try {
      await api.del(`/gastos/${g.id}`);
      hideMonthlyExpense(g);
      setRows((prev) => prev.filter((r) => r.id !== g.id));
      ownReloadAtRef.current = Date.now();
      notifyGastosChanged({ action: 'delete', userId: targetUserId, gastoId: g.id });
      // Recargar también los gastos: refreshTotals conservaba `rows` en caché y
      // podía reponer el registro recién borrado al volver a abrir el panel.
      await reloadAll({ includeGastos: true, useCache: false, silent: true });
    } catch (e) {
      console.error('[GastosPanel] delete gasto:', e);
      alert('No se pudo eliminar.');
    }
  };

  const onSalePaymentSaved = (updated) => {
    if (updated?.id) {
      setRows((current) => sortRows([updated, ...current.filter((row) => row.id !== updated.id)]));
    }
    reloadAll({ includeGastos: true, useCache: false, silent: true });
    notifySalesChanged({ action: 'sale-payment', userId: targetUserId });
  };

  const onExtraDebtChanged = async (updated) => {
    if (updated?.id && (isLoanReturnConcept(updated.concepto) || updated.concepto === MANUAL_DEBT)) {
      setRows((current) => sortRows([updated, ...current.filter((row) => row.id !== updated.id)]));
    } else if (updated?.id && (updated.prestamoArchivadoAt || updated.prestamoPersona)) {
      setRows((current) => current.map((row) => row.id === updated.id ? { ...row, ...updated } : row));
    }
    ownReloadAtRef.current = Date.now();
    notifyGastosChanged({ action: 'extra-debts', userId: targetUserId });
    await reloadAll({ includeGastos: true, useCache: false, silent: true });
  };

  const onArchiveLoan = async (id) => {
    setArchivingLoan(id);
    setLoanArchiveError(null);
    try {
      await onExtraDebtChanged(await archiveClientLoan(id));
    } catch {
      setLoanArchiveError(id);
    } finally {
      setArchivingLoan(null);
    }
  };

  const onDeleteManualDebt = async (id) => {
    if (!window.confirm(`¿Eliminar la deuda #${id} y todos sus pagos? Esta acción no se puede deshacer.`)) return;
    try {
      await onExtraDebtChanged(await api.del(`/gastos/deudas/${id}`));
    } catch (err) {
      window.alert(err?.message || 'No se pudo eliminar la deuda.');
    }
  };

  const onDeleteLinkedSale = (g) => { if (g.saleId) setReturnSaleId(g.saleId); };

  const compraBudgetCalc = useMemo(() => {
    if (!compraBudget) return null;
    const tc = Number(compraBudgetTc);
    const rate = Number.isFinite(tc) && tc > 0 ? tc : 3.5;
    const thirdPartyUsd = Math.max(0, parseUsdAmountsText(compraBudgetThirdParty));
    const manualExtrasPen = Math.max(0, parseUsdAmountsText(compraBudgetExtras));
    const adelantosSaldoPen = Math.max(0, Number(compraBudget.adelantosSaldoPen || 0) || 0);
    const extrasPen = manualExtrasPen + adelantosSaldoPen;
    const extrasUsd = extrasPen / rate;
    const advanceDiscountPen = Math.max(0, Number(compraBudget.adelantosPen || 0) || 0);
    const advanceDiscountUsd = advanceDiscountPen / rate;
    const investedRawPen = Number(compraBudget.capitalInmovilizadoPen || 0) || 0;
    const investedRawUsd = investedRawPen / rate;
    const investedOwnUsd = Math.max(0, investedRawUsd - thirdPartyUsd - advanceDiscountUsd);
    const investedOwnPen = investedOwnUsd * rate;
    const cashUsd = (Number(efectivoUsdCalc || 0) || 0) + ((Number(efectivoPenCalc || 0) || 0) / rate);
    const cashPen = cashUsd * rate;
    const totalSpentUsd =
      (Number(compraBudget.totalCardUsd || 0) || 0) +
      ((Number(compraBudget.totalCardPen || 0) || 0) / rate);
    const totalSpentPen = totalSpentUsd * rate;
    const remainingUsd = investedOwnUsd + cashUsd + extrasUsd - totalSpentUsd;
    const remainingPen = remainingUsd * rate;
    const fixedPct = 20;
    const customPctRaw = Number(compraBudgetCustomPct);
    const customPct = Number.isFinite(customPctRaw) ? customPctRaw : 0;
    const fixedGainUsd = investedOwnUsd * (fixedPct / 100);
    const customGainUsd = investedOwnUsd * (customPct / 100);
    const withFixedPctUsd = investedOwnUsd + fixedGainUsd + cashUsd + extrasUsd - totalSpentUsd;
    const withCustomPctUsd = investedOwnUsd + customGainUsd + cashUsd + extrasUsd - totalSpentUsd;

    return {
      rate,
      thirdPartyUsd,
      manualExtrasPen,
      extrasPen,
      extrasUsd,
      adelantosSaldoPen,
      advanceDiscountPen,
      advanceDiscountUsd,
      investedRawUsd,
      investedRawPen,
      investedOwnUsd,
      investedOwnPen,
      cashUsd,
      cashPen,
      totalSpentUsd,
      totalSpentPen,
      remainingUsd,
      remainingPen,
      fixedPct,
      customPct,
      fixedGainUsd,
      customGainUsd,
      withFixedPctUsd,
      withCustomPctUsd,
      withFixedPctPen: withFixedPctUsd * rate,
      withCustomPctPen: withCustomPctUsd * rate,
      efectivoPenUsd: (Number(efectivoPenCalc || 0) || 0) / rate,
      efectivoUsd: Number(efectivoUsdCalc || 0) || 0,
    };
  }, [compraBudget, compraBudgetTc, compraBudgetThirdParty, compraBudgetExtras, compraBudgetCustomPct, efectivoPenCalc, efectivoUsdCalc]);

  return (
    <div className="grid gap-6 gastos-panel">
      {returnSaleId && <VentaResolutionModal ventaId={returnSaleId} onClose={() => setReturnSaleId(null)} onSaved={() => { setReturnSaleId(null); reloadAll({ includeGastos: true, useCache: false, silent: true }); }} />}

      {/* Cabecera */}
      <div className="bg-white rounded-2xl ring-1 ring-gray-200 shadow-sm p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="text-sm text-gray-500">Efectivo para invertir</div>
            <div className="text-3xl font-semibold">S/ {efectivoPenCalc}</div>
            <div className="text-xs text-gray-600 mt-0.5">$ {efectivoUsdCalc}</div>
            <button onClick={openEfec} className="mt-2 w-full sm:w-auto text-sm px-3 py-1.5 rounded-lg bg-gray-800 text-white hover:bg-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-gray-700">Editar efectivo</button>
            <button
              type="button"
              onClick={() => setShowLinePlanner(true)}
              className="mt-3 block w-full rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-left hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-blue-300 sm:w-auto"
            >
              <div className="text-xs font-semibold uppercase tracking-wide text-blue-700">Linea usable</div>
              <div className="mt-1 text-lg font-semibold text-blue-950">{fmtPen(cardsLineUsable.pen)}</div>
              <div className="text-xs font-semibold text-blue-800">{fmtUsd(cardsLineUsable.usd)} <span className="font-normal text-blue-700">TC {TIPO_CAMBIO}</span></div>
              <div className="mt-0.5 text-xs text-blue-700">Sin Interbank ni BBVA</div>
            </button>
          </div>

          <div className="flex-1 min-w-[260px]">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-2">
              <div>
                <div className="text-sm font-semibold">Saldo de tarjetas</div>
                {cardsSummary.length > 0 && (
                  <div className="text-xs text-gray-600 mt-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold text-gray-800">Gastado total</span>
                      <span className="text-gray-500">TC {TIPO_CAMBIO}</span>
                      <span className="font-semibold">S/ {cardsTotals.totalPen}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-gray-500">En soles</span>
                      <span className="font-semibold">S/ {cardsTotals.pen}</span>
                      <span className="text-gray-500">En dolares</span>
                      <span className="font-semibold">$ {cardsTotals.usd}</span>
                    </div>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button onClick={openCG} className="w-full sm:w-auto text-sm px-3 py-2 sm:py-1.5 rounded-lg border border-gray-300 text-gray-800 hover:bg-gray-100 min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-gray-300">Cuotas / Gastos mensuales</button>
                <button onClick={openCiclosTarjeta} className="w-full sm:w-auto text-sm px-3 py-2 sm:py-1.5 rounded-lg border border-blue-200 text-blue-700 hover:bg-blue-50 min-h-[40px]">Pagos por ciclo</button>
                <button onClick={() => setShowAnalisisMes(true)} className="w-full sm:w-auto text-sm px-3 py-2 sm:py-1.5 rounded bg-indigo-600 text-white hover:bg-indigo-700 min-h-[40px]">Analisis de gastos</button>
                <button onClick={openCompraBudget} className="w-full sm:w-auto text-sm px-3 py-2 sm:py-1.5 rounded bg-emerald-600 text-white hover:bg-emerald-700 min-h-[40px]">Ver para compra</button>
                {typeof setVista === 'function' && (
                  <button
                    onClick={() => {
                      rememberTargetUser();
                      setVista('presupuestoGastos');
                    }}
                    className="w-full sm:w-auto text-sm px-3 py-2 sm:py-1.5 rounded bg-amber-600 text-white hover:bg-amber-700 min-h-[40px]"
                  >
                    Presupuesto de gastos
                  </button>
                )}
                <button onClick={openTar} className="w-full sm:w-auto text-sm px-3 py-2 sm:py-1.5 rounded border border-indigo-200 text-indigo-700 hover:bg-indigo-50 min-h-[40px]">Ingresar linea de credito / Tarjeta</button>
                <button onClick={() => setShowBankImport(true)} className="w-full sm:w-auto text-sm px-3 py-2 sm:py-1.5 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 min-h-[40px]">Importar operación bancaria</button>
              </div>
            </div>

            {cardsSummary.length === 0 ? (
              <div className="text-sm text-gray-600">Aun no has agregado tarjetas.</div>
            ) : (
              <div className={CARD_GRID_CLASS}>
                {orderedCards.map((c) => (
                  <div key={c.id} className="rounded-xl ring-1 ring-gray-200 bg-white p-4 hover:shadow-sm transition">
                    <div className="text-sm text-gray-600">{CARD_LABEL[c.tipo] || c.tipo}</div>
                    <div className="mt-1 text-xs text-gray-500">Linea: S/ {Number(c.creditLine).toFixed(2)}</div>
                    <div className="text-xs text-gray-500">Usado: S/ {Number(c.usedPen ?? 0).toFixed(2)}  $ {Number(c.usedUsd ?? 0).toFixed(2)}</div>
                    <div className="text-sm font-semibold mt-1">Disponible: S/ {Number(c.available).toFixed(2)}</div>
                    <div className="text-xs text-gray-500 mt-0.5">Consumido en soles: S/ {(Number(c.usedPen || 0) + Number(c.usedUsd || 0) * TIPO_CAMBIO).toFixed(2)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {token && targetUserId && <PrestamosPanel key={targetUserId} userId={targetUserId} isAdmin={isAdmin} loans={loans} />}

      {/* Debito y Credito */}
      <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 lg:hidden" role="tablist" aria-label="Tipo de gasto">
        <button type="button" role="tab" aria-selected={mobileExpenseTab === 'debito'} onClick={() => setMobileExpenseTab('debito')} className={`rounded-lg px-3 py-2.5 text-sm font-semibold ${mobileExpenseTab === 'debito' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'}`}>Débito</button>
        <button type="button" role="tab" aria-selected={mobileExpenseTab === 'credito'} onClick={() => setMobileExpenseTab('credito')} className={`rounded-lg px-3 py-2.5 text-sm font-semibold ${mobileExpenseTab === 'credito' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'}`}>Crédito</button>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Debito */}
        <div className={`${mobileExpenseTab === 'debito' ? 'block' : 'hidden'} min-w-0 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-gray-200 sm:p-6 lg:block`}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-3">
            <h3 className="text-lg font-semibold">Debito</h3>
            <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
              <label className="text-sm text-gray-700 flex items-center gap-2 w-full sm:w-auto">
                Concepto
                <select
                  className="border rounded-lg px-3 py-2 text-sm w-full sm:w-auto"
                  value={debitConceptFilter}
                  onChange={(e) => setDebitConceptFilter(e.target.value)}
                >
                  <option value="all">Todos</option>
                  {debitConceptOptions.map((c) => (
                    <option key={c} value={c}>{displayConcepto(c, 'debito')}</option>
                  ))}
                </select>
              </label>
              {debitConceptFilter === 'pago_tarjeta' && (
                <label className="text-sm text-gray-700 flex items-center gap-2 w-full sm:w-auto">
                  Tarjeta pagada
                  <select
                    className="border rounded-lg px-3 py-2 text-sm w-full sm:w-auto"
                    value={debitPaymentCardFilter}
                    onChange={(e) => setDebitPaymentCardFilter(e.target.value)}
                  >
                    <option value="all">Todas</option>
                    {debitPaymentCardOptions.map((c) => (
                      <option key={c} value={c}>{CARD_LABEL[c] || c}</option>
                    ))}
                  </select>
                </label>
              )}
              <button onClick={openDeb} className="w-full sm:w-auto px-4 py-2 rounded bg-emerald-600 text-white hover:bg-emerald-700 min-h-[44px]">Agregar uno</button>
              <button onClick={() => setShowDebBulk(true)} className="w-full sm:w-auto px-4 py-2 rounded bg-teal-600 text-white hover:bg-teal-700 min-h-[44px]">Importar débito</button>
              <button type="button" onClick={() => setShowDExtra(true)} className="w-full sm:w-auto px-4 py-2 rounded border border-amber-300 bg-amber-50 text-amber-900 min-h-[44px]">D.Extra ({extraDebts.filter((debt) => debt.pending > 0).length})</button>
            </div>
          </div>

          {loading ? (
            <div className="text-gray-600">Cargando...</div>
          ) : err ? (
            <div className="text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{err}</div>
          ) : (
            <div className="overflow-x-auto rounded-xl ring-1 ring-gray-200 shadow-sm">
              <table className="min-w-[720px] w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="p-2 text-left">Fecha</th>
                    <th className="p-2 text-left">Concepto</th>
                    <th className="p-2 text-left">Tarjeta / Banco</th>
                    <th className="p-2 text-left">Detalle</th>
                    <th className="p-2 text-left">Monto</th>
                    <th className="p-2 text-left">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {debitDisplayRows.map((g) => {
                    const advanceGroup = g.__advanceGroup;
                    const conceptoCell = g.concepto === 'pago_tarjeta'
                      ? `Pago Tarjeta  ${CARD_LABEL[g.tarjetaPago] || g.tarjetaPago || '-'}`
                      : displayConcepto(g.concepto, g.metodoPago);
                    const advanceNote = String(g.notas || '').match(/^__SALE_ADVANCE__:\d+:(\d+)$/);
                    const advanceId = String(g.notas || '').match(/^__SALE_ADVANCE__:(\d+):/);
                    const advanceTotal = advanceDetails[advanceId?.[1]]?.pagos?.filter((payment) => payment.origen !== 'cierre').length;
                    const detalle = advanceGroup
                      ? g.saleSku || 'Venta'
                      : advanceNote
                      ? `Adelanto ${Number(advanceNote[1]) + 1}${advanceTotal ? ' de ' + advanceTotal : ''} · ${g.saleSku || 'Venta'}`
                      : g.prestamoPersona ? [g.prestamoPersona, visibleExpenseNotes(g.notas, '')].filter(Boolean).join(' · ')
                      : g.saleSku || visibleExpenseNotes(g.notas);
                    const isIncome = (isIncomeExpenseConcept(g.concepto, conceptCategories)
                      && normalizeExpenseConcept(g.concepto) !== 'cashback') || isLoanReturnConcept(g.concepto);
                    const displayedAmount = advanceGroup ? advanceGroup.received : g.salePaymentType ? receivedIncomeAmount(g) : g.monto;
                    const usdEquivalent = advanceGroup ? null : getDebitUsdEquivalent(g);
                    const loan = loansById.get(String(g.prestamoId ?? g.id));
                    const manualDebt = g.deudaManual ? extraDebts.find((debt) => debt.manualDebtId === g.id) : null;
                    const trackedDebt = manualDebt || (isLoanToClientConcept(g.concepto) && loan);
                    const pending = trackedDebt ? { label: 'Deuda', amount: trackedDebt.pending, moneda: trackedDebt.moneda }
                      : advanceGroup ? null : debitPendingBalance(g);
                    const advanceMatch = String(g.notas || '').match(/^__SALE_ADVANCE__:(\d+):(\d+)$/);
                    const advanceDebt = advanceMatch ? extraDebts.find((debt) => debt.id === `advance-${advanceMatch[1]}`) : null;
                    const advanceInfo = advanceMatch ? activeAdelantos.find((advance) => String(advance.id) === advanceMatch[1]) : null;
                    const showAdvancePending = !advanceGroup && advanceDebt && Number(advanceMatch?.[2]) === (advanceInfo?.cuotas?.length || 1) - 1;
                    return (
                    <tr key={g.id} className="border-t border-gray-100 hover:bg-gray-50/60">
                        <td className="p-2 align-top">{g.fecha}</td>
                        <td className="p-2 align-top capitalize">{conceptoCell}</td>
                        <td className="p-2 align-top">{CARD_LABEL[g.tarjeta] || g.tarjeta || '-'}</td>
                        <td className="p-2 align-top">{detalle}</td>
                        <td className="p-2 align-top">
                          <div className={`font-semibold ${manualDebt ? 'text-slate-600' : isIncome ? 'text-emerald-700' : 'text-red-700'}`}>
                            {manualDebt ? `Pagado ${fmtMoney(g.moneda, manualDebt.received)}` : fmtSignedMoney(g.moneda, displayedAmount, isIncome ? '+' : '-')}
                          </div>
                          {usdEquivalent != null && (
                            <div className={`mt-0.5 text-xs font-normal ${isIncome ? 'text-emerald-600' : 'text-red-600'}`}>
                              {isIncome ? '+' : '-'} $ {Math.abs(usdEquivalent).toFixed(2)}
                            </div>
                          )}
                          {pending && pending.amount > 0 && (
                            <div className="mt-0.5 text-[11px] leading-tight text-amber-700">
                              {pending.label}: {fmtMoney(pending.moneda || 'PEN', pending.amount)} pendiente
                            </div>
                          )}
                          {advanceGroup && advanceGroup.total != null && advanceGroup.pending > 0 && <div className="mt-0.5 text-[11px] text-slate-500">Total: {fmtMoney('PEN', advanceGroup.total)}</div>}
                          {advanceGroup && advanceGroup.pending > 0 && <div className="mt-0.5 text-[11px] leading-tight text-amber-700">Deuda: {fmtMoney('PEN', advanceGroup.pending)} pendiente</div>}
                          {advanceGroup && !advanceGroup.summaryKnown && advanceGroup.pending === 0 && <div className="mt-0.5 text-[11px] text-slate-500">Pagos visibles · abrir detalle</div>}
                          {advanceGroup && advanceGroup.paid && <div className="mt-0.5 text-[11px] font-semibold leading-tight text-emerald-700">✓ Venta pagada</div>}
                          {showAdvancePending && <div className="mt-0.5 text-[11px] leading-tight text-amber-700">Falta {fmtMoney('PEN', advanceDebt.pending)}</div>}
                          {pending && pending.amount === 0 && (
                            <div className="mt-0.5 text-[11px] font-semibold leading-tight text-emerald-700">
                              ✓ {pending.label === 'Por depositar' ? 'Efectivo depositado' : pending.label === 'Deuda' ? 'Deuda pagada' : 'x500 completo'}
                            </div>
                          )}
                        </td>
                        <td className="p-2 align-top">
                          {advanceGroup ? <div className="flex items-center gap-1">
                            {advanceGroup.pending > 0 && <button type="button" title="Cobrar" aria-label={`Cobrar ${g.saleSku || 'la venta'}`}
                              onClick={() => (advanceGroup.collectRow ? setCollectingSale(advanceGroup.collectRow) : setEditingAdvance({ id: advanceGroup.adelantoId, iniciarPago: true }))}
                              className="inline-flex w-7 h-7 items-center justify-center rounded border border-emerald-300 text-sm font-semibold text-emerald-700 hover:bg-emerald-50">{debtCurrencySymbol(advanceGroup.collectRow?.moneda ?? g.moneda)}</button>}
                            <button type="button" title="Editar pagos" aria-label={`Editar pagos de ${g.saleSku || 'la venta'}`} onClick={() => setEditingAdvance({ id: advanceGroup.adelantoId })} className="inline-flex items-center justify-center w-7 h-7 rounded border border-gray-300 text-gray-600 hover:bg-gray-100">
                              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M16.862 3.487a1.5 1.5 0 0 1 2.121 2.121l-10.02 10.02a4.5 4.5 0 0 1-1.757 1.07l-3.042.912a.75.75 0 0 1-.928-.928l.912-3.042a4.5 4.5 0 0 1 1.07-1.757l10.02-10.02Zm-2.12-.001L5.62 12.608a6 6 0 0 0-1.427 2.243l-.912 3.042a2.25 2.25 0 0 0 2.784 2.784l3.042-.912a6 6 0 0 0 2.243-1.427l9.121-9.121-6.433-6.433Z" /></svg>
                            </button>
                            {g.saleId && <button type="button" title="Devolver o corregir venta" aria-label={`Devolver venta ${g.saleSku || g.saleId}`} onClick={() => onDeleteLinkedSale(g)} className="inline-flex items-center justify-center w-7 h-7 rounded border border-gray-300 text-red-600 hover:bg-red-50">
                              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M9 3.75A2.25 2.25 0 0 1 11.25 1.5h1.5A2.25 2.25 0 0 1 15 3.75V4.5h3.75a.75.75 0 0 1 0 1.5H5.25a.75.75 0 0 1 0-1.5H9v-.75ZM6.75 7.5h10.5l-.63 11.34a2.25 2.25 0 0 1-2.245 2.11H9.625a2.25 2.25 0 0 1-2.244-2.11L6.75 7.5Z" /></svg>
                            </button>}
                          </div> : g.saleId ? <div className="flex items-center gap-1">
                            {['card', 'debt', 'cash'].includes(g.salePaymentType) && <button type="button" onClick={() => setCollectingSale(g)} title={g.salePaymentType === 'cash' && !g.saleClientDebt ? 'Ver o registrar depósitos' : pending?.amount === 0 ? 'Ver pagos' : 'Cobrar'} aria-label={`${g.salePaymentType === 'cash' && !g.saleClientDebt ? 'Depósitos de' : pending?.amount === 0 ? 'Ver pagos de' : 'Cobrar'} ${g.saleSku || `venta ${g.saleId}`}`} className={`inline-flex w-7 h-7 items-center justify-center rounded border text-sm font-semibold ${pending?.amount === 0 ? 'border-gray-300 text-gray-500 hover:bg-gray-100' : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'}`}>{debtCurrencySymbol(g.moneda)}</button>}
                            <EditarIngresoVenta ingreso={g} onAdvance={setEditingAdvance} onSale={setEditingSaleId} />
                            <button type="button" title="Devolver o corregir venta" aria-label={`Devolver venta ${g.saleSku || g.saleId}`} onClick={() => onDeleteLinkedSale(g)} className="inline-flex items-center justify-center w-7 h-7 rounded border border-gray-300 text-red-600 hover:bg-red-50">
                              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M9 3.75A2.25 2.25 0 0 1 11.25 1.5h1.5A2.25 2.25 0 0 1 15 3.75V4.5h3.75a.75.75 0 0 1 0 1.5H5.25a.75.75 0 0 1 0-1.5H9v-.75ZM6.75 7.5h10.5l-.63 11.34a2.25 2.25 0 0 1-2.245 2.11H9.625a2.25 2.25 0 0 1-2.244-2.11L6.75 7.5Z" /></svg>
                            </button>
                          </div> : advanceMatch ? (
                            <EditarIngresoVenta ingreso={g} onAdvance={setEditingAdvance} onSale={setEditingSaleId} />
                          ) : manualDebt ? (<div className="flex items-center gap-1">
                            {manualDebt.pending > 0 && <button type="button" title="Registrar pago de deuda" onClick={() => setPayingManualDebtId(manualDebt.manualDebtId)}
                              aria-haspopup="dialog" aria-label="Registrar pago de deuda" className={`${LOAN_ACTION_CLASS} border-emerald-300 text-sm font-semibold text-emerald-700 hover:bg-emerald-50`}>{debtCurrencySymbol(manualDebt.moneda)}</button>}
                            <button type="button" title="Eliminar deuda" aria-label="Eliminar deuda" onClick={() => onDeleteManualDebt(manualDebt.manualDebtId)}
                              className={`${LOAN_ACTION_CLASS} border-gray-300 text-red-600 hover:bg-red-50`}>
                              <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4"><path d="M9 3.75A2.25 2.25 0 0 1 11.25 1.5h1.5A2.25 2.25 0 0 1 15 3.75V4.5h3.75a.75.75 0 0 1 0 1.5H5.25a.75.75 0 0 1 0-1.5H9v-.75ZM6.75 7.5h10.5l-.63 11.34a2.25 2.25 0 0 1-2.245 2.11H9.625a2.25 2.25 0 0 1-2.244-2.11L6.75 7.5Z" /></svg>
                            </button>
                          </div>
                          ) : isLoanToClientConcept(g.concepto) && (loan || g.prestamoArchivadoAt) ? <div>
                            <div className="flex items-center gap-1">
                              {loan?.pending > 0 && <button type="button" title="Registrar devolución" onClick={() => setRepayingLoanId(String(loan.loanId))}
                                aria-haspopup="dialog" aria-label="Registrar devolución" className={`${LOAN_ACTION_CLASS} border-emerald-300 text-sm font-semibold text-emerald-700 hover:bg-emerald-50`}>{debtCurrencySymbol(loan.moneda)}</button>}
                              <button type="button" title="Editar préstamo" aria-label="Editar préstamo" onClick={() => openEdit(g)}
                                className={`${LOAN_ACTION_CLASS} border-gray-300 text-gray-600 hover:bg-gray-100`}>
                                <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4"><path d="M16.862 3.487a1.5 1.5 0 0 1 2.121 2.121l-10.02 10.02a4.5 4.5 0 0 1-1.757 1.07l-3.042.912a.75.75 0 0 1-.928-.928l.912-3.042a4.5 4.5 0 0 1 1.07-1.757l10.02-10.02Zm-2.12-.001L5.62 12.608a6 6 0 0 0-1.427 2.243l-.912 3.042a2.25 2.25 0 0 0 2.784 2.784l3.042-.912a6 6 0 0 0 2.243-1.427l9.121-9.121-6.433-6.433Z" /></svg>
                              </button>
                              {loan && <button type="button" title="Quitar de D.Extra" aria-label="Quitar de D.Extra" disabled={archivingLoan !== null}
                                onClick={() => onArchiveLoan(loan.loanId)} className={`${LOAN_ACTION_CLASS} border-gray-300 text-red-600 hover:bg-red-50`}>
                                <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4"><path d="M9 3.75A2.25 2.25 0 0 1 11.25 1.5h1.5A2.25 2.25 0 0 1 15 3.75V4.5h3.75a.75.75 0 0 1 0 1.5H5.25a.75.75 0 0 1 0-1.5H9v-.75ZM6.75 7.5h10.5l-.63 11.34a2.25 2.25 0 0 1-2.245 2.11H9.625a2.25 2.25 0 0 1-2.244-2.11L6.75 7.5Z" /></svg>
                              </button>}
                            </div>
                            {g.prestamoArchivadoAt && <span className="text-xs text-gray-500">Fuera de D.Extra</span>}
                            {loan && loanArchiveError === loan.loanId && <p role="alert" className="mt-1 text-xs text-red-700">No se pudo quitar de D.Extra.</p>}
                          </div>
                            : isLoanReturnConcept(g.concepto) ? <span className="text-xs text-gray-500">Devolución</span>
                            : g.concepto === 'cuota_prestamo' && g.scheduledChargeId ? <span className="text-xs text-gray-500">Préstamo</span>
                            : g.itfIngresoId || g.salePaymentType ? <span className="text-xs text-gray-500">Automático</span> : (
                          <div className="flex items-center gap-2">
                            <button type="button" title="Editar" onClick={() => openEdit(g)} className="inline-flex items-center justify-center w-7 h-7 rounded border border-gray-300 text-gray-600 hover:bg-gray-100">
                              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M16.862 3.487a1.5 1.5 0 0 1 2.121 2.121l-10.02 10.02a4.5 4.5 0 0 1-1.757 1.07l-3.042.912a.75.75 0 0 1-.928-.928l.912-3.042a4.5 4.5 0 0 1 1.07-1.757l10.02-10.02Zm-2.12-.001L5.62 12.608a6 6 0 0 0-1.427 2.243l-.912 3.042a2.25 2.25 0 0 0 2.784 2.784l3.042-.912a6 6 0 0 0 2.243-1.427l9.121-9.121-6.433-6.433Z" /></svg>
                            </button>
                            <button type="button" title="Borrar" onClick={() => onDelete(g)} className="inline-flex items-center justify-center w-7 h-7 rounded border border-gray-300 text-red-600 hover:bg-red-50">
                              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M9 3.75A2.25 2.25 0 0 1 11.25 1.5h1.5A2.25 2.25 0 0 1 15 3.75V4.5h3.75a.75.75 0 0 1 0 1.5H5.25a.75.75 0 0 1 0-1.5H9v-.75ZM6.75 7.5h10.5l-.63 11.34a2.25 2.25 0 0 1-2.245 2.11H9.625a2.25 2.25 0 0 1-2.244-2.11L6.75 7.5Z" /></svg>
                            </button>
                          </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {debitDisplayRows.length === 0 && (
                    <tr>
                      <td className="p-3 text-gray-500" colSpan={6}>No hay gastos de debito con esos filtros.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Credito */}
        <div className={`${mobileExpenseTab === 'credito' ? 'block' : 'hidden'} min-w-0 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-gray-200 sm:p-6 lg:block`}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-3">
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-semibold">Credito</h3>
            </div>
            <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
              <label className="text-sm text-gray-700 flex items-center gap-2 w-full sm:w-auto">
                Tarjeta
                <select
                  className="border rounded-lg px-3 py-2 text-sm w-full sm:w-auto"
                  value={creditCardFilter}
                  onChange={(e) => setCreditCardFilter(e.target.value)}
                >
                  <option value="all">Todas</option>
                  {creditCardOptions.map((c) => (
                    <option key={c} value={c}>{CARD_LABEL[c] || c}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-gray-700 flex items-center gap-2 w-full sm:w-auto">
                Moneda
                <select
                  className="border rounded-lg px-3 py-2 text-sm w-full sm:w-auto"
                  value={creditCurrencyFilter}
                  onChange={(e) => setCreditCurrencyFilter(e.target.value)}
                >
                  <option value="all">Todas</option>
                  <option value="PEN">Sol</option>
                  <option value="USD">Dolar</option>
                </select>
              </label>
              <label className="text-sm text-gray-700 flex items-center gap-2 w-full sm:w-auto">
                Desde
                <input type="date" value={creditDateFrom} onChange={(e) => setCreditDateFrom(e.target.value)} className="border rounded-lg px-3 py-2 text-sm w-full sm:w-auto" />
              </label>
              <label className="text-sm text-gray-700 flex items-center gap-2 w-full sm:w-auto">
                Hasta
                <input type="date" value={creditDateTo} onChange={(e) => setCreditDateTo(e.target.value)} className="border rounded-lg px-3 py-2 text-sm w-full sm:w-auto" />
              </label>
              <button type="button" onClick={() => setShowCreditText((current) => !current)} className="w-full sm:w-auto px-4 py-2 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 min-h-[44px]">
                {showCreditText ? 'Ocultar texto' : 'Texto para copiar'}
              </button>
              <button onClick={openCre} className="w-full sm:w-auto px-4 py-2 rounded bg-blue-600 text-white hover:bg-blue-700 min-h-[44px]">Agregar uno</button>
              <button onClick={openCreBulk} className="w-full sm:w-auto px-4 py-2 rounded bg-sky-600 text-white hover:bg-sky-700 min-h-[44px]">Importar varios</button>
            </div>
          </div>

          {showCreditText && (
            <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-slate-800">Gastos de crédito en texto</div>
                <button type="button" onClick={copyCreditExpensesText} disabled={!creditRowsFiltered.length} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50">
                  {creditTextCopied ? 'Copiado' : 'Copiar texto'}
                </button>
              </div>
              <textarea readOnly value={creditExportText} rows={Math.min(16, Math.max(7, creditRowsFiltered.length + 6))} className="w-full resize-y rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs text-slate-800 outline-none" aria-label="Texto de gastos de crédito" />
              {creditTextError && <div className="mt-2 text-xs font-medium text-red-600">{creditTextError}</div>}
            </div>
          )}

          {loading ? (
            <div className="text-gray-600">Cargando...</div>
          ) : err ? (
            <div className="text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{err}</div>
          ) : (
            <div className="overflow-x-auto rounded-xl ring-1 ring-gray-200 shadow-sm">
              <table className="min-w-[720px] w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="p-2 text-left">Fecha</th>
                    <th className="p-2 text-left">Concepto</th>
                    <th className="p-2 text-left">Tarjeta</th>
                    <th className="p-2 text-left">Notas</th>
                    <th className="p-2 text-left">Monto</th>
                    <th className="p-2 text-left">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {creditRowsFiltered.map((g) => {
                    const isRefund = isCreditRefundExpense(g);
                    const detalle = visibleExpenseDetail(g);
                      return (
                    <tr key={g.id} className="border-t border-gray-100 hover:bg-gray-50/60">
                      <td className="p-2 align-top">{g.fecha}</td>
                      <td className="p-2 align-top">{isRefund ? 'Reembolso' : <span className="capitalize">{displayConcepto(g.concepto, g.metodoPago)}</span>}</td>
                      <td className="p-2 align-top">{CARD_LABEL[g.tarjeta] || g.tarjeta || '-'}</td>
                      <td className="p-2 align-top">{detalle}</td>
                      <td className={`p-2 align-top font-semibold ${isRefund ? 'text-red-700' : ''}`}>{isRefund ? fmtSignedMoney(g.moneda, g.monto, '-') : fmtMoney(g.moneda, g.monto)}</td>
                      <td className="p-2 align-top">
                        <div className="flex items-center gap-2">
                          <button type="button" title="Editar" onClick={() => openEdit(g)} className="inline-flex items-center justify-center w-7 h-7 rounded border border-gray-300 text-gray-600 hover:bg-gray-100">
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M16.862 3.487a1.5 1.5 0 0 1 2.121 2.121l-10.02 10.02a4.5 4.5 0 0 1-1.757 1.07l-3.042.912a.75.75 0 0 1-.928-.928l.912-3.042a4.5 4.5 0 0 1 1.07-1.757l10.02-10.02Zm-2.12-.001L5.62 12.608a6 6 0 0 0-1.427 2.243l-.912 3.042a2.25 2.25 0 0 0 2.784 2.784l3.042-.912a6 6 0 0 0 2.243-1.427l9.121-9.121-6.433-6.433Z" /></svg>
                          </button>
                          <button type="button" title="Borrar" onClick={() => onDelete(g)} className="inline-flex items-center justify-center w-7 h-7 rounded border border-gray-300 text-red-600 hover:bg-red-50">
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M9 3.75A2.25 2.25 0 0 1 11.25 1.5h1.5A2.25 2.25 0 0 1 15 3.75V4.5h3.75a.75.75 0 0 1 0 1.5H5.25a.75.75 0 0 1 0-1.5H9v-.75ZM6.75 7.5h10.5l-.63 11.34a2.25 2.25 0 0 1-2.245 2.11H9.625a2.25 2.25 0 0 1-2.244-2.11L6.75 7.5Z" /></svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                  )})}
                  {creditRowsFiltered.length === 0 && (
                    <tr>
                      <td className="p-3 text-gray-500" colSpan={6}>No hay gastos de credito con esos filtros.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Modales */}
      {showDExtra && <DExtraPanel key={`dextra-${targetUserId}`}ownerUserId={externalConceptUserId} onAdvance={(id) => setEditingAdvance({ id, iniciarPago: true })} debts={extraDebts}
        onClose={() => setShowDExtra(false)} onCollected={onSalePaymentSaved} onLoansChanged={onExtraDebtChanged} onManualDebtSaved={onExtraDebtChanged} />}
      {repayingLoan && <ModalDevolucionPrestamo debt={repayingLoan} onClose={() => setRepayingLoanId(null)} onSaved={onExtraDebtChanged} />}
      {payingManualDebt && <ModalDeudaManual debt={payingManualDebt} onClose={() => setPayingManualDebtId(null)} onSaved={onExtraDebtChanged} />}
      {showBankImport && (
        <ModalImportarOperacionBancaria
          userId={targetUserId}
          ownerName={targetOwnerName}
          cards={cardsSummary}
          rows={rows}
          onClose={() => setShowBankImport(false)}
          onSaved={(row) => {
            if (row) upsertRow(row);
            refreshTotals();
          }}
        />
      )}
      {showDeb && (
        <ModalGastoDebito
          userId={targetUserId}
          expenseConcepts={expenseConcepts}
          rows={rows}
          defaultConcept={debitConceptFilter !== 'all' ? debitConceptFilter : ''}
          defaultPaymentCard={debitConceptFilter === 'pago_tarjeta' && debitPaymentCardFilter !== 'all' ? debitPaymentCardFilter : ''}
          onClose={() => setShowDeb(false)}
          onSaved={(row, { keepOpen } = {}) => {
            if (!keepOpen) setShowDeb(false);
            if (row) upsertRow(row);
            reloadAll({ includeGastos: true, useCache: false, silent: true });
          }}
        />
      )}
      {showCre && (
        <ModalGastoCredito
          userId={targetUserId}
          expenseConcepts={expenseConcepts}
          rows={rows}
          defaultCard={creditCardForCreate}
          onClose={() => setShowCre(false)}
          onSaved={(row, { keepOpen } = {}) => {
            if (!keepOpen) setShowCre(false);
            if (row) upsertRow(row);
            refreshTotals();
          }}
        />
      )}
      {showCreBulk && (
        <Suspense fallback={<div role="status">Cargando importador...</div>}>
        <ModalGastoCreditoMasivo
          userId={targetUserId}
          existingRows={rows}
          expenseConcepts={expenseConcepts}
          onStatementSaved={onBillingCycleSaved}
          onClose={() => setShowCreBulk(false)}
          onSaved={(createdRows, { failed = [] } = {}) => {
            if (Array.isArray(createdRows)) createdRows.forEach(upsertRow);
            if (failed.length) setErr(`Guardado masivo: ${failed.length} gasto(s) no pudieron guardarse. ${failed.slice(0, 3).join(' ')}`);
            notifyGastosChanged({ action: 'bulk-create', userId: targetUserId });
            reloadAll({ includeGastos: true, useCache: false, silent: true });
          }}
        />
        </Suspense>
      )}
      {showDebBulk && (
        <Suspense fallback={<div role="status">Cargando importador...</div>}>
        <ModalGastoCreditoMasivo
          mode="debito"
          initialDebitView="gastos"
          userId={targetUserId}
          existingRows={rows}
          expenseConcepts={expenseConcepts}
          onClose={() => setShowDebBulk(false)}
          onSaved={(createdRows, { failed = [] } = {}) => {
            if (Array.isArray(createdRows)) createdRows.forEach(upsertRow);
            if (failed.length) setErr(`Guardado masivo: ${failed.length} pago(s) no pudieron guardarse. ${failed.slice(0, 3).join(' ')}`);
            notifyGastosChanged({ action: 'bulk-create', userId: targetUserId });
            reloadAll({ includeGastos: true, useCache: false, silent: true });
          }}
        />
        </Suspense>
      )}
      {showTar && (
        <ModalTarjetas
          userId={targetUserId}
          orderedCards={orderedCards.map((card) => ({ id: String(card.id), name: CARD_LABEL[card.tipo] || card.tipo }))}
          onMoveCard={moveCard}
          onClose={() => setShowTar(false)}
          onSaved={() => {
            setShowTar(false);
            notifyGastosChanged({ action: 'cards', userId: targetUserId });
            reloadAll({ includeGastos: false, useCache: false, silent: true });
          }}
        />
      )}
      {showEfec && (
        <ModalEditarEfectivo
          userId={targetUserId}
          current={wallet}
          onClose={() => setShowEfec(false)}
          onSaved={(w) => {
            setShowEfec(false);
            setWallet(w);
            notifyGastosChanged({ action: 'wallet', userId: targetUserId });
          }}
        />
      )}
      {showLinePlanner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={(e) => { if (e.target === e.currentTarget) setShowLinePlanner(false); }}>
          <div className="w-full max-w-2xl max-h-[90vh] overflow-hidden rounded-2xl bg-white shadow-xl ring-1 ring-gray-200">
            <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-5 py-3">
              <div>
                <h3 className="text-lg font-semibold text-gray-900">Planificar compra con tarjetas</h3>
                <div className="text-sm text-gray-500">Asigna cada articulo completo a una tarjeta donde entre. No usa Interbank ni BBVA.</div>
              </div>
              <button
                type="button"
                onClick={() => setShowLinePlanner(false)}
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-100"
              >
                Cerrar
              </button>
            </div>

            <div className="max-h-[78vh] overflow-y-auto p-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-sm text-gray-700">
                  Compras (US$)
                  <textarea
                    value={linePlannerAmount}
                    onChange={(e) => setLinePlannerAmount(e.target.value)}
                    placeholder={'100\n250.50\n89.99'}
                    rows={3}
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500"
                  />
                  <div className="mt-1 text-xs text-gray-500">Una compra por linea. Cada linea se asigna completa a una tarjeta.</div>
                </label>
                <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Compra total</div>
                  <div className="mt-1 text-lg font-semibold text-gray-900">{fmtUsd(linePlanner.purchaseUsd)}</div>
                  <div className="text-xs text-gray-600">{fmtPen(linePlanner.purchasePen)} TC {TIPO_CAMBIO}</div>
                  <div className="mt-1 text-xs text-gray-500">{linePlanner.purchasesUsd.length} compra{linePlanner.purchasesUsd.length === 1 ? '' : 's'}</div>
                </div>
                <div className={`rounded-xl border p-3 ${linePlanner.uncoveredPen > 0 ? 'border-red-200 bg-red-50' : 'border-emerald-200 bg-emerald-50'}`}>
                  <div className={`text-xs font-semibold uppercase tracking-wide ${linePlanner.uncoveredPen > 0 ? 'text-red-700' : 'text-emerald-700'}`}>Linea restante</div>
                  <div className={`mt-1 text-lg font-semibold ${linePlanner.uncoveredPen > 0 ? 'text-red-900' : 'text-emerald-900'}`}>{fmtPen(Math.max(0, linePlanner.totalAfterPen))}</div>
                  <div className={`text-xs ${linePlanner.uncoveredPen > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                    {linePlanner.uncoveredPen > 0 ? `Faltan ${fmtPen(linePlanner.uncoveredPen)}` : `${fmtUsd(Math.max(0, linePlanner.totalAfterPen) / TIPO_CAMBIO)} disponible`}
                  </div>
                </div>
              </div>

              <div className="mt-4 grid gap-2">
                {linePlanner.rows.map((row) => (
                  <div key={row.id || row.tipo} className="rounded-lg border border-gray-200 bg-white px-3 py-2">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:items-center">
                      <div>
                        <div className="font-semibold text-gray-900">{row.label}</div>
                        <div className="text-xs text-gray-500">Linea {fmtPen(row.creditLine)}</div>
                      </div>
                      <div className="text-right sm:text-left">
                        <div className="text-xs text-gray-500">Disponible</div>
                        <div className="font-semibold text-gray-800">{fmtPen(row.available)}</div>
                      </div>
                      <div>
                        <div className="text-xs text-gray-500">Usar</div>
                        <div className={`font-semibold ${row.use > 0 ? 'text-blue-800' : 'text-gray-500'}`}>{fmtPen(row.use)}</div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-gray-500">Quedaria</div>
                        <div className="font-semibold text-gray-900">{fmtPen(row.remainingAfter)}</div>
                      </div>
                    </div>
                    {row.allocations.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {row.allocations.map((item) => (
                          <span key={item.id} className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800">
                            #{item.id} {fmtUsd(item.usd)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {linePlanner.rows.length === 0 && (
                  <div className="rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-500">No hay tarjetas de inversion disponibles.</div>
                )}
              </div>

              {linePlanner.unassignedPurchases.length > 0 && (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  <div className="font-semibold">Compras sin asignar</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {linePlanner.unassignedPurchases.map((item) => (
                      <span key={item.id} className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-red-200">
                        #{item.id} {fmtUsd(item.usd)} / {fmtPen(item.pen)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {linePlanner.purchasePen > 0 && (
                <div className="mt-3 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-sm text-blue-900">
                  Compra cubierta: <b>{fmtUsd(linePlanner.coveredPen / TIPO_CAMBIO)}</b> / <b>{fmtPen(linePlanner.coveredPen)}</b>
                  {linePlanner.uncoveredPen > 0 ? <>. Falta linea por <b>{fmtUsd(linePlanner.uncoveredPen / TIPO_CAMBIO)}</b> / <b>{fmtPen(linePlanner.uncoveredPen)}</b>.</> : <>. La linea total sobrante seria <b>{fmtPen(linePlanner.totalAfterPen)}</b>.</>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {editingGasto && (
        <ModalEditarGasto
          gasto={editingGasto}
          expenseConcepts={expenseConcepts}
          externalUserId={externalConceptUserId}
          onClose={closeEdit}
          onSaved={onEdited}
        />
      )}
      {editingSaleId && <ModalEditarVentaIngreso saleId={editingSaleId} onClose={() => setEditingSaleId(null)} onSaved={() => {
        const saleId = editingSaleId;
        setEditingSaleId(null);
        reloadAll({ includeGastos: true, useCache: false, silent: true });
        notifyGastosChanged({ action: 'sale-edit', userId: targetUserId, ventaId: saleId });
        notifySalesChanged({ source: 'gastos', action: 'update', ventaId: saleId });
        window.dispatchEvent(new Event('productos-updated'));
      }} />}
      {editingAdvance && <PanelVentaCuotas adelantoId={editingAdvance.id} initialIndex={editingAdvance.index} iniciarPago={editingAdvance.iniciarPago} onClose={() => setEditingAdvance(null)} onChanged={(saved) => {
        setAdvanceDetails((current) => ({ ...current, [saved.id]: saved }));
        setActiveAdelantos((current) => saved?.ventaId || saved?.canceladoAt
          ? current.filter((item) => item.id !== saved.id)
          : current.map((item) => item.id === saved?.id ? saved : item));
        reloadAll({ includeGastos: true, useCache: false, silent: true });
        notifyGastosChanged({ action: 'advance-edit', userId: targetUserId, adelantoId: saved?.id });
        if (saved?.ventaId) notifySalesChanged({ source: 'gastos', action: 'update', ventaId: saved.ventaId });
        window.dispatchEvent(new Event('productos-updated'));
      }} />}
      {collectingSale && (
        <ModalCobroVenta
          key={`${collectingSale.id}:${collectingSale.saleReceivedAmount}:${collectingSale.saleExchangeRate || ''}`}
          gasto={collectingSale}
          onClose={() => setCollectingSale(null)}
          onSaved={(updated) => {
            setCollectingSale(null);
            onSalePaymentSaved(updated);
          }}
        />
      )}
      {showCG && (
        <ModalCuotasYGastos
          onClose={() => setShowCG(false)}
          rows={rows}
          userId={targetUserId}
          onChanged={(createdRows) => {
            if (Array.isArray(createdRows)) createdRows.forEach(upsertRow);
            else reloadAll({ includeGastos: true, useCache: false, silent: true });
            notifyGastosChanged({ action: 'cuotas', userId: targetUserId });
            refreshTotals();
          }}
        />
      )}
      {showCiclosTarjeta && (
        <ModalCiclosTarjeta
          rows={rows}
          cards={orderedCards}
          onStatementSaved={onBillingCycleSaved}
          onRowUpdated={(updated) => {
            if (!updated?.id) return;
            setRows((current) => sortRows([updated, ...current.filter((row) => row.id !== updated.id)]));
            reloadAll({ includeGastos: true, useCache: false, silent: true });
          }}
          onClose={() => setShowCiclosTarjeta(false)}
        />
      )}
      {showCompraBudget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white shadow-xl ring-1 ring-gray-200">
            <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
              <div>
                <h3 className="text-lg font-semibold text-gray-900">Presupuesto para comprar</h3>
                <div className="text-sm text-gray-500">
                  {compraBudget?.seller ? `Vendedor: ${compraBudget.seller}` : 'Vendedor no asociado al usuario'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCompraBudget(false)}
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-100"
              >
                Cerrar
              </button>
            </div>

            <div className="p-5">
              {compraBudgetLoading ? (
                <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-6 text-sm text-gray-600">
                  Calculando presupuesto...
                </div>
              ) : compraBudgetError ? (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {compraBudgetError}
                </div>
              ) : !compraBudget?.seller ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  Este usuario no coincide con un vendedor conocido. Usa usuarios como Gonzalo o Renato para cruzar gastos con productos.
                </div>
              ) : compraBudgetCalc && (
                <>
                  <div className="mb-4 grid gap-3 sm:grid-cols-3">
                    <label className="text-sm text-gray-700">
                      Tipo de cambio para este calculo
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={compraBudgetTc}
                        onChange={(e) => setCompraBudgetTc(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                      />
                    </label>
                    <label className="text-sm text-gray-700">
                      Montos de terceros a restar del invertido (US$)
                      <textarea
                        value={compraBudgetThirdParty}
                        onChange={(e) => setCompraBudgetThirdParty(e.target.value)}
                        placeholder={'100\n250.50'}
                        rows={2}
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                      />
                    </label>
                    <label className="text-sm text-gray-700">
                      Extras manuales a sumar (S/)
                      <textarea
                        value={compraBudgetExtras}
                        onChange={(e) => setCompraBudgetExtras(e.target.value)}
                        placeholder={'100\n250.50'}
                        rows={2}
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                      />
                    </label>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                      <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Gastado total</div>
                      <div className="mt-2 text-2xl font-semibold text-gray-900">{fmtUsd(compraBudgetCalc.totalSpentUsd)}</div>
                      <div className="mt-1 text-sm font-semibold text-gray-700">{fmtPen(compraBudgetCalc.totalSpentPen)}</div>
                      <div className="mt-1 text-xs text-gray-500">Gasto total general</div>
                    </div>
                    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                      <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Invertido propio</div>
                      <div className="mt-2 text-2xl font-semibold text-gray-900">{fmtUsd(compraBudgetCalc.investedOwnUsd)}</div>
                      <div className="mt-1 text-sm font-semibold text-gray-700">{fmtPen(compraBudgetCalc.investedOwnPen)}</div>
                      <div className="mt-1 text-xs text-gray-500">Capital inmovilizado</div>
                    </div>
                    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                      <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Efectivo</div>
                      <div className="mt-2 text-2xl font-semibold text-gray-900">{fmtUsd(compraBudgetCalc.cashUsd)}</div>
                      <div className="mt-1 text-sm font-semibold text-gray-700">{fmtPen(compraBudgetCalc.cashPen)}</div>
                      <div className="mt-1 text-xs text-gray-500">USD + PEN convertido</div>
                    </div>
                    <div className={`rounded-xl border p-4 ${compraBudgetCalc.remainingUsd >= 0 ? 'border-emerald-200 bg-emerald-50' : 'border-red-200 bg-red-50'}`}>
                      <div className={`text-xs font-semibold uppercase tracking-wide ${compraBudgetCalc.remainingUsd >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>Resultado</div>
                      <div className={`mt-2 text-2xl font-semibold ${compraBudgetCalc.remainingUsd >= 0 ? 'text-emerald-900' : 'text-red-900'}`}>{fmtUsd(compraBudgetCalc.remainingUsd)}</div>
                      <div className={`mt-1 text-sm font-semibold ${compraBudgetCalc.remainingUsd >= 0 ? 'text-emerald-800' : 'text-red-800'}`}>{fmtPen(compraBudgetCalc.remainingPen)}</div>
                      <div className={`mt-1 text-xs ${compraBudgetCalc.remainingUsd >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>Invertido + efectivo + extras - gastado</div>
                    </div>
                  </div>

                  {(compraBudgetCalc.advanceDiscountPen > 0 || compraBudgetCalc.adelantosSaldoPen > 0) && (
                    <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                      Adelantos descontados del invertido: {fmtPen(compraBudgetCalc.advanceDiscountPen)}.
                      {' '}Saldo pendiente sumado a extras: {fmtPen(compraBudgetCalc.adelantosSaldoPen)}.
                    </div>
                  )}

                  <div className="mt-4">
                    <button
                      type="button"
                      onClick={() => setShowCompraBudgetTotals((prev) => !prev)}
                      className="w-full rounded-xl bg-gray-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-gray-700 sm:w-auto"
                    >
                      {showCompraBudgetTotals ? 'Ocultar total' : 'Ver total'}
                    </button>
                  </div>

                  {showCompraBudgetTotals && (
                    <div className="mt-4 grid gap-3 md:grid-cols-2">
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                        <div className="text-sm font-semibold text-emerald-900">Total con 20%</div>
                        <div className="mt-2 text-2xl font-semibold text-emerald-950">{fmtUsd(compraBudgetCalc.withFixedPctUsd)}</div>
                        <div className="mt-1 text-sm text-emerald-800">{fmtPen(compraBudgetCalc.withFixedPctPen)}</div>
                        <div className="mt-2 text-xs text-emerald-700">Solo suma 20% del invertido propio. Efectivo y extras quedan fijos.</div>
                      </div>
                      <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                        <label className="text-sm font-semibold text-gray-900">
                          Total con porcentaje
                          <input
                            type="number"
                            step="0.1"
                            value={compraBudgetCustomPct}
                            onChange={(e) => setCompraBudgetCustomPct(e.target.value)}
                            className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                          />
                        </label>
                        <div className="mt-3 text-2xl font-semibold text-gray-950">{fmtUsd(compraBudgetCalc.withCustomPctUsd)}</div>
                        <div className="mt-1 text-sm text-gray-700">{fmtPen(compraBudgetCalc.withCustomPctPen)}</div>
                        <div className="mt-2 text-xs text-gray-500">Solo suma el porcentaje del invertido propio. Efectivo y extras quedan fijos.</div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {showAnalisisMes && (
        <ModalAnalisisGastosMes
          rows={rows}
          onClose={() => setShowAnalisisMes(false)}
          onFullAnalysis={setVista ? () => {
            rememberTargetUser();
            setVista('analisisGastos');
          } : null}
        />
      )}
    </div>
  );
}





