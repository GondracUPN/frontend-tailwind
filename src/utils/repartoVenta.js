// Reparto editado de una venta compartida: soles que pasan de la mitad de Renato a la de Gonzalo.
// Solo mueve ingreso y ganancia entre los dos; el costo de cada uno y el total de la venta no cambian.
export function ajusteReparto(venta, seller) {
  const ajuste = Number(venta?.ajusteRepartoGonzalo || 0) || 0;
  const slug = String(seller || '').trim().toLowerCase();
  if (slug === 'gonzalo') return ajuste;
  return slug === 'renato' && ajuste ? -ajuste : 0;
}
