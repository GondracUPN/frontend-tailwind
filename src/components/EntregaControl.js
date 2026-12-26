import React from 'react';
import { COSTO_METROPOLITANO, MEDIOS_ENTREGA } from '../utils/entrega';

/** Cómo se movió el producto y cuánto costó. Solo el taxi pide importe. */
export default function EntregaControl({ value = {}, onChange, etiqueta, disabled = false, vacio = 'Sin registrar' }) {
  return <div className="flex flex-wrap items-center gap-2">
    <select aria-label={`Medio de ${etiqueta}`} value={value.medio || ''} disabled={disabled}
      onChange={(event) => onChange({ ...value, medio: event.target.value })}
      className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900">
      <option value="">{vacio}</option>
      <option value="metropolitano">{MEDIOS_ENTREGA.metropolitano} · S/ {COSTO_METROPOLITANO}</option>
      <option value="taxi">{MEDIOS_ENTREGA.taxi}</option>
    </select>
    {value.medio === 'taxi' && <label className="flex items-center gap-1 text-sm text-slate-700">S/
      <input aria-label={`Costo del taxi de ${etiqueta}`} type="number" min="0.01" step="0.01" inputMode="decimal"
        value={value.costo ?? ''} disabled={disabled} placeholder="¿Cuánto fue?"
        onChange={(event) => onChange({ ...value, costo: event.target.value })}
        className="w-28 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-slate-900" />
    </label>}
  </div>;
}
