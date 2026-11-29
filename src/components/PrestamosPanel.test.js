import { fireEvent, render, screen } from '@testing-library/react';
import PrestamosPanel from './PrestamosPanel';

const loan = (id, name) => ({
  id, name, principal: 500, tea: 12, currency: 'PEN', months: 1,
  day: 28, upcoming: [], payments: [],
});

afterEach(() => localStorage.clear());

test('conserva el orden elegido al volver a Gastos y añade las tarjetas nuevas al final', () => {
  const first = loan(1, 'Banco A');
  const second = loan(2, 'Banco B');
  const third = loan(3, 'Banco C');
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Mostrar préstamos' }));
  const names = () => screen.getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent);

  const { unmount } = render(<PrestamosPanel userId={17} loans={[first, second]} />);
  open();
  expect(names()).toEqual(['Banco A', 'Banco B']);
  fireEvent.click(screen.getByRole('button', { name: 'Mover Banco B a la posición anterior' }));
  expect(names()).toEqual(['Banco B', 'Banco A']);
  expect(screen.getByRole('button', { name: 'Mover Banco B a la posición anterior' })).toBeDisabled();
  unmount();

  render(<PrestamosPanel userId={17} loans={[third, first, second]} />);
  open();
  expect(names()).toEqual(['Banco B', 'Banco A', 'Banco C']);
  fireEvent.click(screen.getByRole('button', { name: 'Mover Banco B a la posición siguiente' }));
  expect(names()).toEqual(['Banco A', 'Banco B', 'Banco C']);
});
