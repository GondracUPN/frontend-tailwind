import React, { useEffect, useMemo, useRef, useState } from 'react';
import api, { API_URL } from '../api';
import CloseX from './CloseX';
import { createExpenseWithDuplicateCheck, ExpenseDuplicateCancelledError } from '../utils/createExpense';
import { INSTALLMENT_COUNTS, isCapitalMovementConcept, isCreditRefundExpense, isLoanReturnConcept, isLoanToClientConcept, LOAN_TO_CLIENT, normalizeDebitConcept, visibleExpenseDetail } from '../utils/expenseConcepts';
import * as XLSX from 'xlsx';
import * as pdfjsLib from 'pdfjs-dist/webpack';

const CREDIT_CONCEPTS = [
  'comida',
  'gusto',
  'inversion',
  'pago_envios',
  'deuda_cuotas',
  'gastos_recurrentes',
  'desgravamen',
  'intereses',
  'transporte',
  'reinicio',
  'cashback',
];
const DEBIT_EXPENSE_CONCEPTS = ['comida', 'gusto', 'itf', 'retiro_agente', 'gastos_recurrentes', 'transporte', 'pago_envios', 'bolsa', 'pago_tarjeta', LOAN_TO_CLIENT];
const DEBIT_BANKS = [
  { value: 'bcp', label: 'BCP' },
  { value: 'interbank', label: 'Interbank' },
  { value: 'bbva', label: 'BBVA' },
];

const CONCEPT_ALIASES = {
  comida: 'comida',
  gusto: 'gusto',
  inversion: 'inversion',
  'pago envios': 'pago_envios',
  pago_envios: 'pago_envios',
  'deuda en cuotas': 'deuda_cuotas',
  deuda_cuotas: 'deuda_cuotas',
  deuda_en_cuotas: 'deuda_cuotas',
  'gastos mensuales': 'gastos_recurrentes',
  gastos_recurrentes: 'gastos_recurrentes',
  desgravamen: 'desgravamen',
  transporte: 'transporte',
  reinicio: 'reinicio',
  cashback: 'cashback',
  'cashback reembolso': 'cashback',
  reembolso: 'cashback',
  devolucion: 'cashback',
  gustos: 'gusto',
  itf: 'itf',
  bolsa: 'bolsa',
  retiro_agente: 'retiro_agente',
  'retiro agente': 'retiro_agente',
};

const normalizeText = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

const isMonthlyInstallmentMovement = (value) => /\bcuota[\s._-]+del[\s._-]+mes\b/.test(normalizeText(value));
const isInstallmentPlanDetailsHeader = (value) => /^detalle\s+(?:de(?:l)?\s+)?plan\s+(?:de\s+)?cuotas\s+(?:en\s+)?soles\b/.test(normalizeText(value));

const ignoredInternalTransfer = (description) => /^transf\.\s*bco\.\s*(?:interba|bbva)/i.test(String(description || '').trim());

const isTransportExpenseDescription = (description) => {
  const text = normalizeText(description);
  return /\brides?\b/.test(text) || /\buber\b(?![\s*._-]*(?:eats|one)\b)/.test(text);
};

const classifyExpenseConcept = (description) => {
  const text = normalizeText(description);
  if (/reembolso|reembols|refund|devolucion/.test(text)) return 'cashback';
  if (/seguro\s+(?:de\s+)?desgravamen|\bdesgravamen\b/.test(text)) return 'desgravamen';
  if (/\bebay\b|sp\s*centex\s*luxury\s*goods/.test(text)) return 'inversion';
  if (/alignet|alinet|eshopex/.test(text)) return 'pago_envios';
  if (/amazon\s*prime/.test(text)) return 'gastos_recurrentes';
  if (isTransportExpenseDescription(text)) return 'transporte';
  if (/evaristo|\bpvea\b|plaza\s*vea|\btambo\b|\blisto\b|\bmetro\b|mcdonalds|mc\s*donald'?s|\boxxo\b|\bkfc\b|burger\s*king|pizza\s*hut|\bsubway\b|starbucks|dunkin|popeyes|\brappi\b|pedidos\s*ya|pedidosya|uber\s*eats|didi\s*food/.test(text)) return 'comida';
  return 'gusto';
};

const toConceptApi = (raw, mode = 'credito', options = []) => {
  if (mode === 'debito_gastos' && isLoanToClientConcept(raw)) return LOAN_TO_CLIENT;
  const key = normalizeText(raw);
  const mapped = CONCEPT_ALIASES[key] || key.replace(/\s+/g, '_');
  if ((mode === 'debito_gastos' ? DEBIT_EXPENSE_CONCEPTS : CREDIT_CONCEPTS).includes(mapped)) return mapped;
  return options.find((option) => option.value === mapped || normalizeText(option.label) === key)?.value || null;
};

const toMoneda = (raw) => {
  const key = normalizeText(raw).replace(/\./g, '');
  if (['pen', 'sol', 'soles', 's/', 's'].includes(key) || /\bpen\b|\bsoles?\b|s\//.test(key)) return 'PEN';
  if (['usd', 'dolar', 'dolares', '$', 'us$'].includes(key) || /\busd\b|\bdolares?\b|us\$/.test(key)) return 'USD';
  return null;
};

const toAmount = (raw) => {
  let s = String(raw || '').trim().replace(/\s+/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) {
    s = s.replace(/,/g, '');
  } else if (s.includes(',') && !s.includes('.')) {
    s = s.replace(/,/g, '.');
  }
  const n = Number(s);
  if (!isFinite(n) || n <= 0) return null;
  return n;
};

const toSignedAmount = (raw) => {
  let value = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!value) return null;
  const parenthesized = /^\(.*\)$/.test(value);
  const trailingMinus = /-$/.test(value);
  value = value.replace(/[()]/g, '').replace(/[^\d,.-]/g, '');
  value = value.replace(/-$/, '');
  if (value.includes(',') && value.includes('.')) value = value.replace(/,/g, '');
  else if (value.includes(',')) value = value.replace(',', '.');
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return null;
  return parenthesized || trailingMinus ? -Math.abs(number) : number;
};

const isMercadoPagoMerchant = (description) => /\bmercado\s*pago\b/.test(normalizeText(description));
const isItfMovement = (description) => /\bitf\b|impuesto\s+a\s+las\s+transacciones/.test(normalizeText(description));
const isPaymentMovement = (description) => !isItfMovement(description) && /\bpagos?\b|\bpago[_ -]?tarjeta\b|\bpag\.?\s*tarj\w*\b|\bpagtc\b|\bpag\.?\s*t\.?\s*prop\b/
  .test(normalizeText(description).replace(/\bmercado\s*pago\b/g, 'mercado_pago'));
const isCardPaymentMovement = (description) => /\bpago\s+(?:de\s+)?tarjeta\b|\bpago[_ -]?tarjeta\b|\bpag\.?\s*tarj\w*\b|\bpagtc\b|\bpag\.?\s*t\.?\s*prop\b/
  .test(normalizeText(description));
const abonoConcept = (description) => isPaymentMovement(description) ? 'pago_tarjeta' : 'ingreso';
const isPaymentOrBalanceMovement = (description) => isPaymentMovement(description) || /\bexceso\b|sdo\.?\s*acre|saldo\s+acre/i.test(normalizeText(description));
const isRefundMovement = (description) => /reembols|refund|devolucion|\bdev\.?\s*(?:compra|consumo|tarjeta)\b/.test(normalizeText(description));
const movementSide = (description) => /\[ABONO\]/i.test(description) ? 'abono' : /\[CARGO\]/i.test(description) ? 'cargo' : null;
const cleanMovementNote = (description) => String(description || '').replace(/\s*\[(?:ABONO|CARGO)\]\s*/gi, ' ').trim();
const debitExpenseConcept = (description) => {
  if (isItfMovement(description)) return 'itf';
  if (isCardPaymentMovement(description)) return 'pago_tarjeta';
  const concept = classifyExpenseConcept(description);
  return DEBIT_EXPENSE_CONCEPTS.includes(concept) ? concept : 'gusto';
};

const matrixToBulkLines = (matrix, mode = 'credito') => {
  const headerIndex = (matrix || []).findIndex((row) => {
    const headers = (row || []).map(normalizeText);
    return headers.some((header) => header.includes('fecha'))
      && headers.some((header) => /monto|importe|total|soles|dolares|\bpen\b|\busd\b|cargos?|debe|abonos?|haber/.test(header));
  });
  if (headerIndex < 0) return null;

  const headers = (matrix[headerIndex] || []).map(normalizeText);
  const findColumn = (...names) => headers.findIndex((header) => names.some((name) => header.includes(name)));
  const dateIndex = findColumn('fecha');
  const penAmountIndex = headers.findIndex((header) => /^(?:s\/|pen|soles?)$/.test(header)
    || (/(?:monto|importe|total)/.test(header) && /(?:\bpen\b|soles?|s\/)/.test(header)));
  const usdAmountIndex = headers.findIndex((header) => /^(?:us\$|usd|dolares?|\$)$/.test(header)
    || (/(?:monto|importe|total)/.test(header) && /(?:\busd\b|dolares?|us\$)/.test(header)));
  const amountIndex = headers.findIndex((header, index) => index !== penAmountIndex && index !== usdAmountIndex && /monto|importe|total/.test(header));
  const cargoIndex = headers.findIndex((header) => /cargos?|debe/.test(header));
  const abonoIndex = headers.findIndex((header) => /abonos?|haber/.test(header));
  const currencyIndex = findColumn('moneda');
  const conceptIndex = findColumn('concepto', 'categoria');
  const noteIndex = findColumn('nota', 'descripcion', 'detalle', 'comercio');
  if (mode === 'debito_abonos' && abonoIndex < 0) return null;
  if (dateIndex < 0 || (amountIndex < 0 && penAmountIndex < 0 && usdAmountIndex < 0 && cargoIndex < 0 && abonoIndex < 0)) return null;

  const dataRows = matrix.slice(headerIndex + 1);
  const planIndex = mode === 'credito' ? dataRows.findIndex((row) => (row || []).some(isInstallmentPlanDetailsHeader)) : -1;
  const entries = (planIndex < 0 ? dataRows : dataRows.slice(0, planIndex)).flatMap((row) => {
    if (mode === 'credito' && (row || []).some(isMonthlyInstallmentMovement)) return [];
    const noteText = noteIndex >= 0 ? String(row?.[noteIndex] || '') : '';
    const note = (mode === 'debito' && conceptIndex >= 0
      ? `${String(row?.[conceptIndex] || '')} ${noteText}`.trim()
      : noteText).replace(/\|/g, '/');
    if (ignoredInternalTransfer(note)) return [];
    if (mode === 'credito' && (cargoIndex >= 0 || abonoIndex >= 0)) {
      return [[cargoIndex, 'cargo'], [abonoIndex, 'abono']].filter(([index]) => index >= 0).map(([index, side]) => {
        const rawAmount = String(row?.[index] ?? '');
        return { row, rawAmount, note, signedAmount: toSignedAmount(rawAmount), explicitCurrency: null, side };
      });
    }
    if (cargoIndex >= 0 || abonoIndex >= 0) {
      const index = mode === 'debito_abonos' ? abonoIndex : cargoIndex;
      if (index < 0) return [];
      const rawAmount = String(row?.[index] ?? '');
      return [{ row, rawAmount, note, signedAmount: toSignedAmount(rawAmount), explicitCurrency: null }];
    }
    const currencyAmounts = [
      penAmountIndex >= 0 ? { index: penAmountIndex, currency: 'PEN' } : null,
      usdAmountIndex >= 0 ? { index: usdAmountIndex, currency: 'USD' } : null,
    ].filter(Boolean).map(({ index, currency }) => {
      const rawAmount = String(row?.[index] ?? '');
      return { row, rawAmount, note, signedAmount: toSignedAmount(rawAmount), explicitCurrency: currency };
    }).filter((entry) => entry.signedAmount);
    if (currencyAmounts.length) return currencyAmounts;
    const rawAmount = String(row?.[amountIndex] ?? '');
    return [{ row, rawAmount, note, signedAmount: toSignedAmount(rawAmount), explicitCurrency: null }];
  }).filter((entry) => entry.signedAmount);
  const movements = entries.filter((entry) => mode === 'debito_abonos' ? true : mode === 'debito'
    ? isPaymentMovement(entry.note)
    : mode === 'debito_gastos'
      ? !/\bexceso\b|sdo\.?\s*acre|saldo\s+acre/i.test(normalizeText(entry.note)) && !isRefundMovement(entry.note)
      : !isPaymentOrBalanceMovement(entry.note));

  // En extractos con ambos signos, un signo consistente para los pagos
  // identifica el signo opuesto como compra. Sin esa señal usamos la mayoría.
  const signedPurchases = mode === 'credito' ? movements.filter((entry) => !entry.side && !isRefundMovement(entry.note)
    && (conceptIndex < 0 || toConceptApi(entry.row[conceptIndex]) !== 'cashback')) : movements;
  const negativeCount = signedPurchases.filter((entry) => entry.signedAmount < 0).length;
  const positiveCount = signedPurchases.filter((entry) => entry.signedAmount > 0).length;
  const expenseSign = negativeCount || positiveCount
    ? (negativeCount >= positiveCount ? -1 : 1)
    : 0;

  const paymentSigns = new Set(entries.filter((entry) => !entry.side && isPaymentMovement(entry.note))
    .map((entry) => Math.sign(entry.signedAmount)));
  const hasPaymentSign = negativeCount > 0 && positiveCount > 0 && paymentSigns.size === 1;
  const creditExpenseSign = hasPaymentSign ? -[...paymentSigns][0] : expenseSign;

  return movements.flatMap(({ row, rawAmount, note, signedAmount, explicitCurrency, side }) => {
    if (mode === 'debito_abonos') {
      const currency = currencyIndex >= 0 ? toMoneda(row[currencyIndex]) || 'PEN' : 'PEN';
      return [`${abonoConcept(note)} | ${currency} | ${Math.abs(signedAmount)} | ${excelDateToText(row[dateIndex])} | ${note}`];
    }
    if (mode === 'debito') {
      const currency = explicitCurrency || (currencyIndex >= 0
        ? (toMoneda(row[currencyIndex]) || (/US\$|USD|\$/i.test(rawAmount) ? 'USD' : 'PEN'))
        : (/US\$|USD|\$/i.test(rawAmount) ? 'USD' : 'PEN'));
      return [`pago_tarjeta | ${currency} | ${Math.abs(signedAmount)} | ${excelDateToText(row[dateIndex])} | ${note}`];
    }
    const inferredConcept = classifyExpenseConcept(note);
    const isRefund = isRefundMovement(note) || (mode === 'credito' && (side === 'abono'
      || (conceptIndex >= 0 && toConceptApi(row[conceptIndex]) === 'cashback')
      || (!side && Math.sign(signedAmount) !== creditExpenseSign
        && (hasPaymentSign || negativeCount !== positiveCount || !isMercadoPagoMerchant(note)))));
    if (mode === 'debito_gastos' && !isRefund && cargoIndex < 0 && Math.sign(signedAmount) !== expenseSign
      && !isMercadoPagoMerchant(note) && !isItfMovement(note)) return [];
    const currency = explicitCurrency || (currencyIndex >= 0
      ? (toMoneda(row[currencyIndex]) || (/US\$|USD|\$/i.test(rawAmount) ? 'USD' : 'PEN'))
      : (/US\$|USD|\$/i.test(rawAmount) ? 'USD' : 'PEN'));
    const concept = mode === 'debito_gastos'
      ? (conceptIndex >= 0 && toConceptApi(row[conceptIndex], mode)) || debitExpenseConcept(note)
      : isRefund ? 'cashback' : (conceptIndex >= 0 && toConceptApi(row[conceptIndex]) ? row[conceptIndex] : inferredConcept);
    return [`${concept} | ${currency} | ${Math.abs(signedAmount)} | ${excelDateToText(row[dateIndex])} | ${note}`];
  });
};

export const spreadsheetToBulkLines = (data, fileName = '', mode = 'credito') => {
  // En CSV/TSV las fechas son texto dd/mm/yyyy. SheetJS puede convertir
  // 03/10/2026 a 10 de marzo si aplica su formato estadounidense.
  const isDelimitedText = /\.(?:csv|tsv)$/i.test(fileName);
  const workbook = XLSX.read(data, { type: 'array', cellDates: true, raw: isDelimitedText, ...(isDelimitedText ? { codepage: 65001 } : {}) });
  const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: '' });
  return matrixToBulkLines(matrix, mode);
};

const PDF_MONTHS = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12 };

const statementDates = (lines, label) => {
  const heading = lines.findIndex((line) => label.test(normalizeText(line)));
  if (heading < 0) return [];
  return [...lines.slice(heading, heading + 4).join(' ').matchAll(/\b(\d{1,2})\/(0?[1-9]|1[0-2])\/(20\d{2}|\d{2})\b/g)]
    .map(([, day, month, year]) => `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
};

const bcpCardFromPdf = (lines) => {
  const normalized = lines.map(normalizeText);
  if (normalized.some((line) => /\bestado de cuenta(?: de)? tarjeta american express\b/.test(line))) return 'bcp_amex';
  const hasVisaTitle = normalized.some((line) => /^estado de cuenta(?: de)? tarjeta visa\b/.test(line));
  const hasBcpSummary = normalized.some((line) => /^monto total facturado\b/.test(line));
  return hasVisaTitle && hasBcpSummary ? 'bcp_visa' : '';
};

export const bcpCycleFromPdf = (lines) => {
  if (!bcpCardFromPdf(lines)) return null;
  const [from, to] = statementDates(lines, /\bciclo de facturacion\b/);
  const [due] = statementDates(lines, /\bfecha limite de pago\b/);
  return from && to && due && from <= to && to < due ? { from, to, due } : null;
};

const INTERBANK_SECTIONS = [
  [/^pagos realizados\b/, 'payments'],
  [/^tus consumos\b/, 'purchases'],
  [/^otros cobros\b/, 'fees'],
  [/^(?:subtotal|tu estado de cuenta anterior)\b/, ''],
];

const isInterbankPdf = (lines) => {
  const normalized = lines.map(normalizeText);
  return normalized.some((line) => line.includes('interbank'))
    && normalized.some((line) => /^tu estado de cuenta anterior\b/.test(line))
    && normalized.some((line) => /^tus consumos\b/.test(line));
};

const IO_SUMMARY = /^tu pago del mes esta compuesto por\s*:?$/;
const isIoPdf = (lines) => lines.some((line) => /\btarjeta de credito io\b/.test(normalizeText(line)))
  || (lines.some((line) => IO_SUMMARY.test(normalizeText(line)))
    && lines.some((line) => /^consumos directos \(sin cuotas\)/.test(normalizeText(line))));
const creditCardFromPdf = (lines) => bcpCardFromPdf(lines) || (isInterbankPdf(lines) ? 'interbank' : isIoPdf(lines) ? 'io' : '');

export const interbankCycleFromPdf = (lines) => {
  if (!isInterbankPdf(lines)) return null;
  const period = lines.map((line) => normalizeText(line)
    .match(/\bdel (\d{2})\/(\d{2})\/(\d{4}) al cierre de (\d{2})\/(\d{2})\/(\d{4})\b/)).find(Boolean);
  const [due] = statementDates(lines, /^ultimo dia de pago\b/);
  if (!period || !due) return null;
  const [, fromDay, fromMonth, fromYear, toDay, toMonth, toYear] = period;
  // Interbank repite como inicio el cierre anterior; el ciclo empieza al día siguiente.
  const from = new Date(Date.UTC(Number(fromYear), Number(fromMonth) - 1, Number(fromDay) + 1)).toISOString().slice(0, 10);
  const to = `${toYear}-${toMonth}-${toDay}`;
  return from <= to && to < due ? { from, to, due } : null;
};

const interbankLinesToBulkText = (lines) => {
  const cycle = interbankCycleFromPdf(lines);
  if (!cycle) throw new Error('No se pudo leer el período del estado de cuenta Interbank.');
  const [year, month] = cycle.to.split('-');
  let section = '';
  return lines.flatMap((line) => {
    const heading = INTERBANK_SECTIONS.find(([pattern]) => pattern.test(normalizeText(line)));
    if (heading) { [, section] = heading; return []; }
    const movement = section && line.match(/^(\d{1,2})-([a-z]{3})\s+(.+?)\s+(-?[\d,]+\.\d{2})(?:\s+(-?[\d,]+\.\d{2}))?(?:\s+\[(PEN|USD)\])?$/i);
    if (!movement) return [];
    const [, day, monthText, description, first, second, currency] = movement;
    const date = statementDate(day, monthText, year, Number(month));
    if (!date || (section === 'payments' && !isRefundMovement(description))) return [];
    const amounts = second ? [[first, 'PEN'], [second, 'USD']] : [[first, currency?.toUpperCase() || 'PEN']];
    return amounts.flatMap(([raw, code]) => {
      const amount = toSignedAmount(raw);
      if (!amount) return [];
      const name = normalizeText(description);
      const concept = amount < 0 || isRefundMovement(description) ? 'cashback'
        : section === 'fees' && /\binteres(?:es)?\b/.test(name) ? 'intereses'
          : section === 'fees' && /\bdesgravamen\b/.test(name) ? 'desgravamen'
            : classifyExpenseConcept(description);
      return [`${concept} | ${code} | ${Math.abs(amount)} | ${date} | ${description.replace(/\s+\(\d\)$/, '').replace(/\|/g, '/')}`];
    });
  }).join('\n');
};

const STATEMENT_FEE = /^(intereses|gasto mensual por seguro de desgravamen)\s+([\d,.]+)(?:\s+([\d,.]+))?(?:\s+\[(pen|usd)\])?$/;

// iO muestra los cargos sin fecha en el resumen, en columnas de soles y dólares.
const ioSummaryFees = (lines, date) => {
  const heading = lines.findIndex((line) => IO_SUMMARY.test(normalizeText(line)));
  const start = heading >= 0 ? heading : lines.findIndex((line) => /^resumen de movimientos\b/.test(normalizeText(line)));
  if (start < 0) return [];
  const fees = [];
  for (const line of lines.slice(start + 1)) {
    const text = normalizeText(line);
    if (/^=?\s*pago (?:total|minimo) del mes|^informacion sobre/.test(text)) break;
    const match = text.match(/^\+?\s*(interes (?:compensatorio|moratorio)|seguro (?:de )?desgravamen)\s+([\d,.]+)\s+([\d,.]+)$/);
    if (!match) continue;
    if (!date) throw new Error('No se encontró la fecha del último consumo ni el cierre del estado de iO.');
    const [, label, pen, usd] = match;
    const concept = label.startsWith('seguro') ? 'desgravamen' : 'intereses';
    const note = line.trim().replace(/^\+\s*/, '').replace(/\s+[\d,.]+\s+[\d,.]+$/, '');
    for (const [currency, raw] of [['PEN', pen], ['USD', usd]]) {
      const amount = toAmount(raw);
      if (amount) fees.push(`${concept} | ${currency} | ${amount} | ${date} | ${note}`);
    }
  }
  return fees;
};

const statementDate = (day, monthText, year, cycleEndMonth) => {
  const month = PDF_MONTHS[normalizeText(monthText).slice(0, 3)];
  const transactionYear = month - cycleEndMonth > 6 ? Number(year) - 1 : year;
  return month ? `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${transactionYear}` : '';
};

const IO_MOVEMENT = /^\s*(\d{1,2})-(ENE|FEB|MAR|ABR|MAY|JUN|JUL|AGO|SEP|SET|OCT|NOV|DIC)\s+(.+?)\s+(\(?-?[\d,.]+-?\)?)\s+\[(PEN|USD)\]\s*$/i;

const ioCreditLines = (lines, year, endMonth, cycleEnd) => {
  const movements = [];
  let section = '';
  let lastPurchase = '';
  for (const line of lines) {
    const text = normalizeText(line);
    if (/^resumen de movimientos\b/.test(text) || IO_SUMMARY.test(text)) break;
    if (/^abonos\s*:?$/.test(text)) { section = 'credits'; continue; }
    if (/^consumos directos(?:\s*\(sin cuotas\))?\s*:?$/.test(text)) { section = 'purchases'; continue; }
    if (/^(?:subtotal|consumos en cuotas|plan de cuotas|detalle de plan de cuotas)\b/.test(text)) section = '';
    if (!section) continue;
    const match = cleanMovementNote(line).match(IO_MOVEMENT);
    if (!match) continue;
    const [, day, month, description, raw, currency] = match;
    // "Devolución pago de servicios" es un abono, aunque incluya la palabra pago.
    const credit = section === 'credits';
    if (credit && !isRefundMovement(description) && !/\bcash\s*back\b/.test(normalizeText(description))) continue;
    const amount = Math.abs(toSignedAmount(raw));
    const date = statementDate(day, month, year, endMonth);
    if (!amount || !date) continue;
    const iso = toIsoDate(date);
    if (!credit && iso > lastPurchase) lastPurchase = iso;
    const concept = credit ? 'cashback' : classifyExpenseConcept(description);
    movements.push([concept, currency.toUpperCase(), amount, date, description.replace(/\|/g, '/')].join(' | '));
  }
  // Puede haber intereses y seguro en meses sin compras.
  const feeDate = (lastPurchase || cycleEnd || '').split('-').reverse().join('/');
  return [...movements, ...ioSummaryFees(lines, feeDate)].join('\n');
};

export const pdfLinesToBulkText = (lines, mode = 'credito') => {
  if (mode === 'credito' && isInterbankPdf(lines)) return interbankLinesToBulkText(lines);
  const allText = lines.join(' ');
  const [, cycleEnd] = statementDates(lines, /\bciclo de facturacion\b/);
  const [, cycleYear, cycleMonth, cycleDay] = cycleEnd?.match(/^(\d{4})-(\d{2})-(\d{2})$/) || [];
  const bcpCredit = mode === 'credito' && bcpCardFromPdf(lines);
  const shortYear = allText.match(/\b\d{1,2}\/\d{1,2}\/(\d{2})\b/)?.[1];
  const detectedYear = cycleYear || allText.match(/\b(20\d{2})\b/)?.[1]
    || (shortYear ? `20${shortYear}` : new Date().getFullYear());
  if (mode === 'credito' && !bcpCredit && isIoPdf(lines)) {
    return ioCreditLines(lines, detectedYear, Number(cycleMonth), cycleEnd);
  }
  let pdfSection = '';
  let inInstallmentPlanDetails = false;
  return lines.flatMap((line) => {
    const normalizedLine = normalizeText(line);
    const fee = bcpCredit && cycleEnd && normalizedLine.match(STATEMENT_FEE);
    if (fee) {
      const [, label, first, second, currency] = fee;
      const concept = label === 'intereses' ? 'intereses' : 'desgravamen';
      const date = `${cycleDay}/${cycleMonth}/${cycleYear}`;
      const amounts = second ? [[first, 'PEN'], [second, 'USD']] : [[first, currency?.toUpperCase() || 'PEN']];
      return amounts.flatMap(([amount, code]) =>
        toAmount(amount) ? [`${concept} | ${code} | ${toAmount(amount)} | ${date} | ${label}`] : []);
    }
    if (mode === 'credito' && isInstallmentPlanDetailsHeader(normalizedLine)) {
      inInstallmentPlanDetails = true;
    }
    if (inInstallmentPlanDetails) return [];
    if (mode === 'credito' && isMonthlyInstallmentMovement(normalizedLine)) return [];
    if (/^(?:abonos|creditos)(?:\s+y\s+(?:abonos|creditos))?$/.test(normalizedLine)) { pdfSection = 'credits'; return []; }
    if (/^consumos directos/.test(normalizedLine)) { pdfSection = 'purchases'; return []; }
    if (/^consumos en cuotas/.test(normalizedLine)) { pdfSection = 'installments'; return []; }
    if (/^resumen de movimientos|^plan de cuotas|^informacion sobre/.test(normalizedLine)) { pdfSection = ''; return []; }
    if (/\bAV\.|XX-XXXX|X{4,}|ESTADO\s+DE\s+CUENTA|PAG\s+\d+\s+DE\s+\d+/i.test(line)) return [];
    const side = movementSide(line);
    if (mode === 'debito_abonos' && side !== 'abono') return [];
    if (['debito', 'debito_gastos'].includes(mode) && side === 'abono') return [];
    const cleanLine = cleanMovementNote(line);
    const bcp = cleanLine.match(/^\s*(\d{1,2})(Ene|Feb|Mar|Abr|May|Jun|Jul|Ago|Sep|Set|Oct|Nov|Dic)\s+(\d{1,2})(Ene|Feb|Mar|Abr|May|Jun|Jul|Ago|Sep|Set|Oct|Nov|Dic)\s+(.+?)\s+(\(?-?[\d,.]+-?\)?)\s*(?:\[(PEN|USD)\])?\s*$/i);
    if (bcp) {
      const middle = bcp[5].trim();
      const operation = [...middle.matchAll(/\b(CONSUMO|DEVOLUCI[OÓ]N|PAGO)\b/gi)].at(-1)?.[1] || '';
      const isPayment = !isItfMovement(middle) && (isPaymentMovement(middle) || /PAGO/i.test(operation));
      if (mode === 'debito' ? !isPayment : mode === 'debito_abonos' ? false : mode === 'debito_gastos' ? isPayment && side !== 'cargo' : isPayment || isPaymentOrBalanceMovement(middle)) return [];
      const signedAmount = toSignedAmount(bcp[6]);
      const isRefund = /DEVOLUCI/i.test(operation) || isRefundMovement(middle)
        || (mode === 'credito' && (side === 'abono' || signedAmount < 0));
      if (mode === 'debito_gastos' && isRefund) return [];
      const description = middle.replace(/\s+\b(CONSUMO|DEVOLUCI[OÓ]N)\b.*$/i, '').trim();
      // El marcador proviene de la columna visual real del PDF y tiene
      // prioridad. El código 840 queda solo como respaldo para PDFs antiguos.
      const currency = bcp[7]?.toUpperCase() || (/\b840\b/.test(middle) ? 'USD' : 'PEN');
      const date = statementDate(bcp[3], bcp[4], detectedYear, Number(cycleMonth));
      const amount = Math.abs(signedAmount);
      if (!date || !amount) return [];
      const concept = mode === 'debito' ? 'pago_tarjeta' : mode === 'debito_abonos' ? abonoConcept(description) : mode === 'debito_gastos' ? debitExpenseConcept(description) : isRefund ? 'cashback' : classifyExpenseConcept(description);
      return [`${concept} | ${currency} | ${amount} | ${date} | ${description.replace(/\|/g, '/')}${isRefund ? ' DEVOLUCION' : ''}`];
    }

    // iO: los créditos del comercio se encuentran en Abonos o vienen con signo inverso.
    const io = cleanLine.match(IO_MOVEMENT);
    if (io) {
      const isPayment = isPaymentMovement(io[3]);
      const signedAmount = toSignedAmount(io[4]);
      const isRefund = isRefundMovement(io[3]) || (mode === 'credito' && (side === 'abono' || pdfSection === 'credits' || signedAmount < 0));
      if (mode === 'debito' ? !isPayment : mode === 'debito_abonos' ? false : mode === 'debito_gastos' ? pdfSection === 'credits' && !isRefund : isPaymentOrBalanceMovement(io[3])) return [];
      if (mode === 'debito_gastos' && isRefund) return [];
      if (!['debito', 'debito_abonos'].includes(mode) && !['purchases', 'installments'].includes(pdfSection) && !isRefund) return [];
      const date = statementDate(io[1], io[2], detectedYear, Number(cycleMonth));
      const amount = Math.abs(signedAmount);
      if (!date || !amount) return [];
      const description = io[3].trim();
      const concept = mode === 'debito' ? 'pago_tarjeta' : mode === 'debito_abonos' ? abonoConcept(description) : mode === 'debito_gastos' ? debitExpenseConcept(description) : isRefund ? 'cashback' : classifyExpenseConcept(description);
      return [`${concept} | ${io[5].toUpperCase()} | ${amount} | ${date} | ${description.replace(/\|/g, '/')}`];
    }

    // Banco Falabella/CMR: dos fechas completas, detalle y monto. La palabra
    // Pago manda sobre el signo; así un pago negativo nunca se vuelve gasto.
    const falabella = cleanLine.match(/^\s*(\d{1,2}\/\d{1,2}\/20\d{2})\s+(\d{1,2}\/\d{1,2}\/20\d{2})\s+(.+?)\s+(\(?-?[\d,.]+-?\)?)\s*(?:\[(PEN|USD)\])?\s*$/i);
    if (falabella) {
      const description = falabella[3].trim();
      if (mode === 'debito' ? !isPaymentMovement(description) : mode === 'debito_abonos' || mode === 'debito_gastos' ? false : isPaymentOrBalanceMovement(description)) return [];
      if (mode === 'debito_gastos' && isRefundMovement(description)) return [];
      const amount = toSignedAmount(falabella[4]);
      if (!amount) return [];
      const currency = falabella[5]?.toUpperCase() || (/\[(?:USD|DOLARES?)\]|US\$|\bUSD\b/i.test(line) ? 'USD' : 'PEN');
      const isRefund = isRefundMovement(description) || (mode === 'credito' && (side === 'abono' || amount < 0));
      const concept = mode === 'debito' ? 'pago_tarjeta' : mode === 'debito_abonos' ? abonoConcept(description) : mode === 'debito_gastos' ? debitExpenseConcept(description) : isRefund ? 'cashback' : classifyExpenseConcept(description);
      return [`${concept} | ${currency} | ${Math.abs(amount)} | ${falabella[1]} | ${description.replace(/\|/g, '/')}`];
    }
    const dateMatch = cleanLine.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
    if (!dateMatch) return [];
    const amountMatches = [...cleanLine.matchAll(/(?:US\$|USD|\$|S\/)\s*\(?-?\s*[\d.,]+\)?-?|\(?-\s*[\d.,]+\)?|\([\d.,]+\)/gi)];
    const visualCurrency = cleanLine.match(/\[(PEN|USD)\]\s*$/i)?.[1]?.toUpperCase();
    const amountToken = ((side || visualCurrency || pdfSection === 'credits') && cleanLine
      .replace(/\s*\[(?:PEN|USD)\]\s*$/i, '').match(/\s+((?:US\$|USD|\$|S\/)?\s*\(?-?[\d.,]+-?\)?)\s*$/i)?.[1])
      || amountMatches.at(-1)?.[0];
    const signedAmount = toSignedAmount(amountToken);
    const description = cleanLine.replace(dateMatch[0], ' ').replace(amountToken || '', ' ').replace(/\[(?:PEN|USD)\]\s*$/i, '').replace(/\s+/g, ' ').trim();
    const isRefund = isRefundMovement(description) || (mode === 'credito' && (side === 'abono' || pdfSection === 'credits'));
    if (!signedAmount) return [];
    if (mode === 'debito' ? !isPaymentMovement(description) : mode === 'debito_abonos' || mode === 'debito_gastos' ? false : isPaymentOrBalanceMovement(description)) return [];
    if (mode === 'debito_gastos' && isRefund) return [];
    // Si conocemos la columna visual, el signo deja de ser una señal de
    // moneda o de tipo de movimiento. Algunos bancos muestran consumos en
    // positivo y otros en negativo.
    if (!['debito', 'debito_abonos'].includes(mode) && !visualCurrency && !(signedAmount < 0) && !isRefund
      && !/\b(?:consumo|compra)\b/.test(normalizeText(description)) && !isMercadoPagoMerchant(description)
      && side !== 'cargo'
      && !(mode === 'debito_gastos' && isItfMovement(description))) return [];
    const date = `${String(dateMatch[1]).padStart(2, '0')}/${String(dateMatch[2]).padStart(2, '0')}/${dateMatch[3] || detectedYear}`;
    const currency = visualCurrency || (/US\$|USD|\$/i.test(amountToken || '') && !/S\//i.test(amountToken || '') ? 'USD' : 'PEN');
    const concept = mode === 'debito' ? 'pago_tarjeta' : mode === 'debito_abonos' ? abonoConcept(description) : mode === 'debito_gastos' ? debitExpenseConcept(description) : isRefund ? 'cashback' : classifyExpenseConcept(description);
    return [`${concept} | ${currency} | ${Math.abs(signedAmount)} | ${date} | ${description.replace(/\|/g, '/')}`];
  }).join('\n');
};

export const pdfTextItemsToLines = (textItems) => {
  const groups = new Map();
  textItems.forEach((item) => {
    const y = Math.round(Number(item.transform?.[5] || 0) / 3) * 3;
    if (!groups.has(y)) groups.set(y, []);
    groups.get(y).push({ x: Number(item.transform?.[4] || 0), text: String(item.str || '') });
  });
  const pageHasCurrencyColumns = textItems.some((item) => normalizeText(item.str) === 'soles')
    && textItems.some((item) => normalizeText(item.str) === 'dolares');
  const currencyHeaders = pageHasCurrencyColumns
    ? textItems.filter((item) => ['soles', 'dolares'].includes(normalizeText(item.str)))
      .map((item) => ({ currency: normalizeText(item.str) === 'dolares' ? 'USD' : 'PEN', x: Number(item.transform?.[4] || 0) }))
    : [];
  // Interbank titula sus columnas S/ y US$; algunos cobros solo traen una de las dos.
  const interbankHeaders = textItems.some((item) => /^(?:tus consumos|otros cobros|pagos realizados)$/.test(normalizeText(item.str)))
    ? textItems.filter((item) => ['s/', 'us$'].includes(normalizeText(item.str)))
      .map((item) => ({ currency: normalizeText(item.str) === 's/' ? 'PEN' : 'USD', x: Number(item.transform?.[4] || 0) }))
    : [];
  const sideHeaderCandidates = textItems.filter((item) => /\bcargos?\b|\bdebe\b|\babonos?\b|\bhaber\b/i.test(normalizeText(item.str)))
    .map((item) => ({ side: /abono|haber/i.test(item.str) ? 'ABONO' : 'CARGO', x: Number(item.transform?.[4] || 0) }));
  // Una mención aislada como "Cuenta de cargo" no es una columna de movimientos.
  // Tampoco las notas de Interbank ("se debe a", "no haber realizado").
  const sideHeaders = !interbankHeaders.length && sideHeaderCandidates.some((item) => item.side === 'CARGO')
    && sideHeaderCandidates.some((item) => item.side === 'ABONO')
    ? sideHeaderCandidates : [];
  const lines = [];
  [...groups.entries()].sort((a, b) => b[0] - a[0]).forEach(([, items]) => {
    const ordered = items.sort((a, b) => a.x - b.x);
    let line = ordered.map((item) => item.text).join(' ').replace(/\s+/g, ' ').trim();
    const looksLikeTransaction = /^\d{1,2}-?(?:ENE|FEB|MAR|ABR|MAY|JUN|JUL|AGO|SEP|SET|OCT|NOV|DIC)\b/i.test(line)
      || /^\d{1,2}[/-]\d{1,2}[/-](?:\d{2}|20\d{2})\b/.test(line);
    const fee = normalizeText(line).match(STATEMENT_FEE);
    const amountItem = [...ordered].reverse().find((item) => /^\(?-?[\d,.]+-?\)?$/.test(item.text.trim()));
    if (currencyHeaders.length && (looksLikeTransaction || (fee && !fee[3]))) {
      if (amountItem) {
        const nearest = [...currencyHeaders].sort((a, b) => Math.abs(a.x - amountItem.x) - Math.abs(b.x - amountItem.x))[0];
        if (nearest) line += ` [${nearest.currency}]`;
      }
    }
    if (interbankHeaders.length && looksLikeTransaction
      && ordered.filter((item) => /^-?[\d,]+\.\d{2}$/.test(item.text.trim())).length === 1) {
      const nearest = [...interbankHeaders].sort((a, b) => Math.abs(a.x - amountItem.x) - Math.abs(b.x - amountItem.x))[0];
      line += ` [${nearest.currency}]`;
    }
    if (sideHeaders.length && looksLikeTransaction) {
      if (amountItem) {
        const nearest = [...sideHeaders].sort((a, b) => Math.abs(a.x - amountItem.x) - Math.abs(b.x - amountItem.x))[0];
        if (nearest) line += ` [${nearest.side}]`;
      }
    }
    lines.push(line);
  });
  return lines.filter(Boolean);
};

const extractPdfTextLines = async (file, password = '') => {
  const document = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), password: password || undefined }).promise;
  const lines = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    lines.push(...pdfTextItemsToLines(content.items));
  }
  return lines;
};

const toIsoDate = (raw) => {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const dd = Number(m[1]);
  const mm = Number(m[2]);
  const yyyy = Number(m[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const iso = `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  const dt = new Date(`${iso}T00:00:00`);
  if (
    dt.getFullYear() !== yyyy ||
    dt.getMonth() + 1 !== mm ||
    dt.getDate() !== dd
  ) return null;
  return iso;
};

export const parseBulkRows = (text, mode = 'credito', conceptOptions = []) => {
  let lines = String(text || '').split(/\r?\n/);
  // Excel/Sheets pega TSV, mientras Interbank entrega CSV. XLSX interpreta
  // correctamente comillas, comas internas y ambos delimitadores.
  if (!lines.some((line) => line.includes('|'))) {
    try {
      const pastedBook = XLSX.read(String(text || ''), { type: 'string', raw: true });
      const pastedMatrix = XLSX.utils.sheet_to_json(pastedBook.Sheets[pastedBook.SheetNames[0]], { header: 1, defval: '' });
      const converted = matrixToBulkLines(pastedMatrix, mode);
      if (converted) lines = converted;
    } catch {
      // El validador normal mostrará las líneas que no tengan un formato válido.
    }
  }
  const planIndex = mode === 'credito' ? lines.findIndex(isInstallmentPlanDetailsHeader) : -1;
  if (planIndex >= 0) lines = lines.slice(0, planIndex);
  const rows = [];
  const errors = [];

  lines.forEach((lineRaw, idx) => {
    const line = String(lineRaw || '').trim();
    if (!line) return;
    if (mode === 'credito' && isMonthlyInstallmentMovement(line)) return;

    const parts = line.split('|').map((x) => String(x || '').trim());
    if (parts.length < 4 || parts.length > 5) {
      errors.push(`Linea ${idx + 1}: usa exactamente "concepto | moneda | monto | fecha | nota(opcional)".`);
      return;
    }

    const inputConcept = mode === 'debito_abonos'
      ? (isPaymentMovement(parts[0]) ? 'pago_tarjeta' : ['ingreso', 'ingresos'].includes(normalizeText(parts[0])) ? 'ingreso' : null)
      : mode === 'debito'
      ? (isPaymentMovement(parts[0]) ? 'pago_tarjeta' : null)
      : toConceptApi(parts[0], mode, conceptOptions);
    if (!inputConcept) {
      errors.push(`Linea ${idx + 1}: concepto invalido "${parts[0]}".`);
      return;
    }

    const moneda = toMoneda(parts[1]);
    if (!moneda) {
      errors.push(`Linea ${idx + 1}: moneda invalida "${parts[1]}". Usa PEN o USD.`);
      return;
    }
    if (mode === 'debito_abonos' && moneda !== 'PEN') {
      errors.push(`Linea ${idx + 1}: los abonos de este estado deben estar en soles.`);
      return;
    }

    const monto = toAmount(parts[2]);
    if (!monto) {
      errors.push(`Linea ${idx + 1}: monto invalido "${parts[2]}".`);
      return;
    }

    const fecha = toIsoDate(parts[3]);
    if (!fecha) {
      errors.push(`Linea ${idx + 1}: fecha invalida "${parts[3]}". Formato requerido: dd/mm/yyyy.`);
      return;
    }

    const notas = parts[4] ? parts[4].trim() : null;
    if (['debito_abonos', 'debito_gastos'].includes(mode) && ignoredInternalTransfer(notas)) return;
    if (mode === 'debito_gastos' && isRefundMovement(notas) && inputConcept !== 'itf') {
      errors.push(`Linea ${idx + 1}: las devoluciones no se agregan como cargos de débito.`);
      return;
    }
    const concept = mode === 'debito_abonos' ? inputConcept : mode === 'debito' ? 'pago_tarjeta'
      : mode !== 'debito_gastos' && isRefundMovement(notas) ? 'cashback'
      : inputConcept !== 'cashback' && inputConcept !== LOAN_TO_CLIENT && isTransportExpenseDescription(notas) ? 'transporte'
      : inputConcept;
    if (concept === 'gusto' && !notas) {
      errors.push(`Linea ${idx + 1}: para concepto "gusto" la nota es obligatoria.`);
      return;
    }

    rows.push({
      lineNumber: idx + 1,
      body: {
        concepto: concept,
        metodoPago: ['debito_gastos', 'debito_abonos'].includes(mode) ? 'debito' : mode,
        moneda,
        monto,
        fecha,
        notas,
      },
    });
  });

  return { rows, errors };
};

const excelDateToText = (value) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return `${String(value.getDate()).padStart(2, '0')}/${String(value.getMonth() + 1).padStart(2, '0')}/${value.getFullYear()}`;
  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) return `${String(parsed.d).padStart(2, '0')}/${String(parsed.m).padStart(2, '0')}/${parsed.y}`;
  }
  const raw = String(value || '').trim();
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : raw;
};

const validExchangeRate = (value) => {
  if (value == null || String(value).trim() === '') return null;
  const rate = Number(value);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
};
const money = (value) => Number(Number(value).toFixed(2));
const amountLabel = (currency, amount) => `${currency === 'USD' ? '$' : 'S/'} ${Number(amount).toFixed(2)}`;
const statementAmountLabel = (row, refund) => amountLabel(row.moneda, refund ? -Math.abs(Number(row.monto)) : row.monto);

export const debitPaymentBody = (body, exchangeRate) => {
  const rate = validExchangeRate(exchangeRate);
  if (!rate) return { ...body, pagoObjetivo: body.moneda };
  if (body.moneda === 'USD') return {
    ...body, moneda: 'PEN', monto: money(Number(body.monto) * rate),
    pagoObjetivo: 'USD', montoUsdAplicado: money(body.monto), tipoCambioDia: rate,
  };
  return {
    ...body, pagoObjetivo: 'USD', montoUsdAplicado: money(Number(body.monto) / rate), tipoCambioDia: rate,
  };
};

const matchingAmounts = (source, target, exchangeRate, mode) => {
  const sourceAmount = Math.abs(Number(source.monto));
  const targetAmount = Math.abs(Number(target.monto));
  if (normalizeText(source.moneda) === normalizeText(target.moneda)) return Math.abs(sourceAmount - targetAmount) < 0.005;
  if (mode !== 'debito') return false;
  const savedRate = validExchangeRate(target.tasaUsdPen);
  const enteredRate = validExchangeRate(exchangeRate);
  if (source.moneda === 'USD' && target.moneda === 'PEN') {
    const appliedUsd = validExchangeRate(target.montoUsdAplicado);
    return (savedRate != null && Math.abs(sourceAmount - money(targetAmount / savedRate)) < 0.015)
      || (savedRate == null && appliedUsd != null && Math.abs(sourceAmount - appliedUsd) < 0.015)
      || (enteredRate != null && Math.abs(sourceAmount - money(targetAmount / enteredRate)) < 0.015);
  }
  if (source.moneda === 'PEN' && target.moneda === 'USD') {
    return savedRate != null && Math.abs(sourceAmount - money(targetAmount * savedRate)) < 0.015;
  }
  return false;
};

export const compareBulkExpenses = (importedRows, savedRows, card, mode = 'credito', exchangeRates = {}) => {
  const imported = (importedRows || []).map((row) => ({ ...row.body, _lineNumber: row.lineNumber })).sort((a, b) =>
    String(a.fecha || '').localeCompare(String(b.fecha || '')) || Number(a.monto || 0) - Number(b.monto || 0));
  if (!imported.length) return null;
  const dates = imported.map((row) => row.fecha).filter(Boolean).sort();
  const from = dates[0];
  const to = dates[dates.length - 1];
  const dayValue = (value) => {
    const time = new Date(`${String(value || '').slice(0, 10)}T00:00:00Z`).getTime();
    return Number.isFinite(time) ? time : 0;
  };
  const oneDay = 24 * 60 * 60 * 1000;
  const candidateFrom = new Date(dayValue(from) - oneDay).toISOString().slice(0, 10);
  const candidateTo = new Date(dayValue(to) + oneDay).toISOString().slice(0, 10);
  const normalizedCard = normalizeText(card).replace(/[^a-z0-9]/g, '');
  const isSavedCardPayment = (row) => normalizeText(row.concepto).replace(/\s+/g, '_') === 'pago_tarjeta';
  const savedMovements = mode === 'debito_abonos' ? (savedRows || []).flatMap((row) => {
    if (!['card', 'debt', 'cash'].includes(row.salePaymentType)) return [row];
    const history = Array.isArray(row.salePaymentHistory) ? row.salePaymentHistory : [];
    if (history.length) return history.flatMap((payment, index) =>
      payment.cancelledAt || !(Number(payment.amount) > 0) ? [] : [{
        ...row, id: `${row.id}-pago-${index}`, monto: payment.amount, fecha: payment.paidAt,
        tarjeta: payment.bank || row.tarjeta, notas: `${row.saleSku || row.notas || ''} · cobro ${index + 1}`,
      }]);
    return Number(row.saleReceivedAmount) > 0
      ? [{ ...row, monto: row.saleReceivedAmount, fecha: row.salePaidAt || row.fecha }]
      : [];
  }) : (savedRows || []);
  const candidates = savedMovements.filter((row) => String(row.fecha || '').slice(0, 10) >= candidateFrom
    && String(row.fecha || '').slice(0, 10) <= candidateTo
    && !(['debito_abonos', 'debito_gastos'].includes(mode) && ignoredInternalTransfer(row.notas)) && (mode === 'debito_abonos'
    ? normalizeText(row.metodoPago) === 'debito'
      && normalizeText(row.moneda) === 'pen'
      && (isSavedCardPayment(row)
        || ((normalizeDebitConcept(row.concepto) === 'ingreso' || isLoanReturnConcept(row.concepto))
          && normalizeText(row.tarjeta).replace(/[^a-z0-9]/g, '') === normalizedCard))
    : mode === 'debito_gastos'
    ? normalizeText(row.metodoPago) === 'debito'
      && !['ingreso', 'ingresos', 'cashback'].includes(normalizeText(row.concepto))
      && !isLoanReturnConcept(row.concepto)
      && (!isLoanToClientConcept(row.concepto) || normalizeText(row.tarjeta) === normalizedCard)
    : normalizeText(row.metodoPago) === mode
      && (mode !== 'debito' || normalizeText(row.concepto) === 'pago_tarjeta')
      && normalizeText(mode === 'debito' ? row.tarjetaPago : row.tarjeta).replace(/[^a-z0-9]/g, '') === normalizedCard))
    .sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')) || Number(a.monto || 0) - Number(b.monto || 0));
  const used = new Set();
  const isStatementFee = (concept) => ['intereses', 'desgravamen'].includes(concept);
  const findMatch = (source, maximumDateDifference) => {
    const matchingIndexes = candidates.map((target, candidateIndex) => ({ target, candidateIndex }))
      .filter(({ target, candidateIndex }) => !used.has(candidateIndex)
        && (mode !== 'debito_gastos' || source.concepto !== 'pago_tarjeta' || isSavedCardPayment(target))
        && (mode !== 'debito_gastos' || source.concepto !== LOAN_TO_CLIENT || isLoanToClientConcept(target.concepto))
        && (mode !== 'debito_abonos' || (source.moneda === 'PEN'
          && (source.concepto === 'pago_tarjeta'
            ? isSavedCardPayment(target)
            : normalizeDebitConcept(target.concepto) === 'ingreso' || isLoanReturnConcept(target.concepto))))
        && (mode === 'credito'
          ? (source.concepto === 'cashback') === isCreditRefundExpense(target)
          : source.concepto !== 'cashback' || normalizeText(target.concepto) === 'cashback')
        && (mode !== 'credito'
          || (!isStatementFee(source.concepto) && !isStatementFee(normalizeText(target.concepto)))
          || source.concepto === normalizeText(target.concepto))
        && matchingAmounts(source, target, exchangeRates[source._lineNumber], mode)
        && Math.abs(dayValue(target.fecha) - dayValue(source.fecha)) <= maximumDateDifference)
      .sort((a, b) => (mode === 'debito_gastos'
        ? Number(isSavedCardPayment(a.target) !== (source.concepto === 'pago_tarjeta')) - Number(isSavedCardPayment(b.target) !== (source.concepto === 'pago_tarjeta'))
        : 0) || Math.abs(dayValue(a.target.fecha) - dayValue(source.fecha)) - Math.abs(dayValue(b.target.fecha) - dayValue(source.fecha)));
    const index = matchingIndexes[0]?.candidateIndex ?? -1;
    if (index >= 0) used.add(index);
    return index >= 0 ? candidates[index] : null;
  };
  const exactMatches = ['credito', 'debito_abonos'].includes(mode) ? imported.map((source) => findMatch(source, 0)) : [];
  const pairs = imported.map((source, index) => ({
    source,
    sourceIndex: source._lineNumber,
    target: exactMatches[index] || findMatch(source, oneDay),
  }));
  const missing = pairs.filter((pair) => !pair.target).map((pair) => pair.source);
  const remaining = mode === 'debito_abonos' ? [] : candidates.filter((row, index) => {
    const date = String(row.fecha || '').slice(0, 10);
    return !used.has(index) && (mode !== 'credito' || (date >= from && date <= to));
  });
  if (mode === 'credito' || mode === 'debito_abonos') {
    const displayRows = [
      ...pairs.map((pair) => ({ imported: pair.source, saved: pair.target, matched: Boolean(pair.target), sourceIndex: pair.sourceIndex })),
      ...remaining.map((saved) => ({ imported: null, saved, matched: false, sourceIndex: null })),
    ];
    if (mode === 'credito') {
      const displayDate = (row) => String(row.imported?.fecha || row.saved?.fecha || '').slice(0, 10);
      displayRows.sort((a, b) => displayDate(a).localeCompare(displayDate(b)));
    }
    const shownCandidates = displayRows.flatMap((row) => row.saved ? [row.saved] : []);
    return { from, to, totalImported: imported.length, matched: used.size, missing, pairs, displayRows, imported, candidates: shownCandidates, onlyInSystem: remaining };
  }
  const importedDates = [...new Set(imported.map((row) => row.fecha))].sort();
  const systemGroups = new Map(importedDates.map((date) => [date, []]));
  candidates.forEach((saved) => {
    const savedDate = String(saved.fecha || '').slice(0, 10);
    const anchorDate = importedDates.includes(savedDate)
      ? savedDate
      : importedDates.reduce((best, date) => Math.abs(dayValue(date) - dayValue(savedDate)) < Math.abs(dayValue(best) - dayValue(savedDate)) ? date : best, importedDates[0]);
    systemGroups.get(anchorDate).push(saved);
  });
  const allMatchedTargets = new Set(pairs.map((pair) => pair.target).filter(Boolean));
  const displayRows = [];
  importedDates.forEach((date) => {
    const datePairs = pairs.filter((pair) => pair.source.fecha === date);
    const groupRows = datePairs.map((pair) => ({ imported: pair.source, saved: pair.target, matched: Boolean(pair.target), sourceIndex: pair.sourceIndex }));
    (systemGroups.get(date) || []).filter((saved) => !allMatchedTargets.has(saved)).forEach((saved) => {
      const empty = groupRows.find((row) => !row.saved);
      if (empty) empty.saved = saved;
      else groupRows.push({ imported: null, saved, matched: false, sourceIndex: null });
    });
    displayRows.push(...groupRows);
  });
  return { from, to, totalImported: imported.length, matched: used.size, missing, pairs, displayRows, imported, candidates, onlyInSystem: remaining };
};

const CONCEPT_LABELS = {
  comida: 'Comida', gusto: 'Gusto', inversion: 'Inversión', pago_envios: 'Pago de envíos',
  deuda_cuotas: 'Deuda en cuotas', gastos_recurrentes: 'Gastos recurrentes', desgravamen: 'Desgravamen', intereses: 'Intereses',
  transporte: 'Transporte', reinicio: 'Reinicio', cashback: 'Cashback / reembolso',
  itf: 'ITF', retiro_agente: 'Retiro agente', bolsa: 'Bolsa', pago_tarjeta: 'Pago a tarjeta',
  [LOAN_TO_CLIENT]: 'Préstamo',
};

function InstallmentSelect({ line, value, onChange }) {
  return (
    <select aria-label={`Número de cuotas, línea ${line}`} value={value ?? ''}
      onClick={(event) => event.stopPropagation()} onChange={(event) => onChange(line, Number(event.target.value))}
      className="mt-1 block rounded border border-gray-300 bg-white px-1.5 py-1 text-xs text-gray-800">
      <option value="">Número de cuotas</option>
      {INSTALLMENT_COUNTS.map((count) => <option key={count} value={count}>{count} cuotas</option>)}
    </select>
  );
}

function ExpenseComparisonRows({ comparison, reviewed, setReviewed, conceptOverrides, setConceptOverrides, conceptOptions, mode, exchangeRates, setExchangeRates, loanNames, setLoanNames, installments, onInstallmentsChange }) {
  return comparison.displayRows.map((displayRow, index) => {
    const { imported, saved, matched } = displayRow;
    const importedRefund = mode === 'credito' && imported?.concepto === 'cashback';
    const savedRefund = mode === 'credito' && isCreditRefundExpense(saved);
    const currentConcept = conceptOverrides[displayRow.sourceIndex] || imported?.concepto;
    const importedKey = `imported-${displayRow.sourceIndex ?? index}`;
    const hasManualReview = Object.prototype.hasOwnProperty.call(reviewed, importedKey);
    const checked = hasManualReview ? Boolean(reviewed[importedKey]) : matched;
    const acceptedMatch = matched && checked;
    const toggle = (key) => setReviewed((current) => ({
      ...current,
      [key]: !(Object.prototype.hasOwnProperty.call(current, key) ? current[key] : matched),
    }));
    return (
      <tr key={`manual-${index}-${saved?.id || 'none'}`} className="border-t border-gray-100 align-top">
        <td onClick={() => imported && toggle(importedKey)} className={`p-2 ${acceptedMatch ? 'bg-emerald-100' : imported ? 'cursor-pointer bg-white hover:bg-gray-50' : 'bg-white'}`}>
          {imported && <div className="flex items-start gap-2">
            <input aria-label={`Revisar gasto cargado ${index + 1}`} type="checkbox" checked={checked} onClick={(event) => event.stopPropagation()} onChange={(event) => setReviewed((current) => ({ ...current, [importedKey]: event.target.checked }))} className="mt-0.5" />
            <div className={`min-w-0 flex-1 ${acceptedMatch ? 'text-emerald-900' : checked ? 'text-gray-400 line-through' : 'text-gray-800'}`}>
              <div className="flex flex-wrap items-center gap-2 font-medium">
                <span>{imported.fecha} · {statementAmountLabel(imported, importedRefund)}</span>
                {importedRefund && <span className="text-xs font-semibold">Reembolso</span>}
                {mode === 'debito' && imported.moneda === 'USD' && (!matched || Object.prototype.hasOwnProperty.call(exchangeRates, displayRow.sourceIndex)) && <button type="button" aria-label={`Tipo de cambio línea ${displayRow.sourceIndex}`} onClick={(event) => {
                  event.stopPropagation();
                  setExchangeRates((current) => {
                    const next = { ...current };
                    if (Object.prototype.hasOwnProperty.call(next, displayRow.sourceIndex)) delete next[displayRow.sourceIndex];
                    else next[displayRow.sourceIndex] = '';
                    return next;
                  });
                }} className="rounded border border-indigo-200 px-1.5 py-0.5 text-indigo-700 hover:bg-indigo-50">{Object.prototype.hasOwnProperty.call(exchangeRates, displayRow.sourceIndex) ? 'Quitar TC' : 'Poner TC'}</button>}
              </div>
              {mode === 'debito' && imported.moneda === 'USD' && Object.prototype.hasOwnProperty.call(exchangeRates, displayRow.sourceIndex) && <div className="mt-1 flex flex-wrap items-center gap-2" onClick={(event) => event.stopPropagation()}>
                <input aria-label={`Tipo de cambio para línea ${displayRow.sourceIndex}`} type="number" min="0.0001" step="0.0001" value={exchangeRates[displayRow.sourceIndex]} onChange={(event) => setExchangeRates((current) => ({ ...current, [displayRow.sourceIndex]: event.target.value }))} placeholder="S/ por $" className="w-24 rounded border px-1.5 py-1" />
                {validExchangeRate(exchangeRates[displayRow.sourceIndex]) && <span>Equivale a {amountLabel('PEN', money(Number(imported.monto) * Number(exchangeRates[displayRow.sourceIndex])))}</span>}
              </div>}
              {mode === 'debito_abonos' && <span className="block text-xs font-semibold">{imported.concepto === 'pago_tarjeta' ? 'Pago a tarjeta' : 'Ingreso'}</span>}
              <div className={acceptedMatch ? 'text-emerald-700' : 'text-gray-500'}>{imported.notas || ''}</div>
              {!checked && mode !== 'debito_abonos' && imported.concepto !== 'cashback' && <select aria-label={`Tipo de gasto ${index + 1}`} value={currentConcept} onClick={(event) => event.stopPropagation()} onChange={(event) => setConceptOverrides((current) => ({ ...current, [displayRow.sourceIndex]: event.target.value }))} className="mt-1 rounded border border-gray-300 bg-white px-1.5 py-1 text-[11px] text-gray-800">
                {conceptOptions.map((concept) => <option key={concept.value} value={concept.value}>{concept.label}</option>)}
              </select>}
              {!checked && mode === 'credito' && currentConcept === 'deuda_cuotas' && (
                <InstallmentSelect line={displayRow.sourceIndex} value={installments[displayRow.sourceIndex]} onChange={onInstallmentsChange} />
              )}
              {!checked && mode === 'debito_gastos' && imported.concepto === LOAN_TO_CLIENT && (
                <label className="mt-2 block text-xs font-medium text-gray-700" onClick={(event) => event.stopPropagation()}>
                  A quién le prestaste
                  <input aria-label={`A quién le prestaste, línea ${displayRow.sourceIndex}`} maxLength={80}
                    value={loanNames[displayRow.sourceIndex] || ''}
                    onChange={(event) => setLoanNames((current) => ({ ...current, [displayRow.sourceIndex]: event.target.value }))}
                    className="mt-1 block w-full max-w-52 rounded border border-gray-300 px-2 py-1" />
                </label>
              )}
            </div>
          </div>}
        </td>
        <td className={`border-l border-gray-100 p-2 ${acceptedMatch ? 'bg-emerald-100' : 'bg-white'}`}>
          {saved && <div className={acceptedMatch ? 'text-emerald-900' : 'text-indigo-800'}>
            <span className="font-medium">{String(saved.fecha).slice(0, 10)} · {statementAmountLabel(saved, savedRefund)}</span>
            {savedRefund && <span className="ml-2 text-xs font-semibold">Reembolso</span>}
            {mode === 'debito_abonos' && <span className="block text-xs font-semibold">{normalizeText(saved.concepto).replace(/\s+/g, '_') === 'pago_tarjeta'
              ? `Pago a tarjeta ${String(saved.tarjetaPago || '').toUpperCase()} · Banco ${String(saved.tarjeta || '').toUpperCase()}`
              : `Ingreso · Banco ${String(saved.tarjeta || '').toUpperCase()}`}</span>}
            {mode === 'debito_gastos' && normalizeText(saved.concepto).replace(/\s+/g, '_') === 'pago_tarjeta' && <span className="block text-xs font-semibold">Pago a tarjeta {String(saved.tarjetaPago || '').toUpperCase()} · Banco {String(saved.tarjeta || '').toUpperCase()}</span>}
            {mode === 'debito_abonos' && validExchangeRate(saved.montoUsdAplicado) && <span className="block text-xs text-slate-500">Referencia: {amountLabel('USD', saved.montoUsdAplicado)}</span>}
            {mode === 'debito' && saved.moneda === 'PEN' && validExchangeRate(saved.tasaUsdPen) && (
              <span className="block text-xs">Equivale a {amountLabel('USD', money(Math.abs(Number(saved.monto)) / Number(saved.tasaUsdPen)))} · TC {Number(saved.tasaUsdPen).toFixed(4)}</span>
            )}
            <span className={acceptedMatch ? 'block text-emerald-700' : 'block text-gray-500'}>{visibleExpenseDetail(saved, '')}</span>
          </div>}
        </td>
      </tr>
    );
  });
}

const EMPTY_ROWS = [];
const cardValue = (card) => card?.type || card?.tipo || card?.label || card?.name || '';

const suggestedPaymentCard = (note, cards) => {
  const description = normalizeText(note);
  const kind = /\bamex\b/.test(description) ? 'amex' : /\bvisa\b/.test(description) ? 'visa' : null;
  if (!kind) return '';
  const matches = cards.filter((card) => normalizeText([card.type, card.tipo, card.label, card.name].filter(Boolean).join(' ')).includes(kind));
  return matches.length === 1 ? (matches[0].type || matches[0].tipo || matches[0].label || matches[0].name || '') : '';
};

export default function ModalGastoCreditoMasivo({ userId, existingRows = EMPTY_ROWS, expenseConcepts = [], mode = 'credito', initialDebitView = 'pagos', onClose, onSaved, onStatementSaved }) {
  const [cards, setCards] = useState([]);
  const [systemRows, setSystemRows] = useState(null);
  const [loadingSystemRows, setLoadingSystemRows] = useState(true);
  const [systemRowsError, setSystemRowsError] = useState(false);
  const [loadingCards, setLoadingCards] = useState(true);
  const [cardSelection, setTarjeta] = useState('');
  const [pdfCreditCard, setPdfCreditCard] = useState('');
  const [pdfStatement, setPdfStatement] = useState(null);
  const [pdfLines, setPdfLines] = useState(null);
  const [banco, setBanco] = useState('bcp');
  const [editedBulkText, setBulkText] = useState(null);
  const fileRequest = useRef(null);
  const [readingFile, setReadingFile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [fileName, setFileName] = useState('');
  const [draggingFile, setDraggingFile] = useState(false);
  const [reviewed, setReviewed] = useState({});
  const [conceptOverrides, setConceptOverrides] = useState({});
  const [installments, setInstallments] = useState({});
  const [loanNames, setLoanNames] = useState({});
  const [paymentCards, setPaymentCards] = useState({});
  const [exchangeRates, setExchangeRates] = useState({});
  const [debitView, setDebitView] = useState(initialDebitView);
  const activeMode = mode === 'debito' ? (debitView === 'gastos' ? 'debito_gastos' : debitView === 'abonos' ? 'debito_abonos' : 'debito') : mode;
  const tarjeta = cardSelection || cardValue(pdfCreditCard
    ? cards.find((card) => cardValue(card) === pdfCreditCard)
    : cards[0]);
  const selectedCard = ['debito_gastos', 'debito_abonos'].includes(activeMode) ? banco : tarjeta;
  const statementCardId = pdfStatement && activeMode === 'credito' && tarjeta === pdfCreditCard
    ? cards.find((card) => cardValue(card) === tarjeta)?.id
    : null;
  const currentUser = useMemo(() => {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch { return null; }
  }, []);
  const passwordStorageKey = `credit-statement-password:${userId || currentUser?.id || currentUser?.username || 'current'}`;
  const [pdfPassword, setPdfPassword] = useState(() => localStorage.getItem(passwordStorageKey) || '');
  const [showPdfPassword, setShowPdfPassword] = useState(false);

  const cardLabel = (c) => c?.label || c?.name || c?.tipo || c?.type || '';
  const conceptOptions = useMemo(() => {
    if (activeMode === 'debito') return [{ value: 'pago_tarjeta', label: 'Pago a tarjeta' }];
    if (activeMode === 'debito_abonos') return [{ value: 'ingreso', label: 'Ingreso' }, { value: 'pago_tarjeta', label: 'Pago a tarjeta' }];
    const options = (activeMode === 'debito_gastos' ? DEBIT_EXPENSE_CONCEPTS : CREDIT_CONCEPTS).map((value) => ({ value, label: CONCEPT_LABELS[value] || value }));
    const debit = activeMode === 'debito_gastos';
    (Array.isArray(expenseConcepts) ? expenseConcepts : []).filter((item) => debit ? item?.appliesDebit : item?.appliesCredit !== false).forEach((item) => {
      const value = debit ? normalizeDebitConcept(item?.value) : String(item?.value || '').trim();
      const labelKey = debit ? normalizeDebitConcept(item?.label) : '';
      if (!value || (debit && (['ingreso', 'cashback'].includes(value) || isCapitalMovementConcept(value) || isLoanToClientConcept(labelKey)))
        || options.some((option) => option.value === value || (debit && normalizeDebitConcept(option.label) === labelKey))) return;
      options.push({ value, label: String(item?.label || value) });
    });
    return options;
  }, [expenseConcepts, activeMode]);

  useEffect(() => {
    let alive = true;
    setLoadingCards(true);
    setTarjeta('');
    (async () => {
      try {
        const token = localStorage.getItem('token');
        const query = userId ? `?userId=${encodeURIComponent(userId)}` : '';
        const res = await fetch(`${API_URL}/cards${query}`, {
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        });
        const data = await res.json();
        if (!alive) return;
        setCards(Array.isArray(data) ? data : []);
      } catch {
        if (alive) setCards([]);
      } finally {
        if (alive) setLoadingCards(false);
      }
    })();
    return () => { alive = false; };
  }, [userId]);

  useEffect(() => {
    let alive = true;
    setSystemRows(null);
    setLoadingSystemRows(true);
    setSystemRowsError(false);
    (async () => {
      try {
        const token = localStorage.getItem('token');
        const isAdmin = currentUser?.role === 'admin';
        const query = isAdmin && userId ? `?userId=${encodeURIComponent(userId)}` : '';
        const url = isAdmin ? `${API_URL}/gastos/all${query}` : `${API_URL}/gastos`;
        const response = await fetch(url, { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
        if (!response.ok) throw new Error(await response.text());
        const data = await response.json();
        if (!Array.isArray(data)) throw new Error('La lista de movimientos no es válida.');
        if (alive) setSystemRows(data);
      } catch {
        if (alive) setSystemRowsError(true);
      } finally {
        if (alive) setLoadingSystemRows(false);
      }
    })();
    return () => { alive = false; };
  }, [userId, currentUser]);

  const bulkText = useMemo(() => editedBulkText ?? (pdfLines ? pdfLinesToBulkText(pdfLines, activeMode) : ''),
    [editedBulkText, pdfLines, activeMode]);
  const emptyPdfView = pdfLines && editedBulkText === null && !bulkText.trim();
  const preview = useMemo(() => parseBulkRows(bulkText, activeMode, conceptOptions), [bulkText, activeMode, conceptOptions]);
  const effectiveRows = useMemo(() => ['debito_abonos', 'debito_gastos'].includes(activeMode)
    ? preview.rows.map((row) => ({ ...row, body: { ...row.body, concepto: conceptOverrides[row.lineNumber] || row.body.concepto } }))
    : preview.rows, [preview.rows, activeMode, conceptOverrides]);
  const hasAbonoPayments = activeMode === 'debito_abonos' && effectiveRows.some((row) => row.body.concepto === 'pago_tarjeta');
  const comparison = useMemo(() => (
    loadingSystemRows || (activeMode === 'credito' && !selectedCard)
      ? null
      : compareBulkExpenses(effectiveRows, systemRows ?? existingRows, selectedCard, activeMode, exchangeRates)
  ), [effectiveRows, systemRows, existingRows, selectedCard, activeMode, exchangeRates, loadingSystemRows]);

  const resetReview = () => {
    setReviewed({});
    setConceptOverrides({});
    setInstallments({});
    setLoanNames({});
    setPaymentCards({});
    setExchangeRates({});
  };
  const changeInstallments = (line, count) => setInstallments((current) => ({ ...current, [line]: count || '' }));

  const loadFile = async (file) => {
    if (!file) return;
    const request = { isPdf: file.name.toLowerCase().endsWith('.pdf') };
    fileRequest.current = request;
    setReadingFile(true);
    setError('');
    setSuccessMsg('');
    try {
      if (request.isPdf) {
        const lines = await extractPdfTextLines(file, pdfPassword);
        if (request !== fileRequest.current) return;
        const detectedCard = mode === 'credito' ? creditCardFromPdf(lines) : '';
        const cycle = detectedCard === 'interbank' ? interbankCycleFromPdf(lines) : detectedCard ? bcpCycleFromPdf(lines) : null;
        if (detectedCard === 'interbank' && !cycle) throw new Error('No se pudo leer el período del estado de cuenta Interbank.');
        setPdfStatement(cycle);
        setPdfCreditCard(detectedCard);
        if (detectedCard) setTarjeta('');
        setPdfLines(lines);
        setBulkText(null);
      } else {
        const data = await file.arrayBuffer();
        if (request !== fileRequest.current) return;
        const lines = spreadsheetToBulkLines(data, file.name, activeMode);
        if (!lines) throw new Error(activeMode === 'debito_abonos' ? 'Faltan las columnas Fecha y Abonos/Haber.' : 'Faltan las columnas Fecha y Monto/Importe.');
        if (!lines.length) throw new Error(activeMode === 'debito' ? 'No se encontraron pagos a tarjeta en el archivo.' : activeMode === 'debito_abonos' ? 'No se encontraron abonos en el archivo.' : 'No se encontraron gastos en el archivo.');
        setPdfCreditCard('');
        setPdfStatement(null);
        setPdfLines(null);
        setBulkText(lines.join('\n'));
      }
      setFileName(file.name);
      resetReview();
    } catch (loadError) {
      if (request !== fileRequest.current) return;
      const passwordProblem = loadError?.name === 'PasswordException' || /password|contrase/i.test(loadError?.message || '');
      setError(passwordProblem
        ? 'No se pudo desbloquear el PDF. Revisa la contraseña guardada para esta persona e intenta subirlo otra vez.'
        : (loadError?.message || 'No se pudo leer el archivo XLSX o PDF.'));
    } finally {
      if (request === fileRequest.current) {
        fileRequest.current = null;
        setReadingFile(false);
      }
    }
  };

  const selectDebitView = (view) => {
    if (view === debitView) return;
    if (fileRequest.current?.isPdf === false) {
      fileRequest.current = null;
      setReadingFile(false);
    }
    setDebitView(view);
    setBulkText(null);
    if (!pdfLines) setFileName('');
    resetReview();
    setError('');
    setSuccessMsg('');
  };

  const loadWorkbook = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    loadFile(file);
  };

  const dropWorkbook = (event) => {
    event.preventDefault();
    setDraggingFile(false);
    loadFile(event.dataTransfer.files?.[0]);
  };

  const persistStatement = async () => {
    const updated = await api.patch(`/cards/${statementCardId}/billing-cycles/${pdfStatement.due.slice(0, 7)}`, pdfStatement);
    onStatementSaved?.(updated);
  };

  const saveStatementOnly = async () => {
    if (!statementCardId || saving || readingFile) return;
    setSaving(true);
    setError('');
    setSuccessMsg('');
    try {
      await persistStatement();
      setSuccessMsg('Fechas del ciclo guardadas.');
    } catch (saveError) {
      setError(saveError?.data?.message || 'No se pudieron guardar las fechas del ciclo.');
    } finally {
      setSaving(false);
    }
  };

  const submitBulk = async (e) => {
    e?.preventDefault?.();
    if (saving || readingFile) return;
    setError('');
    setSuccessMsg('');

    if (!['debito_gastos', 'debito_abonos'].includes(activeMode) && !cards.length) return setError('No tienes tarjetas registradas.');
    if (!selectedCard) return setError('Selecciona una tarjeta o banco.');
    if (loadingSystemRows) return setError('Espera a que termine de cargar la comparación.');
    if (systemRowsError) return setError('No se pudieron cargar los movimientos existentes. Cierra y vuelve a abrir para comparar antes de guardar.');

    const token = localStorage.getItem('token');
    if (!token) return setError('No hay sesion.');

    const parsed = preview;
    if (!parsed.rows.length) return setError('No hay lineas validas para guardar.');
    if (parsed.errors.length) {
      setError(parsed.errors.slice(0, 8).join('\n'));
      return;
    }
    const rows = effectiveRows;
    if (activeMode === 'debito_abonos' && rows.some((row) => row.body.concepto === 'pago_tarjeta') && !tarjeta) {
      return setError('Selecciona la tarjeta pagada para los pagos nuevos.');
    }
    const invalidRate = activeMode === 'debito' && rows.find((item) =>
      Object.prototype.hasOwnProperty.call(exchangeRates, item.lineNumber)
      && !validExchangeRate(exchangeRates[item.lineNumber]));
    if (invalidRate) return setError(`Linea ${invalidRate.lineNumber}: ingresa un tipo de cambio válido.`);
    const matchedLines = new Set((comparison?.pairs || [])
      .filter((pair) => pair.target && reviewed[`imported-${pair.source._lineNumber}`] !== false)
      .map((pair) => pair.source._lineNumber));
    const rowsToSave = rows.filter((item) => !matchedLines.has(item.lineNumber) && !reviewed[`imported-${item.lineNumber}`]);
    if (!rowsToSave.length && !statementCardId) return setError('No hay gastos pendientes sin marcar para guardar.');
    const missingPaymentCard = activeMode === 'debito_gastos' && rowsToSave.find((item) => item.body.concepto === 'pago_tarjeta'
      && !(paymentCards[item.lineNumber] || suggestedPaymentCard(item.body.notas, cards)));
    if (missingPaymentCard) return setError(`Línea ${missingPaymentCard.lineNumber}: selecciona la tarjeta pagada antes de guardar este cargo.`);
    const unnamedLoan = activeMode === 'debito_gastos' && rowsToSave.find((item) => item.body.concepto === LOAN_TO_CLIENT
      && !loanNames[item.lineNumber]?.trim());
    if (unnamedLoan) return setError(`Línea ${unnamedLoan.lineNumber}: indica a quién le prestaste.`);
    const missingInstallments = activeMode === 'credito' && rowsToSave.find(({ lineNumber, body }) =>
      (conceptOverrides[lineNumber] || body.concepto) === 'deuda_cuotas' && !INSTALLMENT_COUNTS.includes(installments[lineNumber]));
    if (missingInstallments) return setError(`Línea ${missingInstallments.lineNumber}: selecciona el número de cuotas.`);

    setSaving(true);
    if (statementCardId) {
      try {
        await persistStatement();
      } catch (saveError) {
        setError(saveError?.data?.message || 'No se pudieron guardar las fechas del ciclo.');
        setSaving(false);
        return;
      }
    }
    onClose?.();

    // Sigue guardando tras cerrar el modal. Cuatro workers reducen bastante el
    // tiempo de lotes grandes sin disparar demasiadas solicitudes simultáneas.
    void (async () => {
      const created = [];
      const failed = [];
      let nextIndex = 0;
      const worker = async () => {
        while (nextIndex < rowsToSave.length) {
          const item = rowsToSave[nextIndex++];
          const body = activeMode === 'debito'
            ? { ...debitPaymentBody(item.body, exchangeRates[item.lineNumber]), concepto: 'pago_tarjeta', tarjeta: banco, tarjetaPago: tarjeta }
            : activeMode === 'debito_abonos'
              ? item.body.concepto === 'pago_tarjeta'
                ? { ...debitPaymentBody(item.body), concepto: 'pago_tarjeta', metodoPago: 'debito', tarjeta: banco, tarjetaPago: tarjeta }
                : { ...item.body, concepto: 'ingreso', metodoPago: 'debito', tarjeta: banco }
            : activeMode === 'debito_gastos'
              ? item.body.concepto === 'pago_tarjeta'
                ? { ...debitPaymentBody(item.body), metodoPago: 'debito', tarjeta: banco, tarjetaPago: paymentCards[item.lineNumber] || suggestedPaymentCard(item.body.notas, cards) }
                : { ...item.body, metodoPago: 'debito', tarjeta: banco,
                  ...(item.body.concepto === LOAN_TO_CLIENT ? { prestamoPersona: loanNames[item.lineNumber].trim() } : {}) }
              : {
                ...item.body,
                concepto: item.body.concepto === 'cashback' ? 'cashback' : (conceptOverrides[item.lineNumber] || item.body.concepto),
                ...((conceptOverrides[item.lineNumber] || item.body.concepto) === 'deuda_cuotas'
                  ? { cuotasMeses: installments[item.lineNumber] } : {}),
                tarjeta,
                ...(statementCardId ? { cicloOverride: pdfStatement.due.slice(0, 7) } : {}),
              };
          try {
            const row = await createExpenseWithDuplicateCheck(body, { userId, notify: false });
            if (row) created.push(row);
          } catch (saveError) {
            if (saveError instanceof ExpenseDuplicateCancelledError) continue;
            failed.push(`Linea ${item.lineNumber}: ${saveError?.message || 'No se pudo guardar'}`);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, rowsToSave.length) }, worker));
      onSaved?.(created, { failed });
    })().catch((saveError) => {
      console.error('[ModalGastoCreditoMasivo] save error:', saveError);
      onSaved?.([], { failed: ['No se pudo completar el guardado masivo.'] });
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-neutral-900/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
    >
      <div
        className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl ring-1 ring-gray-200 p-6 relative max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <CloseX onClick={onClose} />
        <h2 className="text-lg font-semibold mb-2">{activeMode === 'debito' ? 'Agregar pagos masivos (Débito)' : activeMode === 'debito_abonos' ? 'Agregar abonos masivos (Débito)' : activeMode === 'debito_gastos' ? 'Agregar gastos masivos (Débito)' : 'Agregar gastos masivos (Crédito)'}</h2>
        <p className="text-sm text-gray-600 mb-4">
          Patron por linea: <code>concepto | moneda | monto | fecha(dd/mm/yyyy) | nota(opcional)</code>.
          {activeMode === 'debito' ? ' Se importan pagos a tarjeta de Cargos/Debe.' : activeMode === 'debito_abonos' ? ' Se importan movimientos de Abonos/Haber en soles. La comparación busca el mismo monto y tipo, primero en la misma fecha y luego con un día de margen.' : activeMode === 'debito_gastos' ? ' Se importan todos los cargos positivos de Cargos/Debe, incluidos ITF y pagos a tarjeta. Las devoluciones se omiten.' : ' Los pagos se omiten y las devoluciones se registran como cashback.'}
        </p>
        <div className="mb-4 max-w-2xl rounded-xl border border-gray-200 bg-gray-50 p-3">
          <label className="text-sm text-gray-700">
            <span className="mb-1 block font-medium">Contraseña de estados de cuenta de esta persona</span>
            <div className="flex flex-wrap gap-2">
              <input
                type={showPdfPassword ? 'text' : 'password'}
                autoComplete="off"
                value={pdfPassword}
                onChange={(event) => {
                  const value = event.target.value;
                  setPdfPassword(value);
                  if (value) localStorage.setItem(passwordStorageKey, value);
                  else localStorage.removeItem(passwordStorageKey);
                }}
                placeholder="Solo si el PDF está protegido"
                className="min-w-0 flex-1 rounded border border-gray-300 bg-white px-3 py-2"
              />
              <button type="button" onClick={() => setShowPdfPassword((value) => !value)} className="rounded border border-gray-300 bg-white px-3 py-2 text-xs text-gray-700 hover:bg-gray-100">
                {showPdfPassword ? 'Ocultar' : 'Ver / cambiar'}
              </button>
              {mode === 'debito' && <div className="flex flex-wrap gap-2" role="group" aria-label="Movimientos de débito">
                {[
                  ['pagos', 'Pagos (cargos)'],
                  ['gastos', 'Gastos (cargos)'],
                  ['abonos', 'Abonos'],
                ].map(([view, label]) => <button key={view} type="button" onClick={() => selectDebitView(view)} aria-pressed={debitView === view} className={`rounded border px-3 py-2 text-xs font-medium ${debitView === view ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-indigo-300 bg-white text-indigo-700 hover:bg-indigo-50'}`}>{label}</button>)}
              </div>}
            </div>
          </label>
          <div className="mt-1 text-xs text-gray-500">Se guarda en este navegador por persona y puedes cambiarla cuando sea necesario.</div>
        </div>
        <div
          className={`mb-4 flex min-h-24 flex-wrap items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-3 transition-colors ${draggingFile ? 'border-blue-500 bg-blue-100' : 'border-blue-300 bg-blue-50'}`}
          onDragEnter={(event) => { event.preventDefault(); setDraggingFile(true); }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDraggingFile(false); }}
          onDrop={dropWorkbook}
        >
          <label className="cursor-pointer rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700">
            Subir o arrastrar XLSX/CSV/PDF
            <input type="file" accept=".xlsx,.xls,.csv,text/csv,.pdf,application/pdf" onChange={loadWorkbook} className="hidden" />
          </label>
          {fileName && <span className="text-sm text-gray-600">Archivo: {fileName}</span>}
          {readingFile && <span role="status" className="text-sm text-gray-600">Leyendo archivo…</span>}
        </div>

        {!readingFile && !error && emptyPdfView && <div className="mb-3 text-sm text-gray-600">El PDF no contiene {activeMode === 'debito' ? 'pagos a tarjeta' : activeMode === 'debito_abonos' ? 'abonos' : 'gastos'} para esta vista.</div>}
        {error && (
          <div className="mb-3 text-sm whitespace-pre-line text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
            {error}
          </div>
        )}
        {successMsg && (
          <div className="mb-3 text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">
            {successMsg}
          </div>
        )}
        {loadingSystemRows && <div className="mb-3 text-sm text-gray-600">{activeMode === 'debito' ? 'Cargando pagos existentes para comparar...' : activeMode === 'debito_abonos' ? 'Cargando abonos existentes para comparar...' : 'Cargando gastos existentes para comparar...'}</div>}
        {systemRowsError && <div className="mb-3 text-sm text-red-700">No se pudieron cargar los movimientos existentes. Vuelve a abrir este formulario antes de guardar.</div>}

        {activeMode === 'debito_gastos' || (activeMode === 'debito_abonos' && !hasAbonoPayments) ? null : loadingCards ? (
          <div className="text-sm text-gray-600 mb-3">Cargando tarjetas...</div>
        ) : !cards.length ? (
          <div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2 mb-3">
            No tienes tarjetas registradas. Agrega una desde el panel de tarjetas.
          </div>
        ) : null}

        <form className="grid gap-4" onSubmit={submitBulk}>
          {mode === 'debito' && <label className="text-sm max-w-sm">
            <span className="block text-gray-600 mb-1">{activeMode === 'debito_gastos' ? 'Tarjeta gasto' : activeMode === 'debito_abonos' ? 'Banco del abono' : 'Banco de débito para registrar pagos nuevos'}</span>
            <select className="w-full border rounded px-3 py-2" value={banco} onChange={(event) => setBanco(event.target.value)}>
              {DEBIT_BANKS.map((bank) => <option key={bank.value} value={bank.value}>{bank.label}</option>)}
            </select>
            {activeMode === 'debito' && <span className="block mt-1 text-xs text-gray-500">La comparación busca pagos existentes en todos los bancos de débito.</span>}
            {activeMode === 'debito_gastos' && <span className="block mt-1 text-xs text-gray-500">Este banco se usa para guardar gastos nuevos. La comparación incluye cargos de todos los bancos de débito.</span>}
          </label>}
          {(activeMode !== 'debito_gastos' && (activeMode !== 'debito_abonos' || hasAbonoPayments)) && <label className="text-sm max-w-sm">
            <span className="block text-gray-600 mb-1">{activeMode === 'debito_abonos' ? 'Tarjeta pagada en abonos nuevos' : mode === 'debito' ? 'Tarjeta pagada en todas las líneas' : 'Tarjeta para todas las líneas'}</span>
            <select
              className="w-full border rounded px-3 py-2"
              value={tarjeta}
              onChange={(e) => setTarjeta(e.target.value)}
              disabled={!cards.length}
            >
              {!tarjeta && cards.length > 0 && <option value="" disabled>Selecciona una tarjeta</option>}
              {cards.map((c) => (
                <option key={cardValue(c)} value={cardValue(c)}>{cardLabel(c)}</option>
              ))}
            </select>
          </label>}

          <div className="grid gap-2">
            <label className="text-sm text-gray-600">{activeMode === 'debito' ? 'Líneas de pagos' : activeMode === 'debito_abonos' ? 'Líneas de abonos' : 'Líneas de gastos'}</label>
            <textarea
              aria-label={activeMode === 'debito' ? 'Líneas de pagos' : activeMode === 'debito_abonos' ? 'Líneas de abonos' : 'Líneas de gastos'}
              className="w-full min-h-[220px] border rounded px-3 py-2 font-mono text-sm"
              value={bulkText}
              onChange={(e) => { setBulkText(e.target.value); resetReview(); }}
              placeholder=""
            />
            <div className="text-xs text-gray-500">
              Conceptos permitidos: {conceptOptions.map(({ value }) => value).join(', ')}.
            </div>
          </div>

          {!!bulkText.trim() && (
            <div className="rounded-xl border border-gray-200 p-3">
              <div className="text-sm font-medium mb-2">Vista previa</div>
              <div className="text-xs text-gray-600 mb-2">
                Lineas validas: {preview.rows.length} | Errores: {preview.errors.length}
              </div>
              <div className="overflow-auto max-h-44">
                <table className="min-w-[680px] w-full text-xs">
                  <thead className="text-gray-500">
                    <tr>
                      <th className="text-left py-1">Linea</th>
                      <th className="text-left py-1">Concepto</th>
                      <th className="text-left py-1">Moneda</th>
                      <th className="text-left py-1">Monto</th>
                      <th className="text-left py-1">Fecha</th>
                      <th className="text-left py-1">Nota</th>
                    </tr>
                  </thead>
                  <tbody>
                    {effectiveRows.map((r) => (
                      <tr key={`preview-${r.lineNumber}`} className="border-t">
                        <td className="py-1">{r.lineNumber}</td>
                        <td className="py-1">
                          {activeMode === 'debito_abonos' ? (
                            <select aria-label={`Tipo de abono línea ${r.lineNumber}`} value={r.body.concepto}
                              onChange={(event) => setConceptOverrides((current) => ({ ...current, [r.lineNumber]: event.target.value }))}
                              className="max-w-32 rounded border px-1 py-0.5">
                              {conceptOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                            </select>
                          ) : activeMode === 'debito_gastos'
                            ? conceptOptions.find(({ value }) => value === r.body.concepto)?.label || r.body.concepto
                            : isCreditRefundExpense(r.body) ? 'Reembolso' : r.body.concepto}
                          {!comparison && activeMode === 'credito' && r.body.concepto === 'deuda_cuotas' && (
                            <InstallmentSelect line={r.lineNumber} value={installments[r.lineNumber]} onChange={changeInstallments} />
                          )}
                          {activeMode === 'debito_gastos' && r.body.concepto === 'pago_tarjeta' && (
                            <select aria-label={`Tarjeta pagada línea ${r.lineNumber}`} value={paymentCards[r.lineNumber] || suggestedPaymentCard(r.body.notas, cards)}
                              onChange={(event) => setPaymentCards((current) => ({ ...current, [r.lineNumber]: event.target.value }))}
                              className="mt-1 block max-w-36 rounded border px-1 py-0.5">
                              <option value="">Elegir tarjeta pagada</option>
                              {cards.map((card) => <option key={cardValue(card)} value={cardValue(card)}>{cardLabel(card)}</option>)}
                            </select>
                          )}
                        </td>
                        <td className="py-1">{r.body.moneda}</td>
                        <td className="py-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span>{statementAmountLabel(r.body, isCreditRefundExpense(r.body))}</span>
                          </div>
                        </td>
                        <td className="py-1">{r.body.fecha}</td>
                        <td className="py-1">{r.body.notas || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {pdfStatement && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 p-3 text-sm">
              <div>
                <div className="font-semibold">Ciclo de facturación del PDF · {pdfStatement.from} al {pdfStatement.to}</div>
                <div>Vence el {pdfStatement.due}</div>
              </div>
              {statementCardId && <button type="button" onClick={saveStatementOnly} disabled={saving || readingFile} className="rounded border border-indigo-300 px-3 py-2 text-indigo-800 disabled:opacity-60">
                Guardar solo fechas
              </button>}
            </div>
          )}
          {comparison && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm">
              <div className="font-semibold text-indigo-950">{activeMode === 'debito_abonos' ? 'Abonos frente a ingresos y pagos recibidos del período' : activeMode === 'debito_gastos' ? 'Comparación con cargos de todos los bancos de débito' : `Comparación con ${cardLabel(cards.find((card) => cardValue(card) === tarjeta)) || tarjeta}`}</div>
              <div className="mt-1 text-indigo-800">Fechas de los movimientos: {comparison.from} al {comparison.to} · Coinciden por fecha y monto: {comparison.matched}/{comparison.totalImported} · Faltan en el sistema: {comparison.missing.length}</div>
              <div className="mt-3 max-h-[60vh] overflow-auto rounded-lg border border-indigo-200 bg-white">
                <table className="min-w-[760px] w-full text-xs">
                  <thead className="bg-indigo-100 text-indigo-950"><tr><th className="w-1/2 p-2 text-left">Movimientos cargados ({comparison.imported.length})</th><th className="w-1/2 border-l border-indigo-200 p-2 text-left">{activeMode === 'debito_abonos' ? 'Coincidencias en el sistema' : 'Movimientos en el sistema'} ({comparison.candidates.length})</th></tr></thead>
                  <tbody><ExpenseComparisonRows comparison={comparison} reviewed={reviewed} setReviewed={setReviewed} conceptOverrides={conceptOverrides} setConceptOverrides={setConceptOverrides} conceptOptions={conceptOptions} mode={activeMode} exchangeRates={exchangeRates} setExchangeRates={setExchangeRates} loanNames={loanNames} setLoanNames={setLoanNames} installments={installments} onInstallmentsChange={changeInstallments} /></tbody>
                </table>
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="px-4 py-2 rounded bg-gray-200 text-gray-800 hover:bg-gray-300" onClick={onClose}>
              Cancelar
            </button>
            <button
              type="submit"
              aria-busy={saving} disabled={saving || readingFile || (activeMode !== 'debito_gastos' && (activeMode !== 'debito_abonos' || hasAbonoPayments) && !cards.length) || loadingSystemRows || systemRowsError}
              className="px-5 py-2 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {saving ? 'Guardando...' : 'Guardar masivo'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
