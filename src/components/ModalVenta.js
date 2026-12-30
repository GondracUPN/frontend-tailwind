import SaldoClienteVenta from './finanzas/SaldoClienteVenta';
import { accessorySalePrice } from '../utils/accessoryPrice';
import useAccessoryQuote from '../hooks/useAccessoryQuote';
import React, { useEffect, useState, useRef } from 'react';
import api from '../api';
import { localDateInputValue } from '../utils/dates';
import { notifySalesChanged } from '../utils/salesSync';
import { enqueueOperation } from '../services/backgroundOps';
import { accessoryLotDate, consumedAccessoryLots, accessoryLotAvailable } from '../utils/accessorySales';
import AccesoriosStockVenta, { seleccionAccesoriosStock } from './AccesoriosStockVenta';
import HistorialVentasAccesorio, { importeVentaAccesorio } from './HistorialVentasAccesorio';
import { nuevaClave } from '../services/finanzas';
import AnularVentaButton from './AnularVentaButton';
import CobroVentaForm from './CobroVentaForm';
import { ajusteReparto } from '../utils/repartoVenta';

const normalizeSeller = (value) =>
  value == null ? '' : String(value).trim().toLowerCase();

const saleExpenseOwner = (seller) => {
  const value = normalizeSeller(seller);
  return value === 'renato' || value === 'gonzalo' || value.startsWith('gonzalo (');
};

const formatSeller = (value) => {
  const slug = normalizeSeller(value);
  if (slug === 'gonzalo') return 'Gonzalo';
  if (slug === 'renato') return 'Renato';
  if (slug === 'ambos') return 'Ambos';
  const pedidoMatch = String(value || '').trim().match(/^gonzalo\s*\(([^)]+)\)$/i);
  if (pedidoMatch?.[1]) return `Gonzalo (${pedidoMatch[1].trim()})`;
  return '';
};

const PEDIDO_CLIENTS = ['Jorge', 'Rodrigo', 'Miguel', 'Carlos', 'Kenny', 'Sebastian', 'Williams'];
const titleCaseName = (value) =>
  String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ''))
    .join(' ');
const pedidoSeller = (client) => {
  const name = titleCaseName(client);
  return name ? `Gonzalo (${name})` : '';
};
const pedidoClientFromSeller = (seller) => {
  const match = String(seller || '').trim().match(/^gonzalo\s*\(([^)]+)\)$/i);
  return match?.[1] ? match[1].trim() : '';
};

const resolvedSaleSeller = (saleSeller, productSeller, presetSeller) => {
  const sale = String(saleSeller || '').trim();
  const product = String(productSeller || presetSeller || '').trim();
  const productIsPedido = /^gonzalo\s*\([^)]+\)$/i.test(product);
  const genericSale = !sale || /^(gonzalo|renato|ambos)$/i.test(sale);
  return productIsPedido && genericSale ? product : (sale || product);
};

export default function ModalVenta({
  producto,
  venta,
  onClose,
  onSaved,
  onSubmitted,
  onSettled,
  onFailed,
  allowVendedorOnCreate = false,
  presetVendedor = '',
  precioPublicado,
  precioMinimo,
  embedded = false,
  // Solo Productos lo indica: habilita la anulación completa desde el detalle.
  onAnulada,
}) {
  const [priceEdited, setPriceEdited] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const operation = useRef(null);
  const [creditoCliente, setCreditoCliente] = useState({ valido: true });
  const [incomeBank, setIncomeBank] = useState('bcp');
  const [cobros, setCobros] = useState([]);
  const [cobroAbierto, setCobroAbierto] = useState(null);
  const [cobroError, setCobroError] = useState('');
  const [detalleCobros, setDetalleCobros] = useState(null);
  const [partesEditadas, setPartesEditadas] = useState(null);
  const [estadoPago, setEstadoPago] = useState('pagado');
  // Forma de pago del ingreso: mismos tipos que el backend (direct, card, cash; debt = x500).
  const [formaPago, setFormaPago] = useState('direct');
  const [montoPagado, setMontoPagado] = useState('');
  const [accesoriosExcluidos, setAccesoriosExcluidos] = useState([]);
  // Soles que pasan de la mitad de Renato a la de Gonzalo en una venta de ambos.
  const [ajusteGonzalo, setAjusteGonzalo] = useState(0);
  const [gananciaEditada, setGananciaEditada] = useState(null);
  const [form, setForm] = useState({
    tipoCambio: '',
    tipoCambioGonzalo: '',
    tipoCambioRenato: '',
    fechaVenta: '',
    precioVenta: '',
    vendedor: '',
    pedidoCliente: '',
    cantidad: '1',
    modalidad: 'unidad',
    loteInicialId: '',
  });

  const effectiveSeller = form.vendedor || resolvedSaleSeller(venta?.vendedor, producto?.vendedor, presetVendedor);
  const sellerSlug = normalizeSeller(effectiveSeller);
  const sellerLabel = formatSeller(effectiveSeller) || 'Sin asignar';
  const isReadOnly = Boolean(venta) && !editMode;
  const isSplitVenta = Boolean(
    venta &&
      (sellerSlug === 'ambos' ||
        venta?.tipoCambioGonzalo != null ||
        venta?.tipoCambioRenato != null),
  );
  const isSplitCreate = !venta && sellerSlug === 'ambos';
  const splitModeActive = venta ? isSplitVenta : isSplitCreate;
  const isAccessory = String(producto?.tipo || '').toLowerCase() === 'accesorios';
  const accessoryCreate = !venta && isAccessory;
  const isFusedAccessory = isAccessory && Boolean(producto?.fusionAccesorioId);
  const stockIncluido = !venta && !isAccessory ? producto?.accesoriosStock : undefined;
  const accessoryLots = (Array.isArray(producto?.__lots) && producto.__lots.length ? producto.__lots : [producto])
    .filter((lot) => lot?.id && accessoryLotAvailable(lot))
    .sort((a, b) => accessoryLotDate(a) - accessoryLotDate(b) || Number(a.id) - Number(b.id));
  const selectedLot = accessoryLots.find((lot) => String(lot.id) === form.loteInicialId) || accessoryLots[0];
  const firstLotId = isFusedAccessory ? undefined : selectedLot?.id;
  const consumedLots = consumedAccessoryLots(accessoryLots, firstLotId, form.cantidad);
  const quotation = useAccessoryQuote({ enabled: accessoryCreate, productoId: producto?.id,
    comprador: producto?.vendedor || undefined, cantidad: Number(form.cantidad), loteInicialId: firstLotId,
    precioUnitario: form.precioVenta === '' ? '' : Number(form.precioVenta) / Math.max(1, Number(form.cantidad)) });
  const minimum = producto?.referencia?.precioMinimoSoles ?? precioMinimo ?? quotation.quote?.precioMinimo;
  const referencePricing = producto?.referencia || quotation.quote;
  const automaticUnitPrice = accessorySalePrice({ ...referencePricing, precioPublicado: producto?.referencia?.precioPublicadoSoles ?? precioPublicado ?? referencePricing?.precioPublicado }, form.cantidad);
  useEffect(() => {
    if (accessoryCreate && !priceEdited && automaticUnitPrice != null) setForm((current) => {
      const value = String(Number((Number(automaticUnitPrice) * Math.max(1, Number(current.cantidad))).toFixed(2)));
      return current.precioVenta === value ? current : { ...current, precioVenta: value };
    });
  }, [accessoryCreate, priceEdited, automaticUnitPrice, form.cantidad]);
  // Old lots without a currency were purchased in USD.
  const requiresExchangeRate = !isAccessory ? String(producto.valor?.monedaCompra || 'USD').toUpperCase() !== 'PEN' : (venta
    ? (venta.distribucionStock?.length
      ? venta.distribucionStock.some((part) => {
        const lot = (producto.__lots || [producto]).find((item) => Number(item.id) === Number(part.productoId));
        return String(lot?.valor?.monedaCompra || 'USD').toUpperCase() !== 'PEN';
      })
      : String(producto.valor?.monedaCompra || 'USD').toUpperCase() !== 'PEN')
    : consumedLots.some(({ lot }) => String(lot.valor?.monedaCompra || 'USD').toUpperCase() !== 'PEN'));
  const esClientePedido = Boolean(pedidoClientFromSeller(effectiveSeller));
  const usaCambioSaldo = !venta && formaPago === 'saldo_cliente';
  const pedidoSinPago = !venta && esClientePedido && estadoPago === 'pendiente' && !usaCambioSaldo;
  const solicitarTipoCambio = requiresExchangeRate && !usaCambioSaldo && !pedidoSinPago;
  useEffect(() => {
    if (pedidoSinPago) setForm(actual => ({ ...actual, fechaVenta: localDateInputValue() }));
  }, [pedidoSinPago]);
  useEffect(() => {
    setFormaPago(actual => actual === 'saldo_cliente' ? 'direct' : actual);
    setCreditoCliente({ valido: true });
    if (!venta) setEstadoPago(!isAccessory && pedidoClientFromSeller(effectiveSeller) ? 'pendiente' : 'pagado');
  }, [effectiveSeller, isAccessory, venta]);

  useEffect(() => {
    setPriceEdited(false);
    setAccesoriosExcluidos([]);
    setFormaPago('direct');
    setMontoPagado('');
    const initialSeller = resolvedSaleSeller(venta?.vendedor, producto?.vendedor, presetVendedor);
    setEstadoPago(!isAccessory && pedidoClientFromSeller(initialSeller) ? 'pendiente' : 'pagado');
    if (venta) {
      setForm({
        tipoCambio: venta.tipoCambio != null ? String(venta.tipoCambio) : '',
        tipoCambioGonzalo:
          venta.tipoCambioGonzalo != null ? String(venta.tipoCambioGonzalo) : '',
        tipoCambioRenato:
          venta.tipoCambioRenato != null ? String(venta.tipoCambioRenato) : '',
        fechaVenta: venta.fechaVenta ?? '',
        precioVenta: venta.precioVenta != null ? String(venta.precioVenta) : '',
        vendedor: initialSeller,
        pedidoCliente: pedidoClientFromSeller(initialSeller),
        cantidad: String(venta.cantidad || 1),
        modalidad: venta.modalidad || 'unidad',
        loteInicialId: '',
      });
      return;
    }

    const initialPrice = accessorySalePrice({ ...producto?.referencia, precioPublicado: producto?.referencia?.precioPublicadoSoles ?? precioPublicado }, 1);
    setForm({
      tipoCambio: '',
      tipoCambioGonzalo: '',
      tipoCambioRenato: '',
      fechaVenta: pedidoClientFromSeller(initialSeller) ? localDateInputValue() : '',
      precioVenta: initialPrice == null ? '' : String(initialPrice),
      vendedor: initialSeller,
      pedidoCliente: pedidoClientFromSeller(initialSeller),
      cantidad: '1',
      modalidad: 'unidad',
      loteInicialId: '',
    });
  }, [venta, producto?.id, producto?.vendedor, presetVendedor, allowVendedorOnCreate, precioPublicado, producto?.referencia, isAccessory]);

  useEffect(() => {
    setAjusteGonzalo(ajusteReparto(venta, 'gonzalo'));
    setGananciaEditada(null);
  }, [venta, editMode]);

  useEffect(() => {
    setEditMode(false);
  }, [producto?.id, venta?.id, venta]);

  useEffect(() => {
    if (!venta?.id) return undefined;
    let active = true;
    setCobros([]);
    setCobroAbierto(null);
    setCobroError('');
    setDetalleCobros(null);
    setPartesEditadas(null);
    Promise.resolve(api.get(`/ventas/${venta.id}/cobros`)).then((data) => {
      if (active && data?.incomeBank) setIncomeBank(data.incomeBank);
      if (active) setCobros(data?.incomes || []);
      if (active) setDetalleCobros(data || null);
    }).catch(() => { if (active) setCobroError('No se pudieron cargar los pagos. Cierra y vuelve a abrir la venta.'); });
    return () => { active = false; };
  }, [venta?.id]);

  const handleCobroSaved = async (updated) => {
    // El pago ya fue confirmado: actualizar el saldo visible aun si falla la recarga.
    setCobros(rows => rows.map(row => row.id === updated.id ? { ...row, ...updated } : row));
    setCobroAbierto(null);
    setCobroError('');
    notifySalesChanged({ action: 'sale-payment', productoId: producto.id, ventaId: venta.id });
    try {
      const data = await api.get(`/ventas/${venta.id}/cobros`);
      setCobros(data?.incomes || []);
      setDetalleCobros(data || null);
      setPartesEditadas(null);
      if (data?.venta) notifySalesChanged({ action: 'sale-payment', productoId: producto.id, venta: data.venta });
    } catch {
      setCobroError('Pago registrado. No se pudo actualizar el resumen; vuelve a abrir la venta.');
    }
  };


  if (!producto) return null;

  const precioCambiado = venta && Math.round(Number(form.precioVenta) * 100) !== Math.round(Number(venta.precioVenta) * 100);
  const partesOriginales = detalleCobros?.parts || [];
  const saldoNuevo = Math.round(Number(form.precioVenta || 0) * 100) - Math.round(Number(detalleCobros?.advanceAmount || 0) * 100);
  const totalOriginal = partesOriginales.reduce((sum, part) => sum + Math.round(Number(part.amount) * 100), 0);
  const parteAjustable = partesOriginales.length === 1 ? partesOriginales[0].type
    : (venta?.clienteId || esClientePedido) && partesOriginales.some(part => part.type === 'cash') ? 'cash' : null;
  const partesPrecio = partesEditadas || Object.fromEntries(partesOriginales.map(part => [part.type,
    String((Math.round(Number(part.amount) * 100) + (part.type === parteAjustable ? saldoNuevo - totalOriginal : 0)) / 100),
  ]));
  const nombreCobro = (type) => ({ direct: 'Pago directo', card: 'Tarjeta', debt: 'x500', cash: venta?.clienteId || esClientePedido ? 'Deuda del cliente' : 'Efectivo' }[type] || type);

  const onChange = (field, value) => {
    if (field === 'precioVenta') setPriceEdited(true);
    if (field === 'precioVenta') setPartesEditadas(null);
    setGananciaEditada(null);
    setForm((prev) => ({ ...prev, [field]: value, ...(accessoryCreate && field === 'cantidad' && prev.precioVenta !== '' ? { precioVenta: String(Number((Number(prev.precioVenta) / Math.max(1, Number(prev.cantidad)) * Number(value || 1)).toFixed(2))) } : {}) }));
  };
  const onSellerChange = (value) => {
    setForm((prev) => ({
      ...prev,
      vendedor: value,
      pedidoCliente: pedidoClientFromSeller(value),
    }));
  };
  const onPedidoClientChange = (value) => {
    setForm((prev) => ({
      ...prev,
      pedidoCliente: value,
      vendedor: value.trim() ? pedidoSeller(value) : (isAccessory ? producto?.vendedor || '' : ''),
    }));
  };

  const validate = () => {
    if (!Number.isFinite(Number(form.precioVenta)) || Number(form.precioVenta) <= 0 || Number(form.precioVenta) > 99999999.99 || Math.abs(Number(form.precioVenta) * 100 - Math.round(Number(form.precioVenta) * 100)) > 0.000001) {
      alert('Indica un precio mayor que cero y con un máximo de dos decimales.');
      return false;
    }
    const exchangeRates = splitModeActive ? [form.tipoCambioGonzalo, form.tipoCambioRenato] : [form.tipoCambio];
    if (solicitarTipoCambio && exchangeRates.some((value) => Number(value) > 1000 || Math.abs(Number(value) * 10000 - Math.round(Number(value) * 10000)) > 0.000001)) {
      alert('El tipo de cambio admite hasta cuatro decimales y un máximo de 1000.');
      return false;
    }
    if (isAccessory && !['gonzalo', 'renato', 'ambos'].includes(sellerSlug) && !pedidoClientFromSeller(effectiveSeller)) {
      alert('Selecciona quién compró el accesorio para asignar su ganancia.');
      return false;
    }
    if (accessoryCreate) {
      const quantity = Number(form.cantidad);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > Number(producto.stockActual || 0)) {
        alert(`Ingresa una cantidad entre 1 y ${producto.stockActual || 0}.`);
        return false;
      }
    }
    if (venta && splitModeActive) {
      if (gananciaEditada && (gananciaEditada.texto.trim() === '' || !Number.isFinite(Number(gananciaEditada.texto)))) {
        alert('Indica cuánto gana cada uno.');
        return false;
      }
      if (Math.abs(ajusteGonzalo) > Number(form.precioVenta) / 2) {
        alert('El reparto no puede mover más que la mitad del precio de venta.');
        return false;
      }
    }
    if (splitModeActive) {
      if (
        !form.fechaVenta ||
        !form.precioVenta ||
        (solicitarTipoCambio && (!Number.isFinite(Number(form.tipoCambioGonzalo)) || Number(form.tipoCambioGonzalo) <= 0 ||
          !Number.isFinite(Number(form.tipoCambioRenato)) || Number(form.tipoCambioRenato) <= 0))
      ) {
        alert('Completa Fecha de venta, Precio de venta y tipo de cambio para ambos.');
        return false;
      }
      return true;
    }
    if ((solicitarTipoCambio && (!Number.isFinite(Number(form.tipoCambio)) || Number(form.tipoCambio) <= 0)) || !form.fechaVenta || !form.precioVenta) {
      alert('Completa Tipo de cambio, Fecha de venta y Precio de venta.');
      return false;
    }
    return true;
  };

  const syncProductSeller = async (seller) => {
    const value = String(seller || '').trim();
    if (isAccessory || !value || value === String(producto?.vendedor || '').trim()) return;
    try {
      const updatedProduct = await api.patch(`/productos/${producto.id}`, { vendedor: value });
      window.dispatchEvent(new CustomEvent('productos-updated', { detail: { producto: updatedProduct } }));
    } catch (sellerError) {
      console.error('[ModalVenta] La venta se guardó, pero no se pudo sincronizar el vendedor del producto:', sellerError);
    }
  };

  const handleSaveCreate = async () => {
    if (saving || !validate()) return;
    if (usaCambioSaldo && (!creditoCliente.saldoCliente || !creditoCliente.valido)) {
      alert('Completa el importe de saldo y confirma si se pagó la diferencia.'); return;
    }
    if (!usaCambioSaldo && formaPago !== 'debt' && estadoPago === 'parcial' &&
      (!(Number(montoPagado) > 0) || Number(montoPagado) >= Number(form.precioVenta))) {
      alert('Indica cuánto pagó el cliente: debe ser mayor que cero y menor que el precio total.'); return;
    }
    if (accessoryCreate && !quotation.quote?.cotizacionToken) { alert(quotation.error || 'Espera la cotización antes de vender.'); return; }

    setSaving(true);
    let requestedSeller = '';
    try {
      const body = {
        productoId: producto.id,
        fechaVenta: form.fechaVenta,
        precioVenta: Number(form.precioVenta),
        incomeBank,
        ...seleccionAccesoriosStock(stockIncluido, accesoriosExcluidos),
      };
      // La deuda pendiente del cliente se registra en efectivo; x500 solo si se elige expresamente.
      // Directo y x500 usan el mismo camino de siempre (incomePaymentType); tarjeta y efectivo van por partes.
      const total = Number(form.precioVenta);
      if (esClientePedido && !usaCambioSaldo) {
        const pagado = estadoPago === 'pagado' ? total : estadoPago === 'parcial' ? Number(montoPagado) : 0;
        body.incomeBank = 'efectivo';
        body.incomeMethod = 'efectivo';
        body.incomeParts = [
          ...(pagado > 0 ? [{ type: 'direct', amount: pagado }] : []),
          ...(pagado < total ? [{ type: 'cash', amount: Number((total - pagado).toFixed(2)) }] : []),
        ];
      }
      else if (formaPago === 'debt') body.incomePaymentType = 'debt';
      else if (estadoPago === 'pendiente') body.incomeParts = [{ type: 'cash', amount: total }];
      else if (estadoPago === 'parcial') body.incomeParts = [{ type: formaPago, amount: Number(montoPagado) },
        { type: 'debt', amount: Number((total - Number(montoPagado)).toFixed(2)) }];
      else if (formaPago === 'direct') body.incomePaymentType = 'direct';
      else body.incomeParts = [{ type: formaPago, amount: total }];
      if (isAccessory) {
        const cantidad = Number(form.cantidad);
        body.cantidad = cantidad;
        body.cotizacionToken = quotation.quote.cotizacionToken;
        body.modalidad = cantidad > 1 ? 'mayor' : 'unidad';
        if (firstLotId != null) body.loteInicialId = Number(firstLotId);
      }

      if (splitModeActive) {
        const tcG = requiresExchangeRate ? Number(form.tipoCambioGonzalo) : 1;
        const tcR = requiresExchangeRate ? Number(form.tipoCambioRenato) : 1;
        const avg = (tcG + tcR) / 2;
        body.tipoCambio = Number(avg.toFixed(4));
        body.tipoCambioGonzalo = tcG;
        body.tipoCambioRenato = tcR;
        body.vendedor = 'ambos';
      } else {
        body.tipoCambio = requiresExchangeRate ? Number(form.tipoCambio) : 1;
        const seller = String(form.pedidoCliente || '').trim() ? pedidoSeller(form.pedidoCliente) : form.vendedor?.trim();
        if (seller) {
          body.vendedor = seller;
          requestedSeller = seller;
        }
      }

      if (usaCambioSaldo && !creditoCliente.valido) throw new Error('Completa la aplicación del saldo y confirma si se pagó la diferencia.');
      if (pedidoSinPago) {
        body.pedidoSinPago = true;
        delete body.tipoCambio;
      }
      if (creditoCliente.clienteId) body.clienteId = creditoCliente.clienteId;
      if (usaCambioSaldo) {
        delete body.incomeBank;
        delete body.incomePaymentType;
        delete body.incomeParts;
        body.saldoCliente = creditoCliente.saldoCliente;
        delete body.tipoCambio;
        delete body.tipoCambioGonzalo;
        delete body.tipoCambioRenato;
      }
      const fingerprint = JSON.stringify(body);
      if (!operation.current || operation.current.fingerprint !== fingerprint) operation.current = { fingerprint, key: nuevaClave() };
      // La misma clave viaja en cada reintento: el backend no duplica la venta.
      body.operacionKey = operation.current.key;
      const operacionKey = body.operacionKey;
      const productoVenta = producto;
      const sellerSolicitado = requestedSeller;

      const run = async () => {
        try {
          const saved = await api.post('/ventas', body);
          await syncProductSeller(saved?.vendedor || body.vendedor);
          return { saved, action: 'create' };
        } catch (e) {
          if (/Los accesorios incluidos cambiaron/i.test(e.message || '')) {
            throw new Error('Los accesorios incluidos cambiaron. Actualiza el inventario y abre de nuevo la venta.');
          }
          if (/409|cotización cambió|Stock insuficiente/i.test(e.message || '')) {
            throw new Error('El stock o los costos cambiaron. Abre de nuevo la venta y revisa la cotización.');
          }
          // Si se perdio la respuesta despues de guardar, confirmar antes de pedir repetir.
          try {
            const ventas = await api.get(`/ventas/producto/${productoVenta.id}`);
            const existing = Array.isArray(ventas) ? ventas.find((row) => row.operacionKey === operacionKey) : null;
            if (existing) {
              await syncProductSeller(existing?.vendedor || sellerSolicitado);
              return { saved: existing, action: 'create-confirmed' };
            }
          } catch (confirmError) {
            console.error('[ModalVenta] No se pudo confirmar la venta:', confirmError);
          }
          throw e;
        }
      };
      enqueueOperation({
        label: `Venta ${productoVenta?.codigoInventario ? `MS-${productoVenta.codigoInventario}` : `#${productoVenta.id}`}`,
        lockKey: `venta:producto:${productoVenta.id}`,
        run,
        onSuccess: ({ saved, action }) => {
          notifySalesChanged({
            action,
            venta: { ...saved, producto: saved?.producto || productoVenta },
            producto: productoVenta,
            productoId: productoVenta.id,
          });
          onSettled?.({ operacionKey });
          onSaved?.(saved);
        },
        onError: () => onFailed?.({ operacionKey }),
      });
      // Aviso inmediato (antes de que termine la cola) para reflejar el stock al instante.
      onSubmitted?.({ operacionKey, productoId: productoVenta.id, cantidad: isAccessory ? Number(form.cantidad) : 1, loteInicialId: body.loteInicialId ?? productoVenta.id });
      setSaving(false);
      onClose?.();
    } catch (e) {
      console.error('[ModalVenta] Error al preparar venta:', e);
      alert(e?.message || 'No se pudo guardar la venta. Intenta nuevamente.');
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!venta || saving || !validate()) return;

    setSaving(true);
    try {
      let payload = {
        fechaVenta: form.fechaVenta,
        precioVenta: Number(form.precioVenta),
      };

      if (precioCambiado && !detalleCobros) {
        alert('Espera a que carguen los cobros antes de cambiar el precio. Si no cargan, vuelve a abrir la venta.');
        return;
      }
      if (precioCambiado && partesOriginales.length) {
        const parts = partesOriginales.map(part => ({ type: part.type, amount: Number(partesPrecio[part.type]) }));
        if (parts.some(part => !Number.isFinite(part.amount) || part.amount < 0 || Math.abs(Math.round(part.amount * 100) / 100 - part.amount) > 0.000001)
          || parts.reduce((sum, part) => sum + Math.round(part.amount * 100), 0) !== saldoNuevo || saldoNuevo <= 0) {
          alert('Los importes de cobro deben sumar el nuevo precio menos los adelantos.');
          return;
        }
        if (partesOriginales.some(part => part.type !== 'direct' && Math.round(Number(part.received || 0) * 100) > Math.round(Number(partesPrecio[part.type]) * 100))) {
          alert('El nuevo importe no puede ser menor que los pagos ya recibidos.');
          return;
        }
        payload.incomeParts = parts.filter(part => part.amount > 0);
      }

      if (splitModeActive) {
        const tcG = requiresExchangeRate ? Number(form.tipoCambioGonzalo || form.tipoCambio || 0) : 1;
        const tcR = requiresExchangeRate ? Number(form.tipoCambioRenato || form.tipoCambio || 0) : 1;
        const avg = (tcG + tcR) / 2;
        payload.tipoCambio = Number(avg.toFixed(4));
        payload.tipoCambioGonzalo = tcG;
        payload.tipoCambioRenato = tcR;
        payload.vendedor = 'ambos';
        if (ajusteGonzalo !== ajusteReparto(venta, 'gonzalo')) {
          const igual = (nuevo, anterior) => !requiresExchangeRate || Number(nuevo) === Number(anterior ?? venta.tipoCambio);
          const soloReparto = normalizeSeller(venta.vendedor) === 'ambos' && !precioCambiado && form.fechaVenta === (venta.fechaVenta ?? '')
            && igual(tcG, venta.tipoCambioGonzalo) && igual(tcR, venta.tipoCambioRenato);
          // Si solo cambió el reparto se envía solo eso: no recalcula costos ni cobros.
          payload = { ...(soloReparto ? {} : payload), ajusteRepartoGonzalo: ajusteGonzalo };
        }
      } else {
        payload.tipoCambio = requiresExchangeRate ? Number(form.tipoCambio) : 1;
        payload.vendedor = String(form.pedidoCliente || '').trim() ? pedidoSeller(form.pedidoCliente) : (form.vendedor?.trim() || null);
      }

      const ventaId = venta.id;
      const productoVenta = producto;
      enqueueOperation({
        label: `Editar venta ${productoVenta?.codigoInventario ? `MS-${productoVenta.codigoInventario}` : `#${ventaId}`}`,
        lockKey: `venta:producto:${productoVenta.id}`,
        run: async () => {
          const updated = await api.patch(`/ventas/${ventaId}`, payload);
          await syncProductSeller(updated?.vendedor || payload.vendedor);
          return updated;
        },
        onSuccess: (updated) => {
          notifySalesChanged({
            action: 'update',
            venta: { ...updated, producto: updated?.producto || productoVenta },
            producto: productoVenta,
            productoId: productoVenta.id,
          });
          onSaved?.(updated);
        },
      });
      onClose?.();
    } catch (e) {
      console.error('[ModalVenta] Error al actualizar venta:', e);
      alert(e?.message || 'No se pudo actualizar la venta.');
    } finally {
      setSaving(false);
    }
  };

  const valorUsd = Number(producto?.valor?.valorProducto ?? 0);
  const envioSoles = Number(
    producto?.valor?.costoEnvioProrrateado ?? producto?.valor?.costoEnvio ?? 0,
  );
  const ventaTotalSoles = Number(form.precioVenta || 0);
  const mitadVentaSoles = ventaTotalSoles ? ventaTotalSoles / 2 : 0;
  const toPositiveNumber = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const baseTc = usaCambioSaldo ? Number(creditoCliente.tipoCambioSaldo || 0) :
    requiresExchangeRate ? (toPositiveNumber(form.tipoCambio) ?? toPositiveNumber(venta?.tipoCambio) ?? 0) : 1;
  const tcG =
    toPositiveNumber(form.tipoCambioGonzalo) ??
    toPositiveNumber(venta?.tipoCambioGonzalo) ??
    baseTc;
  const tcR =
    toPositiveNumber(form.tipoCambioRenato) ??
    toPositiveNumber(venta?.tipoCambioRenato) ??
    baseTc;

  // Igual que en Ganancias: cuenta los accesorios incluidos, lo devuelto al cliente y el costo recuperado.
  const ajusteCostoVenta = !venta ? 0 : Number(venta.precioDevuelto || 0)
    - (isAccessory && venta.costoVendido != null ? 0 : Number(venta.costoDevuelto || 0))
    + (isAccessory ? 0 : (venta.distribucionStock || []).filter((part) => part.nombre && Number(part.productoId) !== Number(venta.productoId))
      .reduce((sum, part) => sum + Number(part.costoUnitario || 0) * Number(part.cantidad || 0), 0));
  const calcSplit = (tc, quien) => {
    if (venta?.costoPendiente) return null;
    if (!tc && !isAccessory) return null;
    if (isAccessory && !venta && quotation.quote?.costoTotal == null) return null;
    const costo = isAccessory
      ? (venta ? Number(venta.costoVendido ?? (Number(venta.precioVenta) - Number(venta.ganancia))) : Number(quotation.quote.costoTotal)) / 2
      : (valorUsd / 2) * (String(producto.valor?.monedaCompra || 'USD').toUpperCase() === 'PEN' ? 1 : tc) + envioSoles / 2;
    return repartir(costo + ajusteCostoVenta / 2, quien);
  };
  const repartir = (costo, quien) => {
    const ajuste = quien === 'renato' ? -ajusteGonzalo : ajusteGonzalo;
    const venta = mitadVentaSoles + ajuste;
    const ganancia = venta - costo;
    const porcentaje = costo > 0 ? (ganancia / costo) * 100 : 0;
    return { venta, costo, ganancia, porcentaje };
  };

  const splitG = calcSplit(tcG, 'gonzalo');
  const splitR = calcSplit(tcR, 'renato');
  const onGananciaChange = (quien, texto) => {
    setGananciaEditada({ quien, texto });
    if (texto.trim() === '' || !Number.isFinite(Number(texto))) return;
    const actual = quien === 'renato' ? splitR : splitG;
    const cambio = Number(texto) - actual.ganancia;
    setAjusteGonzalo(Math.round((ajusteGonzalo + (quien === 'renato' ? -cambio : cambio)) * 100) / 100 || 0);
  };

  const fmtMoney = (n) =>
    Number.isFinite(n) ? Number(n).toFixed(2) : '--';
  const costoVenta = venta?.costoVendido ?? (venta?.precioVenta != null && venta?.ganancia != null
    ? Number(venta.precioVenta) - Number(venta.ganancia) : null);
  const gratis = <span title="Gratis" aria-label="Gratis">G</span>;
  const fmtPct = (n) =>
    Number.isFinite(n) ? `${Number(n).toFixed(2)}%` : '--';
  const fmtTc = (n) =>
    Number.isFinite(n) && n > 0 ? Number(n).toFixed(4) : '--';
  const accessoryQuantity = Number(form.cantidad || 0);
  const accessoryTotalPrice = Number(form.precioVenta || 0);
  const accessoryUnitPrice = accessoryQuantity > 0 && accessoryTotalPrice > 0
    ? accessoryTotalPrice / accessoryQuantity
    : null;

  const accessoryLotPicker = accessoryCreate && !isFusedAccessory && (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3">
      <label htmlFor="venta-lote-inicial" className="block text-sm font-medium mb-1">Lote del que se vende primero</label>
      <select id="venta-lote-inicial" className="w-full rounded border bg-white p-2" value={selectedLot?.id || ''} onChange={(e) => onChange('loteInicialId', e.target.value)}>
        {accessoryLots.map((lot) => <option key={lot.id} value={lot.id}>{`Lote ${lot.id} | compra ${String(lot.valor?.fechaCompra || '').slice(0, 10) || 'sin fecha'} | ${lot.stockActual} disponibles | costo S/ ${(Number(lot.valor?.costoTotalProrrateado ?? lot.valor?.costoTotal ?? lot.valor?.valorSoles ?? 0) / Math.max(1, Number(lot.stockInicial || 1))).toFixed(2)} c/u`}</option>)}
      </select>
      <p className="mt-1 text-xs text-indigo-800">Si la cantidad supera este lote, se completa con los otros lotes por fecha de compra.</p>
    </div>
  );

  const renderSplitFields = () => (
    <>
      {accessoryLotPicker}
      {accessoryCreate && <label className="block text-sm font-medium">Precio por unidad (S/)<input type="number" min="0" step="0.01" className="w-full rounded border p-2" value={form.precioVenta === '' ? '' : Number((Number(form.precioVenta) / Math.max(1, Number(form.cantidad))).toFixed(2))} onChange={(event) => onChange('precioVenta', event.target.value === '' ? '' : String(Number((Number(event.target.value) * Number(form.cantidad || 1)).toFixed(2))))} /></label>}
      {accessoryCreate && (
        <div>
          <label htmlFor="venta-cantidad" className="block font-medium mb-1">Cantidad</label>
          <input id="venta-cantidad" type="number" min="1" max={producto.stockActual || 0} step="1" className="w-full border p-2 rounded" value={form.cantidad} onChange={(e) => onChange('cantidad', e.target.value)} />
        </div>
      )}
      <div>
        <label htmlFor="venta-precio-compartido" className="block font-medium mb-1">{accessoryCreate ? 'Precio total de venta (S/)' : 'Precio de venta (S/)'}</label>
        <input
          id="venta-precio-compartido"
          type="number"
          step="0.01"
          className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          value={form.precioVenta}
          onChange={(e) => onChange('precioVenta', e.target.value)}
        />
      </div>
      {accessoryCreate && (
        <div className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-900">Precio por unidad: <strong>{accessoryUnitPrice == null ? 'S/ --' : `S/ ${accessoryUnitPrice.toFixed(2)}`}</strong></div>
      )}
      <div>
        <label htmlFor="venta-fecha-compartida" className="block font-medium mb-1">Fecha de venta</label>
        <input
          id="venta-fecha-compartida" type="date"
          className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          value={form.fechaVenta}
          onChange={(e) => onChange('fechaVenta', e.target.value)}
        />
      </div>
      <div className="border rounded-lg divide-y">
        <div className="p-3 space-y-2">
          <div className="font-semibold">Gonzalo</div>
          {solicitarTipoCambio && <div>
            <label className="block text-sm font-medium mb-1">Tipo de cambio</label>
            <input
              type="number"
              step="0.0001"
              className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              value={form.tipoCambioGonzalo}
              onChange={(e) => onChange('tipoCambioGonzalo', e.target.value)}
            />
          </div>}
          {venta && splitG && <div>
            <label htmlFor="venta-ganancia-gonzalo" className="block text-sm font-medium mb-1">Ganancia de Gonzalo (S/)</label>
            <input id="venta-ganancia-gonzalo" type="number" step="0.01" className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500" value={gananciaEditada?.quien === 'gonzalo' ? gananciaEditada.texto : fmtMoney(splitG.ganancia)} onChange={(e) => onGananciaChange('gonzalo', e.target.value)} />
          </div>}
          <div className="text-xs text-gray-600">
            Costo: S/ {splitG ? fmtMoney(splitG.costo) : '--'} | {!venta && <>Ganancia: S/ {splitG ? fmtMoney(splitG.ganancia) : '--'} | </>}%: {splitG ? (splitG.costo === 0 ? gratis : fmtPct(splitG.porcentaje)) : '--'}
          </div>
        </div>
        <div className="p-3 space-y-2">
          <div className="font-semibold">Renato</div>
          {solicitarTipoCambio && <div>
            <label className="block text-sm font-medium mb-1">Tipo de cambio</label>
            <input
              type="number"
              step="0.0001"
              className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              value={form.tipoCambioRenato}
              onChange={(e) => onChange('tipoCambioRenato', e.target.value)}
            />
          </div>}
          {venta && splitR && <div>
            <label htmlFor="venta-ganancia-renato" className="block text-sm font-medium mb-1">Ganancia de Renato (S/)</label>
            <input id="venta-ganancia-renato" type="number" step="0.01" className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500" value={gananciaEditada?.quien === 'renato' ? gananciaEditada.texto : fmtMoney(splitR.ganancia)} onChange={(e) => onGananciaChange('renato', e.target.value)} />
          </div>}
          <div className="text-xs text-gray-600">
            Costo: S/ {splitR ? fmtMoney(splitR.costo) : '--'} | {!venta && <>Ganancia: S/ {splitR ? fmtMoney(splitR.ganancia) : '--'} | </>}%: {splitR ? (splitR.costo === 0 ? gratis : fmtPct(splitR.porcentaje)) : '--'}
          </div>
        </div>
        {venta && splitG && splitR && <div className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs text-gray-600">
          <span>Ganancia total: S/ {fmtMoney(splitG.ganancia + splitR.ganancia)}. Al cambiar una, la otra se ajusta.</span>
          {ajusteGonzalo !== 0 && <button type="button" className="font-medium text-indigo-700 underline" onClick={() => { setAjusteGonzalo(0); setGananciaEditada(null); }}>Volver a mitad y mitad</button>}
        </div>}
      </div>
    </>
  );

  const renderSingleFields = () => (
    <>
      {esClientePedido && !venta && !usaCambioSaldo && (<>
          <label htmlFor="venta-estado-pago" className="block font-medium mb-1">Estado del pago</label>
          <select id="venta-estado-pago" className="mb-3 w-full rounded border p-2" value={estadoPago} onChange={e => setEstadoPago(e.target.value)}>
            <option value="pagado">Pagado</option>
            <option value="parcial">Pago parcial</option>
            <option value="pendiente">No pagó</option>
          </select>
          </>)}
      {!accessoryCreate && esClientePedido && <div>
        <label htmlFor="venta-precio" className="block font-medium mb-1">Precio de venta (S/)</label>
        <input
          id="venta-precio"
          type="number"
          step="0.01"
          className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          value={form.precioVenta}
          onChange={(e) => onChange('precioVenta', e.target.value)}
        />
      </div>}
      {esClientePedido && !venta && !usaCambioSaldo && (estadoPago === 'parcial' && <div className="mb-3">
            <label htmlFor="venta-monto-pagado" className="block font-medium mb-1">Importe pagado por el cliente (S/)</label>
            <input id="venta-monto-pagado" type="number" min="0.01" step="0.01" max={form.precioVenta} className="w-full rounded border p-2" value={montoPagado} onChange={e => setMontoPagado(e.target.value)} />
            <p className="text-sm text-gray-600">Deuda: S/ {Math.max(0, Number(form.precioVenta || 0) - Number(montoPagado || 0)).toFixed(2)}</p>
          </div>)}
      {esClientePedido && !venta && !usaCambioSaldo && estadoPago === 'pendiente' && (
        <p className="mb-3 text-sm text-gray-600">Deuda: S/ {Number(form.precioVenta || 0).toFixed(2)}. No se registra dinero recibido.</p>)}
      {accessoryLotPicker}
      {accessoryCreate && <label className="block text-sm font-medium">Precio por unidad (S/)<input type="number" min="0" step="0.01" className="w-full rounded border p-2" value={form.precioVenta === '' ? '' : Number((Number(form.precioVenta) / Math.max(1, Number(form.cantidad))).toFixed(2))} onChange={(event) => onChange('precioVenta', event.target.value === '' ? '' : String(Number((Number(event.target.value) * Number(form.cantidad || 1)).toFixed(2))))} /></label>}
      {solicitarTipoCambio && <div>
        <label htmlFor="venta-tipo-cambio" className="block font-medium mb-1">Tipo de cambio</label>
        <input
          id="venta-tipo-cambio"
          type="number"
          step="0.0001"
          className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          value={form.tipoCambio}
          onChange={(e) => onChange('tipoCambio', e.target.value)}
        />
      </div>}
      <div>
        <label htmlFor="venta-fecha" className="block font-medium mb-1">{pedidoSinPago ? 'Fecha de pedido' : 'Fecha de venta'}</label>
        <input
          id="venta-fecha"
          type="date"
          className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          value={form.fechaVenta}
          onChange={(e) => onChange('fechaVenta', e.target.value)}
        />
      </div>
      {!accessoryCreate && !esClientePedido && <div>
        <label htmlFor="venta-precio" className="block font-medium mb-1">Precio de venta (S/)</label>
        <input
          id="venta-precio"
          type="number"
          step="0.01"
          className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          value={form.precioVenta}
          onChange={(e) => onChange('precioVenta', e.target.value)}
        />
      </div>}
      {accessoryCreate && (
        <div className="grid grid-cols-2 gap-3 rounded-lg border border-indigo-200 bg-indigo-50 p-3">
          <div><label htmlFor="venta-cantidad" className="block text-sm font-medium mb-1">Cantidad</label><input id="venta-cantidad" type="number" min="1" max={producto.stockActual || 0} step="1" className="w-full border p-2 rounded bg-white" value={form.cantidad} onChange={(e) => onChange('cantidad', e.target.value)} /></div>
          <div><label htmlFor="venta-precio" className="block text-sm font-medium mb-1">Precio total de venta (S/)</label><input id="venta-precio" type="number" min="0" step="0.01" className="w-full border p-2 rounded bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500" value={form.precioVenta} onChange={(e) => onChange('precioVenta', e.target.value)} /></div>
          <div className="col-span-2 rounded-md border border-indigo-200 bg-white px-3 py-2 text-sm text-indigo-900">Precio por unidad: <strong>{accessoryUnitPrice == null ? 'S/ --' : `S/ ${accessoryUnitPrice.toFixed(2)}`}</strong></div>
          <div className="col-span-2 text-xs text-indigo-800">Stock disponible: {producto.stockActual || 0}.</div>
        </div>
      )}
      {!venta && saleExpenseOwner(form.vendedor || producto?.vendedor || presetVendedor) && (
        <div>
          {(!esClientePedido || Number(creditoCliente.saldoDisponible) > 0) && <>
          <label htmlFor="venta-forma-pago" className="block font-medium mb-1">Forma de pago</label>
          <select id="venta-forma-pago" className="mb-3 w-full rounded border p-2" value={formaPago} onChange={e => setFormaPago(e.target.value)}>
            <option value="direct">Directo (transferencia / Yape)</option>
            {!esClientePedido && <>
            <option value="card">Tarjeta de crédito</option>
            <option value="cash">Efectivo</option>
            <option value="debt">x500 (paga en partes)</option>
            </>}
            {creditoCliente.admiteSaldo && creditoCliente.saldoDisponible > 0 && <option value="saldo_cliente">Saldo a favor del cliente</option>}
          </select>
          </>}
          <SaldoClienteVenta vendedor={effectiveSeller} precio={Number(form.precioVenta || 0)} onChange={setCreditoCliente} aplicarSaldo={usaCambioSaldo} />
          {!usaCambioSaldo && <>
          {!esClientePedido && <>
          <label htmlFor="venta-banco-ingreso" className="block font-medium mb-1">Banco donde ingresó la venta</label>
          <select
            id="venta-banco-ingreso"
            className="w-full border p-2 rounded bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
            value={incomeBank}
            onChange={(e) => setIncomeBank(e.target.value)}
          >
            <option value="bcp">BCP</option>
            <option value="interbank">Interbank</option>
            <option value="bbva">BBVA</option>
          </select>
          <div className="mt-1 text-xs text-gray-600">{estadoPago === 'pendiente' && formaPago !== 'debt' ? 'La venta queda como deuda en efectivo del cliente. No se registra dinero recibido.' : 'El ingreso automático se registrará en esta cuenta.'}</div>
          </>}
          </>}
        </div>
      )}
    </>
  );

  const sellerOptions = [
    { value: '', label: 'Sin vendedor' },
    { value: 'Gonzalo', label: 'Gonzalo' },
    { value: 'Renato', label: 'Renato' },
    { value: 'ambos', label: 'Ambos' },
    ...PEDIDO_CLIENTS.map((client) => ({
      value: pedidoSeller(client),
      label: pedidoSeller(client),
    })),
  ];
  const sellerSelectValue = sellerOptions.find((opt) => normalizeSeller(opt.value) === normalizeSeller(form.vendedor))?.value || '';
  const renderSellerField = () => (
    <div className="rounded-lg border p-3 bg-gray-50 space-y-3">
      <div>
        <label htmlFor="venta-vendedor" className="block font-medium mb-1">{isAccessory ? 'Cliente de la venta' : 'Vendedor'}</label>
        <select
          id="venta-vendedor"
          className="w-full border p-2 rounded bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          value={sellerSelectValue}
          onChange={(e) => onSellerChange(e.target.value)}
          disabled={isReadOnly}
        >
          {sellerOptions.map((opt) => (
            <option key={opt.label} value={opt.value}>
              {isAccessory ? (pedidoClientFromSeller(opt.value) || (opt.value ? `Venta general · ${opt.label}` : 'Seleccionar cliente')) : opt.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="venta-cliente-pedido" className="block text-sm font-medium mb-1">Otro cliente a pedido</label>
        <input
          id="venta-cliente-pedido"
          type="text"
          className="w-full border p-2 rounded bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          value={form.pedidoCliente}
          onChange={(e) => onPedidoClientChange(e.target.value)}
          placeholder="Nombre del cliente"
          disabled={isReadOnly}
        />
      </div>
    </div>
  );

  const content = (
      <div className={`bg-white w-full p-4 sm:p-6 relative overflow-y-auto ${embedded ? 'h-full max-h-full' : `${accessoryCreate ? 'sm:max-w-5xl' : 'sm:max-w-lg'} rounded-xl shadow-lg mx-4 max-h-[90vh]`}`}>
        {!embedded && <button
          className="absolute top-4 right-4 text-gray-500 hover:text-gray-800"
          onClick={onClose}
          aria-label="Cerrar modal"
        >
          x
        </button>}

        <div className="flex items-center justify-between mb-4">
          <h2 className="text-2xl font-semibold">
            {venta ? (isReadOnly ? 'Detalle de Venta' : 'Editar Venta') : 'Registrar Venta'}
          </h2>
        </div>

        <div className="rounded-lg border bg-gray-50 px-3 py-2 text-sm text-gray-700 mb-4">
          {isAccessory ? 'Comprado por' : 'Vendedor del producto'}: <span className="font-medium">{isAccessory ? formatSeller(producto.vendedor) || 'Sin asignar' : sellerLabel}</span>
          {isAccessory && isReadOnly && esClientePedido && <p className="mt-1">Cliente de la venta <strong>{pedidoClientFromSeller(effectiveSeller)}</strong></p>}
        </div>

        {!venta && !sellerSlug && !isAccessory && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700 mb-4">
            Este producto no tiene vendedor asignado. Puedes registrar la venta, pero no aparecerá en ganancias por vendedor hasta asignarlo en el producto.
          </div>
        )}

        {!venta && (
          <div className={accessoryCreate ? 'grid gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]' : ''}>
            <div className="space-y-4">
              {renderSellerField()}
              {accessoryCreate && <div aria-label="Cotización del accesorio" className="rounded-lg border p-3 text-sm" aria-live="polite">
                {quotation.loading ? <p>Cotizando…</p> : quotation.error ? <p role="alert">{quotation.error}</p> : <>
                  <p>Costo total: S/ {fmtMoney(quotation.quote?.costoTotal)}</p>
                  <p>Ganancia bruta: S/ {fmtMoney(quotation.quote?.gananciaBruta)}</p>
                  <p>Margen sobre venta: {quotation.quote?.costoTotal === 0 && !quotation.quote.costoPendiente ? gratis : fmtPct(quotation.quote?.margenSobreVenta)}</p>
                </>}
                {minimum != null && <p>Precio mínimo: S/ {Number(minimum).toFixed(2)} por unidad</p>}
                {minimum != null && form.precioVenta !== '' && Number(form.precioVenta) / Number(form.cantidad || 1) < Number(minimum) && <p role="alert" className="text-amber-800">El precio por unidad está por debajo del precio mínimo.</p>}
              </div>}
              {splitModeActive ? renderSplitFields() : renderSingleFields()}
              <AccesoriosStockVenta stock={stockIncluido} excluidos={accesoriosExcluidos} setExcluidos={setAccesoriosExcluidos} disabled={saving} />
              <div className="text-right">
              <button
                className={`bg-blue-600 text-white px-6 py-2 rounded hover:bg-blue-700 ${saving ? 'opacity-60 cursor-not-allowed' : ''}`}
                onClick={handleSaveCreate}
                aria-busy={saving} disabled={saving}
              >
                {saving ? 'Guardando…' : 'Guardar'}
              </button>
              </div>
            </div>
            {accessoryCreate && <HistorialVentasAccesorio producto={producto} onAnulada={onAnulada} mostrarTipoCambio={requiresExchangeRate} />}
          </div>
        )}

        {venta && isReadOnly && (
          <div className="space-y-3">
            {!!venta.desgloseAccesorios?.length && (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-sm">
                  <caption className="px-3 py-2 text-left font-medium">Reparto del precio de venta</caption>
                  <thead className="bg-slate-50 text-xs text-slate-600">
                    <tr>{['Artículo', 'Costo', 'Ingreso', 'Ganancia'].map((label) => <th key={label} scope="col" className="px-2 py-2">{label}</th>)}</tr>
                  </thead>
                  <tbody>{venta.desgloseAccesorios.map((item) => (
                    <tr key={item.productoId} className="border-t border-slate-100">
                      <th scope="row" className="px-2 py-2 font-medium">{item.nombre || 'Equipo'}</th>
                      <td className="whitespace-nowrap px-2 py-2">{importeVentaAccesorio(item.costo)}</td>
                      <td className="whitespace-nowrap px-2 py-2">{importeVentaAccesorio(item.ingreso)}</td>
                      <td className="whitespace-nowrap px-2 py-2">{importeVentaAccesorio(item.ganancia)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {!venta.desgloseAccesorios?.length && venta.distribucionStock?.some((item) => item.nombre) && (
              <div className="text-sm"><span className="font-medium">Accesorios entregados: </span>
                {venta.distribucionStock.filter((item) => item.nombre).map((item) => item.nombre).join(', ')}
              </div>
            )}
            <div>
              <span className="font-medium">{venta.fechaReserva && venta.estadoComercial === 'reservada' ? 'Fecha de pedido: ' : 'Fecha de venta: '}</span>
              <span className="text-gray-700">{venta.fechaVenta}</span>
            </div>

            {isSplitVenta ? (
              <>
                <div>
                  <span className="font-medium">Precio de venta total (S/): </span>
                  <span className="text-gray-700">{Number(venta.precioVenta).toFixed(2)}</span>
                </div>
                <div className="border rounded-lg divide-y">
                  <div className="p-3 space-y-1">
                    <div className="font-semibold">Gonzalo</div>
                    {requiresExchangeRate && <div className="text-sm text-gray-700">Tipo de cambio: {fmtTc(tcG)}</div>}
                    <div className="text-xs text-gray-600">Venta: S/ {fmtMoney(splitG?.venta ?? mitadVentaSoles)}</div>
                    <div className="text-xs text-gray-600">
                      Costo: S/ {splitG ? fmtMoney(splitG.costo) : '--'} | Ganancia: S/ {splitG ? fmtMoney(splitG.ganancia) : '--'} | %: {splitG ? (splitG.costo === 0 ? gratis : fmtPct(splitG.porcentaje)) : '--'}
                    </div>
                  </div>
                  <div className="p-3 space-y-1">
                    <div className="font-semibold">Renato</div>
                    {requiresExchangeRate && <div className="text-sm text-gray-700">Tipo de cambio: {fmtTc(tcR)}</div>}
                    <div className="text-xs text-gray-600">Venta: S/ {fmtMoney(splitR?.venta ?? mitadVentaSoles)}</div>
                    <div className="text-xs text-gray-600">
                      Costo: S/ {splitR ? fmtMoney(splitR.costo) : '--'} | Ganancia: S/ {splitR ? fmtMoney(splitR.ganancia) : '--'} | %: {splitR ? (splitR.costo === 0 ? gratis : fmtPct(splitR.porcentaje)) : '--'}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                {solicitarTipoCambio && <div>
                  <span className="font-medium">Tipo de cambio: </span>
                  <span className="text-gray-700">{Number(venta.tipoCambio).toFixed(4)}</span>
                </div>}
                <div>
                  <span className="font-medium">Precio de venta (S/): </span>
                  <span className="text-gray-700">{Number(venta.precioVenta).toFixed(2)}</span>
                </div>
                <div>
                  <span className="font-medium">% Ganancia: </span>
                  <span className="text-gray-700">{venta.costoPendiente ? 'Pendiente' : costoVenta != null && Number(costoVenta) === 0 ? gratis : `${Number(venta.porcentajeGanancia).toFixed(3)}%`}</span>
                </div>
                <div>
                  <span className="font-medium">Ganancia comercial (S/): </span>
                  <span className="text-gray-700">{venta.costoPendiente ? 'Costo pendiente' : Number(venta.ganancia).toFixed(2)}</span>
                </div>
              </>
            )}

            <div>
              <span className="font-medium">Vendedor: </span>
              <span className="text-gray-700">{sellerLabel}</span>
            </div>

            {cobroError && <p role="alert" className="text-sm text-red-700">{cobroError}</p>}
            {cobros.filter(row => ['cash', 'debt', 'card'].includes(row.salePaymentType)).map(row => {
              const pendiente = Math.max(0, Number(row.monto) - Number(row.saleReceivedAmount || 0));
              const deposito = row.salePaymentType === 'cash' && !row.saleClientDebt;
              return <section key={row.id} className="rounded-xl border border-amber-200 p-3 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium">{deposito ? 'Por depositar' : row.salePaymentType === 'debt' ? 'x500' : 'Deuda'}: S/ {pendiente.toFixed(2)}</p>
                  <button type="button" className="rounded bg-emerald-700 px-3 py-2 text-sm font-semibold text-white" onClick={() => setCobroAbierto(row.id)}>{pendiente > 0 ? deposito ? 'Registrar depósito' : 'Pagar deuda' : 'Ver pagos'}</button>
                </div>
                {cobroAbierto === row.id && <CobroVentaForm key={`${row.id}:${row.saleReceivedAmount}:${row.saleExchangeRate}`} gasto={row} compact onCancel={() => setCobroAbierto(null)} onSaved={handleCobroSaved} />}
              </section>;
            })}
            <div className="text-right pt-2 flex items-center justify-end gap-2">
              {onAnulada && <AnularVentaButton venta={venta} onAnulada={onAnulada} />}
              <button
                className="px-3 py-2 rounded bg-amber-500 text-white hover:bg-amber-600"
                onClick={() => setEditMode(true)}
              >
                Editar
              </button>
              <button
                className="bg-gray-300 text-gray-800 px-6 py-2 rounded hover:bg-gray-400"
                onClick={onClose}
              >
                Cerrar
              </button>
            </div>
          </div>
        )}

        {venta && !isReadOnly && (
          <div className="space-y-4">
            {renderSellerField()}
            {splitModeActive ? renderSplitFields() : renderSingleFields()}
            {precioCambiado && partesOriginales.length > 0 && <section className="space-y-2 rounded-lg border p-3">
              <h3 className="text-sm font-semibold">Importes de cobro del nuevo precio</h3>
              {partesOriginales.map(part => <label key={part.type} className="block text-sm">{nombreCobro(part.type)} (S/)
                <input aria-label={`${nombreCobro(part.type)} del nuevo precio`} type="number" min="0" step="0.01" className="mt-1 w-full rounded border p-2" value={partesPrecio[part.type]} onChange={event => setPartesEditadas({ ...partesPrecio, [part.type]: event.target.value })} />
              </label>)}
              <p className="text-xs text-gray-600">Los importes deben sumar S/ {(saldoNuevo / 100).toFixed(2)} después de los adelantos. Se conservan los pagos y sus cuentas.</p>
            </section>}
            <div className="flex items-center justify-end gap-2">
              <button
                className="bg-gray-200 text-gray-800 px-6 py-2 rounded hover:bg-gray-300"
                onClick={() => setEditMode(false)}
                disabled={saving}
              >
                Cancelar
              </button>
              <button
                className={`bg-blue-600 text-white px-6 py-2 rounded hover:bg-blue-700 ${saving ? 'opacity-60 cursor-not-allowed' : ''}`}
                onClick={handleSaveEdit}
                aria-busy={saving} disabled={saving}
              >
                {saving ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
          </div>
        )}
      </div>
  );

  if (embedded) return content;
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
      {content}
    </div>
  );
}
