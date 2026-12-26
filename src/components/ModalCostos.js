// src/components/ModalCostos.js
import useAccionEnCurso from '../hooks/useAccionEnCurso';
import React, { useState, useEffect } from 'react';
import api from '../api';
import ModalCloseButton from './ModalCloseButton';
import EntregaControl from './EntregaControl';
import { cuerpoEntrega, entregaGuardada, entregaValida } from '../utils/entrega';

const SHIPPING_FIELDS = ['costoEnvio', 'costoEnvioProrrateado'];
const RATE_FIELDS = ['peso', 'valorDec', 'fechaCompra'];

export default function ModalCostos({ producto, onClose, onSaved }) {
  const { ejecutar, ocupado } = useAccionEnCurso();
  const [form, setForm] = useState({
    valorProducto: '',
    valorDec:       '',
    peso:           '',
    fechaCompra:    '',
    costoEnvio:     '',
    costoEnvioProrrateado: '',
    tracking:       '',
  });
  const [manual, setManual] = useState({});
  const [quote, setQuote] = useState(null);
  // null = sin tocar: así no se pisa la parte de un viaje compartido con otros productos.
  const [entrega, setEntrega] = useState(null);
  const compraLima = producto?.origen === 'compra_lima';
  const savedValue = producto?.valor;
  const rateChanged = Boolean(!compraLima && savedValue && (
    Number(form.peso) !== Number(savedValue.peso)
    || Number(form.valorDec) !== Number(savedValue.valorDec)
    || form.fechaCompra !== String(savedValue.fechaCompra ?? '').slice(0, 10)
  ));
  const quoteUrl = rateChanged && form.peso !== '' && form.valorDec !== '' && form.valorProducto !== '' && form.fechaCompra
    ? `/productos/${producto.id}/cotizar-envio?${new URLSearchParams({
        peso: form.peso, valorDec: form.valorDec, valorProducto: form.valorProducto, fechaCompra: form.fechaCompra,
      })}`
    : '';

  useEffect(() => {
    if (!producto) return;
    setManual({});
    setEntrega(null);
    const v = producto.valor || {};
    setForm({
      valorProducto: v.valorProducto ?? '',
      valorDec:       v.valorDec       ?? '',
      peso:           v.peso           ?? '',
      fechaCompra:    String(v.fechaCompra ?? '').slice(0, 10),
      costoEnvio:     v.costoEnvio ?? '',
      costoEnvioProrrateado: v.costoEnvioProrrateado ?? v.costoEnvio ?? '',
      tracking:       v.tracking       ?? '',
    });
  }, [producto]);

  useEffect(() => {
    if (!quoteUrl) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const costs = await api.get(quoteUrl, { signal: controller.signal });
        if (!controller.signal.aborted) setQuote({ url: quoteUrl, costs });
      } catch {
        if (!controller.signal.aborted) setQuote({ url: quoteUrl, costs: null });
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [quoteUrl]);

  if (!producto) return null;

  const accessoryStock = String(producto.tipo || '').toLowerCase() === 'accesorios';
  const purchasedUnits = Math.max(1, Number(producto.stockInicial || 1));
  const averageUsd = Number(form.valorProducto || 0) / purchasedUnits;
  const averagePen = Number(producto.valor?.costoTotalProrrateado ?? producto.valor?.costoTotal ?? 0) / purchasedUnits;

  const onChange = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    if (RATE_FIELDS.includes(field)) setManual({});
    else if (SHIPPING_FIELDS.includes(field)) setManual((current) => ({ ...current, [field]: value !== '' }));
  };

  const shippingValue = (field) => {
    if (!SHIPPING_FIELDS.includes(field) || manual[field]) return form[field];
    if (!rateChanged) return savedValue?.[field] ?? savedValue?.costoEnvio ?? '';
    if (quoteUrl && quote?.url === quoteUrl && quote.costs?.[field] != null) return Number(quote.costs[field]).toFixed(2);
    return '';
  };

  const guardarCostos = async () => {
  if (compraLima && (form.valorProducto === '' || !Number.isFinite(Number(form.valorProducto)) || Number(form.valorProducto) < 0)) {
    alert('Ingresa el precio de la compra en soles.');
    return;
  }
  if (entrega && !entregaValida(entrega)) {
    alert('Ingresa cuánto costó el taxi del delivery.');
    return;
  }
  try {
    const payload = {
      valor: {
        valorProducto: Number(form.valorProducto),
        fechaCompra:    form.fechaCompra,
        ...(!compraLima ? {
          valorDec: Number(form.valorDec),
          peso: Number(form.peso),
          ...(manual.costoEnvio ? { costoEnvio: Number(form.costoEnvio) } : {}),
          ...(producto.envioGrupoId && manual.costoEnvioProrrateado ? { costoEnvioProrrateado: Number(form.costoEnvioProrrateado) } : {}),
        } : {}),
      }
    };
    // Primero el delivery: la respuesta de costos ya lo trae actualizado.
    if (entrega) await api.patch('/productos/delivery', { productoIds: [producto.id], ...cuerpoEntrega(entrega) });
    const updated = await api.patch(`/productos/${producto.id}`, payload);
    onSaved(updated);
    onClose();
  } catch {
    alert('Error al guardar costos');
  }
};


  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
      <div className="bg-white p-6 rounded-xl shadow-lg w-full max-w-md relative">
        <ModalCloseButton onClick={onClose} />
        <h2 className="text-2xl font-semibold mb-4">Editar Costos</h2>
        {accessoryStock && (
          <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-900">
            <div className="font-semibold">Promedio de {purchasedUnits} unidades</div>
            <div className="mt-1">{!compraLima && `USD ${averageUsd.toFixed(2)} por unidad · `}S/ {averagePen.toFixed(2)} por unidad</div>
          </div>
        )}
        <div className="space-y-4">
          {['valorProducto','valorDec','peso','fechaCompra','costoEnvio', ...(producto.envioGrupoId ? ['costoEnvioProrrateado'] : [])].map(field => (
            <div key={field}>
              <label htmlFor={`costos-${field}`} className="block font-medium mb-1">
                {field === 'valorProducto' && (compraLima ? 'Precio del producto (S/)' : 'Valor Producto ($)')}
                {field === 'valorDec' && 'Valor DEC (USD)'}
                {field === 'peso' && 'Peso (kg)'}
                {field === 'fechaCompra' && 'Fecha de Compra'}
                {field === 'costoEnvio' && 'Costo de envío (S/)'}
                {field === 'costoEnvioProrrateado' && 'Costo de envío prorrateado (S/)'}
              </label>
              <input
                id={`costos-${field}`}
                type={field==='fechaCompra' ? 'date' : field==='tracking' ? 'text' : 'number'}
                className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 disabled:bg-gray-100 disabled:text-gray-500"
                value={shippingValue(field)}
                disabled={compraLima && (field === 'valorDec' || field === 'peso' || SHIPPING_FIELDS.includes(field))}
                placeholder={SHIPPING_FIELDS.includes(field) && rateChanged ? 'Se calcula al guardar' : undefined}
                onChange={e => onChange(field, e.target.value)}
              />
            </div>
          ))}
          <div>
            <p className="block font-medium mb-1">Delivery para traer la compra</p>
            <EntregaControl etiqueta="la compra" value={entrega || entregaGuardada(producto)} onChange={setEntrega} disabled={ocupado('guardar')} />
            <p className="mt-1 text-xs text-slate-600">
              {producto.entregaCosto != null && !entrega ? `Registrado: S/ ${Number(producto.entregaCosto).toFixed(2)}. ` : ''}Va aparte: no cambia el costo ni la ganancia.
            </p>
          </div>
        </div>
        <div className="flex justify-end mt-6 space-x-2">
          <button
            className="bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700"
            onClick={() => ejecutar('guardar', guardarCostos)}
            disabled={ocupado('guardar')}
            aria-busy={ocupado('guardar')}
          >
            {ocupado('guardar') ? 'Guardando…' : 'Guardar'}
          </button>
          <button
            className="bg-gray-300 text-gray-800 px-4 py-2 rounded hover:bg-gray-400 disabled:opacity-60"
            disabled={ocupado('guardar')}
            onClick={onClose}
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}

