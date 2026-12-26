import { recargarAlEstarVisible } from './vistaActiva';

const abrir = (view) => {
  document.documentElement.dataset.activeView = view;
  window.dispatchEvent(new CustomEvent('app-view-activated', { detail: { view } }));
};
const espera = async () => { await Promise.resolve(); await Promise.resolve(); };
let avisar;
afterEach(() => { avisar?.cancelar(); delete document.documentElement.dataset.activeView; });

test('varios avisos del mismo guardado recargan una sola vez la vista abierta', async () => {
  const recargar = jest.fn();
  avisar = recargarAlEstarVisible('productos', recargar);
  abrir('productos');
  avisar(); avisar(); avisar();
  await espera();
  expect(recargar).toHaveBeenCalledTimes(1);
  expect(recargar).toHaveBeenCalledWith({ cambio: true });
});

test('una vista oculta no recarga hasta que se abre, y solo si hubo cambios', async () => {
  const recargar = jest.fn();
  avisar = recargarAlEstarVisible('productos', recargar);
  abrir('gastos');
  avisar(); avisar();
  await espera();
  expect(recargar).not.toHaveBeenCalled();
  abrir('productos');
  await espera();
  expect(recargar).toHaveBeenCalledTimes(1);
  abrir('gastos'); abrir('productos');
  await espera();
  expect(recargar).toHaveBeenCalledTimes(1);
});

test('alAbrir recarga en cada apertura salvo la del propio montaje', async () => {
  const recargar = jest.fn();
  avisar = recargarAlEstarVisible('analisis', recargar, { alAbrir: true });
  abrir('analisis');
  await espera();
  expect(recargar).not.toHaveBeenCalled();
  abrir('gastos'); abrir('analisis');
  await espera();
  expect(recargar).toHaveBeenCalledTimes(1);
  expect(recargar).toHaveBeenCalledWith({ cambio: false });
});

test('al desmontar deja de recargar', async () => {
  const recargar = jest.fn();
  avisar = recargarAlEstarVisible('productos', recargar);
  avisar();
  avisar.cancelar();
  await espera();
  expect(recargar).not.toHaveBeenCalled();
});
