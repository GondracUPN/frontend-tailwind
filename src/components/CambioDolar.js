export function dolaresRecibidos(monto, tasa) {
  const tc = Number(tasa);
  if (!(tc > 0 && tc < 10000) || Number(tc.toFixed(4)) !== tc) return null;
  const cents = Math.round(Math.round(Number(monto) * 100) * 10000 / Math.round(tc * 10000));
  return cents > 0 && cents < 1e12 ? (cents / 100).toFixed(2) : null;
}

export default function CambioDolar({ monto, setMonto, tasa, setTasa }) {
  const usd = dolaresRecibidos(monto, tasa);
  return (
    <div className="grid gap-3 sm:grid-cols-2 rounded-xl bg-emerald-50 p-3 text-sm">
      <label>Efectivo a cambiar (S/)
        <input type="number" required min="0.01" step="0.01" className="mt-1 w-full border rounded px-3 py-2"
          value={monto} onChange={e => setMonto(e.target.value)} placeholder="370.00" />
      </label>
      <label>Tipo de cambio (S/ por $)
        <input type="number" required min="0.0001" max="9999.9999" step="0.0001" className="mt-1 w-full border rounded px-3 py-2"
          value={tasa} onChange={e => setTasa(e.target.value)} placeholder="3.7000" />
      </label>
      <div aria-live="polite" className="sm:col-span-2 font-medium text-emerald-900">
        {usd ? <>Efectivo: − S/ {Number(monto).toFixed(2)} · + $ {usd}</> : 'Se descontarán soles del efectivo y se sumarán dólares.'}
      </div>
    </div>
  );
}
