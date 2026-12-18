import { TC_FIJO } from './tipoCambio';

const num = (value) => Number(value) || 0;
const round2 = (value) => Math.round((value + 1e-9) * 100) / 100;

/** USD devueltos en reclamos parciales vigentes (equipo dañado o taxes). */
export const reembolsoUsd = (producto) => num(producto?.reembolsoParcial?.usd);

/**
 * Compra neta: primero se resta el reembolso en USD y recién después se aplica el TC del producto
 * (valorSoles / valorProducto; al vender pasa a ser el TC de la venta).
 * `valor` queda bruto porque la ganancia de la venta ya resta el reembolso.
 */
export const costoNetoProducto = (producto) => {
  const valor = producto?.valor || {};
  const usd = reembolsoUsd(producto);
  const base = num(valor.valorProducto);
  const tc = base > 0 && num(valor.valorSoles) > 0 ? num(valor.valorSoles) / base : num(TC_FIJO);
  const soles = round2(usd * tc);
  return {
    usd: Math.max(0, round2(base - usd)),
    soles: Math.max(0, round2(num(valor.valorSoles) - soles)),
    total: Math.max(0, round2(num(valor.costoTotal) - soles)),
    reembolsoSoles: soles,
  };
};
