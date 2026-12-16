import React, { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api';
import { debtCurrencySymbol } from '../utils/extraDebts';
import { notifyGastosChanged, subscribeGastosChanges } from '../utils/gastosSync';

const money = (cents, currency) => `${debtCurrencySymbol(currency)} ${(Number(cents || 0) / 100).toFixed(2)}`;
const itemName = (row) => (row.tipo === 'prestamo' ? 'préstamo' : 'deuda');
const itemTitle = (row) => (row.tipo === 'prestamo' ? `Préstamo${row.persona ? ` a ${row.persona}` : ''}` : 'Deuda');
const remaining = (expiresAt, now) => {
  const minutes = Math.max(1, Math.ceil((new Date(expiresAt).getTime() - now) / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

/** Deudas manuales y préstamos borrados hace menos de 24 h. El admin las ve separadas por usuario. */
export default function DeudasEliminadas({ isAdmin }) {
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [restoringId, setRestoringId] = useState(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const data = await api.get('/gastos/deudas/eliminadas');
      if (request !== requestRef.current) return;
      setRows(Array.isArray(data) ? data : []);
      setNow(Date.now());
      setError('');
    } catch {
      if (request === requestRef.current) setError('No se pudieron cargar las deudas y préstamos eliminados.');
    } finally {
      if (request === requestRef.current) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
    const onView = (event) => { if (event?.detail?.view === 'servicios') load(); };
    window.addEventListener('app-view-activated', onView);
    const unsubscribe = subscribeGastosChanges(load);
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      requestRef.current += 1;
      window.removeEventListener('app-view-activated', onView);
      unsubscribe?.();
      clearInterval(timer);
    };
  }, [load]);

  const restore = async (row) => {
    setRestoringId(row.id);
    setError('');
    try {
      await api.post(`/gastos/deudas/${row.id}/restaurar`, {});
      setRows((current) => current.filter((item) => item.id !== row.id));
      notifyGastosChanged({ action: 'extra-debts', userId: row.userId });
    } catch (err) {
      if (err?.status === 404) {
        setRows((current) => current.filter((item) => item.id !== row.id));
        setError(`${row.tipo === 'prestamo' ? 'Este préstamo' : 'Esta deuda'} ya no se puede restaurar.`);
      } else setError(`No se pudo restaurar ${row.tipo === 'prestamo' ? 'el préstamo' : 'la deuda'}.`);
    } finally {
      setRestoringId(null);
    }
  };

  const groups = new Map();
  for (const row of rows) {
    if (new Date(row.expiraAt).getTime() <= now) continue;
    if (!groups.has(row.userId)) groups.set(row.userId, []);
    groups.get(row.userId).push(row);
  }

  return (
    <section aria-label="Deudas y préstamos eliminados" className="rounded-2xl border border-gray-200 bg-white p-4">
      <h2 className="text-xl font-semibold">Deudas y préstamos eliminados</h2>
      <p className="mb-3 text-sm text-gray-600">Puedes restaurarlos durante 24 horas. Después se borran para siempre.</p>
      {error && <p role="alert" className="mb-2 text-sm text-red-600">{error}</p>}
      {!loaded ? <p className="text-sm text-gray-500">Cargando...</p>
        : groups.size === 0 ? !error && <p className="text-sm text-gray-500">No hay nada para restaurar.</p>
          : [...groups].map(([userId, items]) => {
            const name = items[0].username || `Usuario #${userId}`;
            return <div key={userId} role="group" aria-label={isAdmin ? `Deudas de ${name}` : 'Mis deudas'} className="mb-3">
              {isAdmin && <h3 className="text-sm font-semibold text-gray-700">{name}</h3>}
              <ul className="text-sm">
                {items.map((row) => <li key={row.id} className="flex items-center justify-between gap-3 border-t py-2">
                  <div>
                    <p className="font-medium">{itemTitle(row)} #{row.id} · {money(row.totalCentavos, row.moneda)}</p>
                    <p className="text-xs text-gray-600">Inicio: {row.fecha} · {row.tipo === 'prestamo' ? 'Devuelto' : 'Pagado'} {money(row.pagadoCentavos, row.moneda)} · Quedan {remaining(row.expiraAt, now)}</p>
                  </div>
                  <button type="button" disabled={restoringId != null} onClick={() => restore(row)} aria-label={`Restaurar ${itemName(row)} #${row.id}`}
                    className="shrink-0 rounded border border-emerald-300 px-3 py-2 font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-60">
                    {restoringId === row.id ? 'Restaurando…' : 'Restaurar'}</button>
                </li>)}
              </ul>
            </div>;
          })}
    </section>
  );
}
