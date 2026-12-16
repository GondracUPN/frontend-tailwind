const num = (value) => Number(value) || 0;
// Mismo inicio y tipo de cambio que la Bolsa de Análisis de gastos.
const BOLSA_DESDE = '2026-01';
const TIPO_CAMBIO = 3.7;

/** Pendiente de cobro de D.Extra por moneda (ventas por cobrar, adelantos, préstamos a clientes y deudas). */
export const totalDExtra = (debts = []) => debts.reduce((total, debt) => {
  total[debt.moneda === 'USD' ? 'usd' : 'pen'] += num(debt.pending);
  return total;
}, { pen: 0, usd: 0 });

/** Cuotas que faltan pagar de los préstamos propios, con sus intereses, por moneda. */
export const totalPrestamos = (loans) => (loans || []).reduce((total, loan) => {
  total[loan.currency === 'USD' ? 'usd' : 'pen'] += (loan.upcoming || []).reduce((sum, cuota) => sum + num(cuota.amount), 0);
  return total;
}, { pen: 0, usd: 0 });

/** Lo invertido en Bolsa: el registro manual del mes manda sobre los gastos, igual que en Análisis de gastos. */
export const totalBolsa = (rows = [], records = []) => {
  const porMes = new Map();
  for (const row of rows) {
    const mes = String(row.fecha || '').slice(0, 7);
    if (mes < BOLSA_DESDE || row.metodoPago !== 'debito' || String(row.concepto || '').toLowerCase() !== 'bolsa') continue;
    const pen = row.moneda === 'USD' ? num(row.monto) * TIPO_CAMBIO : num(row.monto);
    porMes.set(mes, (porMes.get(mes) || 0) + pen);
  }
  for (const record of records) if (record.month >= BOLSA_DESDE) porMes.set(record.month, num(record.amount));
  return [...porMes.values()].reduce((sum, value) => sum + value, 0);
};

/**
 * Presupuesto para comprar. El porcentaje de ganancia solo se aplica al invertido; los préstamos propios se
 * restan al final para ver primero el total y después lo que de verdad queda.
 */
export function calcularCompraBudget({
  budget, tc, tercerosUsd = 0, extrasPen = 0, efectivoPen = 0, efectivoUsd = 0, dExtra = { pen: 0, usd: 0 }, prestamos = { pen: 0, usd: 0 }, pct = 0,
}) {
  const rate = num(tc) > 0 ? num(tc) : 3.5;
  const monto = (usd) => ({ usd, pen: usd * rate });
  const enUsd = ({ pen, usd }) => num(usd) + num(pen) / rate;

  const equipos = num(budget.equiposPen) / rate;
  const accesorios = num(budget.accesoriosPen) / rate;
  // Un equipo con adelanto ya está vendido: su saldo está en D.Extra y lo recibido en el efectivo.
  const conAdelanto = num(budget.conAdelantoPen) / rate;
  const invertido = Math.max(0, equipos + accesorios - conAdelanto - num(tercerosUsd));
  const gastado = enUsd({ pen: budget.totalCardPen, usd: budget.totalCardUsd });
  const efectivo = enUsd({ pen: efectivoPen, usd: efectivoUsd });
  const porCobrar = enUsd(dExtra);
  const bolsa = num(budget.bolsaPen) / rate;
  const deuda = enUsd(prestamos);
  const resultado = invertido + efectivo + porCobrar + num(extrasPen) / rate + bolsa - gastado;
  const conPorcentaje = (valor) => {
    const total = resultado + invertido * num(valor) / 100;
    return { total: monto(total), final: monto(total - deuda) };
  };
  return {
    gastado: monto(gastado), invertido: monto(invertido), equipos: monto(equipos), accesorios: monto(accesorios), conAdelanto: monto(conAdelanto),
    efectivo: monto(efectivo), dExtra: monto(porCobrar), bolsa: monto(bolsa), prestamos: monto(deuda), resultado: monto(resultado),
    con20: conPorcentaje(20), conPct: conPorcentaje(pct),
  };
}
