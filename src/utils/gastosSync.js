import { recargarAlEstarVisible } from './vistaActiva';

export const GASTOS_CHANGED_EVENT = 'gastos:changed';
const GASTOS_CHANGED_KEY = 'gastos:lastChanged';

const clearGastosCaches = () => {
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith('gastos-panel-cache:'))
      .forEach((key) => localStorage.removeItem(key));
  } catch {}
};

export const notifyGastosChanged = (detail = {}) => {
  clearGastosCaches();
  const payload = { ...detail, timestamp: Date.now() };
  try {
    localStorage.setItem(GASTOS_CHANGED_KEY, JSON.stringify(payload));
  } catch {}
  window.dispatchEvent(new CustomEvent(GASTOS_CHANGED_EVENT, { detail: payload }));
};

// view: si esa página está oculta, la recarga espera a que se vuelva a abrir.
export const subscribeGastosChanges = (handler, view) => {
  let timer = null;
  const avisar = recargarAlEstarVisible(view, () => handler());
  const schedule = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(view ? avisar : () => handler(), 60);
  };
  const onStorage = (event) => {
    if (event.key === GASTOS_CHANGED_KEY) schedule();
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') schedule();
  };

  window.addEventListener(GASTOS_CHANGED_EVENT, schedule);
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', schedule);
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    avisar.cancelar();
    window.clearTimeout(timer);
    window.removeEventListener(GASTOS_CHANGED_EVENT, schedule);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', schedule);
    document.removeEventListener('visibilitychange', onVisibility);
  };
};

