import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import CapitalPorPeriodo, { sumarCapital, vistaDelRango } from './CapitalPorPeriodo';

const meses = [
  { period: '', invested: 10, recovered: 0, unsold: 10, salesIncome: 0, salesCost: 0 },
  { period: '2025-12', invested: 100, recovered: 100, unsold: 0, salesIncome: 0, salesCost: 0 },
  { period: '2026-01', invested: 200, recovered: 150, unsold: 50, salesIncome: 130, salesCost: 100 },
  { period: '2026-02', invested: 400, recovered: 100, unsold: 300, salesIncome: 200, salesCost: 150 },
];

test('sin período muestra el total y permite ver por año y por mes', () => {
  render(<CapitalPorPeriodo meses={meses} />);
  expect(screen.getByText(/De los S\/\s710\.00 que pagaste por todos/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Por año' }));
  expect(screen.getByLabelText('Año del capital')).toHaveValue('2026');
  expect(screen.getByText(/De los S\/\s600\.00/)).toBeInTheDocument();
  expect(screen.getByText(/S\/\s250\.00 \(42%\)/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Por mes' }));
  expect(screen.getByLabelText('Mes del capital')).toHaveValue('2026-02');
  expect(screen.getByText(/S\/\s100\.00 \(25%\)/)).toBeInTheDocument();
  expect(screen.getByText(/más de lo que recuperaste/)).toHaveTextContent(/250\.00/);
  fireEvent.change(screen.getByLabelText('Mes del capital'), { target: { value: '2026-01' } });
  expect(screen.getByText(/S\/\s150\.00 \(75%\)/)).toBeInTheDocument();
});

test('sigue el período de la página y tolera un mes sin movimientos', () => {
  const { rerender } = render(<CapitalPorPeriodo meses={meses} from="2026-01-01" to="2026-01-31" />);
  expect(screen.getByLabelText('Mes del capital')).toHaveValue('2026-01');
  rerender(<CapitalPorPeriodo meses={meses} from="2026-03-01" to="2026-03-31" />);
  expect(screen.getByText(/No compraste productos en/)).toBeInTheDocument();
  expect(vistaDelRango('2026-01-01', '2026-12-31')).toEqual({ vista: 'anio', periodo: '2026' });
});

test('un costo faltante deja el total sin dato', () => {
  expect(sumarCapital([meses[1], { ...meses[2], invested: null }]).invested).toBeNull();
});
