import { act, fireEvent, render, screen } from '@testing-library/react';
import useAccionEnCurso from './useAccionEnCurso';

function Filas({ accion }) {
  const { ejecutar, ocupado } = useAccionEnCurso();
  return ['a', 'b'].map((id) => (
    <button key={id} type="button" aria-busy={ocupado(id)} onClick={() => ejecutar(id, () => accion(id)).catch(() => {})}>{id}</button>
  ));
}
const pendiente = () => { let fin; const promesa = new Promise((resolve, reject) => { fin = { resolve, reject }; }); return { promesa, ...fin }; };

test('ignora clics repetidos y terminar una fila no libera otra', async () => {
  const tareas = { a: pendiente(), b: pendiente() };
  const accion = jest.fn((id) => tareas[id].promesa);
  render(<Filas accion={accion} />);
  const [a, b] = screen.getAllByRole('button');
  // Mismo lote: el segundo clic llega antes de volver a pintar.
  act(() => { a.click(); a.click(); });
  fireEvent.click(b);
  fireEvent.click(a);
  expect(accion.mock.calls).toEqual([['a'], ['b']]);
  expect(a).toHaveAttribute('aria-busy', 'true');
  await act(async () => { tareas.a.resolve(); });
  expect(a).toHaveAttribute('aria-busy', 'false');
  expect(b).toHaveAttribute('aria-busy', 'true');
});

test('si falla, permite reintentar', async () => {
  const primera = pendiente();
  const accion = jest.fn(() => primera.promesa);
  render(<Filas accion={accion} />);
  const [a] = screen.getAllByRole('button');
  fireEvent.click(a);
  await act(async () => { primera.reject(new Error('red')); });
  expect(a).toHaveAttribute('aria-busy', 'false');
  fireEvent.click(a);
  expect(accion).toHaveBeenCalledTimes(2);
});
