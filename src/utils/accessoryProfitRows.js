export function saleProductCode(product, productId, isAccessory = String(product?.tipo || '').trim().toLowerCase() === 'accesorios') {
  const id = product?.id || productId;
  const code = isAccessory ? product?.codigoInventario || id : id;
  return code ? `${isAccessory ? 'ACC' : 'MS'}-${code}` : '';
}

export function includedAccessorySales(sale) {
  return (sale.desgloseAccesorios || []).filter((item) => item.nombre && Number(item.productoId) !== Number(sale.productoId))
    .map((item) => ({
      id: `${sale.id}-${item.productoId}`,
      equipo: sale.producto,
      nombre: item.nombre,
      codigoProducto: saleProductCode(item, item.productoId, true),
      cantidad: item.cantidad,
      fechaVenta: sale.fechaVenta,
      precioVenta: item.ingreso,
      costoVendido: item.costo,
      costoPendiente: item.ganancia == null,
      __share: sale.__share,
    }));
}

// Agrega únicamente las salidas del rango; nunca el costo completo del inventario.
export function accessoryProfitRows(sales, nameForProduct) {
  const groups = new Map();
  for (const sale of sales) {
    const name = sale.nombre || nameForProduct(sale.producto) || 'Accesorio';
    if (!groups.has(name)) groups.set(name, { id: `accessory-${name}`, name, units: 0, cost: 0, revenue: 0, sales: [], pendingCount: 0 });
    const group = groups.get(name);
    const share = Number(sale.__share ?? 1);
    group.units += Math.max(0, Number(sale.cantidad || 1) - Number(sale.cantidadDevuelta || 0));
    if (sale.costoPendiente) group.pendingCount += 1;
    else group.cost += Number(sale.costoVendido ?? (Number(sale.precioVenta || 0) - Number(sale.ganancia || 0))) * share;
    group.revenue += (Number(sale.precioVenta || 0) - Number(sale.precioDevuelto || 0)) * share + Number(sale.__ajuste || 0);
    group.sales.push(sale);
  }
  return [...groups.values()].map((group) => ({ ...group, profit: group.pendingCount ? null : group.revenue - group.cost,
    percentage: group.pendingCount ? null : group.cost > 0 ? (group.revenue - group.cost) / group.cost * 100 : 0 }));
}
