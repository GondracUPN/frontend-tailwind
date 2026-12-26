// Las páginas visitadas siguen montadas aunque estén ocultas. Un guardado no debe hacerlas
// descargar todo otra vez: se marcan pendientes y se actualizan al volver a abrirlas.
export const vistaVisible = (view) => {
  const activa = document.documentElement.dataset.activeView;
  return !view || !activa || activa === view;
};

/**
 * Devuelve `avisar()`, que ejecuta `recargar({ cambio })` si la vista está abierta o la deja
 * pendiente si está oculta. Varios avisos del mismo guardado producen una sola recarga.
 * alAbrir: recarga siempre al volver a la vista, haya o no cambios pendientes.
 */
export function recargarAlEstarVisible(view, recargar, { alAbrir = false } = {}) {
  let cambio = false;
  let enCola = false;
  let activo = true;
  // App avisa la vista activa justo después de montarla: esa carga ya la hace la propia página.
  let recienMontada = true;
  Promise.resolve().then(() => { recienMontada = false; });

  const encolar = () => {
    if (enCola) return;
    enCola = true;
    Promise.resolve().then(() => {
      enCola = false;
      if (!activo || !vistaVisible(view)) return;
      const huboCambio = cambio;
      cambio = false;
      recargar({ cambio: huboCambio });
    });
  };
  const avisar = () => { cambio = true; encolar(); };
  const alActivar = (event) => {
    if (event?.detail?.view !== view) return;
    if (cambio || (alAbrir && !recienMontada)) encolar();
  };
  window.addEventListener('app-view-activated', alActivar);
  avisar.cancelar = () => {
    activo = false;
    window.removeEventListener('app-view-activated', alActivar);
  };
  return avisar;
}
