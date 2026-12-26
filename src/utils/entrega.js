// Igual que COSTO_METROPOLITANO en backend/src/common/entrega.ts; el servidor lo fija al guardar.
export const COSTO_METROPOLITANO = 7;
export const MEDIOS_ENTREGA = { metropolitano: 'Metropolitano', taxi: 'Taxi' };

export const costoEntrega = ({ medio, costo } = {}) => (medio === 'metropolitano' ? COSTO_METROPOLITANO : medio === 'taxi' ? Number(costo || 0) : 0);
/** Taxi sin importe no se puede guardar; sin medio significa que no se registra gasto. */
export const entregaValida = ({ medio, costo } = {}) => medio !== 'taxi' || (Number.isFinite(Number(costo)) && Number(costo) > 0);
export const cuerpoEntrega = ({ medio, costo } = {}) => ({ medio: medio || null, ...(medio === 'taxi' ? { costo: Number(costo) } : {}) });
/** Valor inicial del control a partir de una venta o un producto guardado. */
export const entregaGuardada = (row) => ({ medio: row?.entregaMedio || '', costo: row?.entregaMedio === 'taxi' ? String(Number(row.entregaCosto)) : '' });
