import { fireEvent, render, screen } from '@testing-library/react';
import RegimenesSunat from './RegimenesSunat';
import { getRegimenes } from '../../services/analytics';

jest.mock('../../services/analytics', () => ({ getRegimenes: jest.fn() }));

const caso = (gananciaRmt) => ({
  costoSustentado: 500, utilidadFiscal: 2000, arancel: 0, igvVentas: 450, igvImportacion: 0, igvCredito: 0, igvPorPagar: 450, saldoAFavor: 0, mejor: 'rmt',
  regimenes: [
    { id: 'rer', corresponde: false, motivos: ['En 2026 las ventas superan el límite.'], renta: 38, total: 488, ganancia: 362, adelantoMensual: null },
    { id: 'rmt', corresponde: true, motivos: [], renta: 200, total: 650, ganancia: gananciaRmt, adelantoMensual: 25 },
    { id: 'general', corresponde: true, motivos: [], renta: 590, total: 1040, ganancia: -190, adelantoMensual: 38 },
  ],
});

test('compara los regímenes y cambia entre lo declarado y lo pagado', async () => {
  getRegimenes.mockResolvedValue({
    ventas: 2950, gananciaBruta: 850, ventasSinCosto: 0, uit: [{ anio: '2026', valor: 5500, estimada: false }],
    nuevoRus: { corresponde: false, superaLimite: true }, escenarios: { declarado: caso(-200), completo: caso(288) },
  });
  render(<RegimenesSunat from="2026-03-01" to="2026-03-31" vendedor="Gonzalo" periodo="mar 2026" />);
  expect(await screen.findByText(/y perderías S\/\s?200/)).toBeInTheDocument();
  expect(getRegimenes).toHaveBeenCalledWith({ from: '2026-03-01', to: '2026-03-31', vendedor: 'Gonzalo' });
  expect(screen.getByText(/No te corresponde\. En 2026/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Declarando lo que pagaste' }));
  expect(screen.getByText(/y te quedarían S\/\s?288/)).toBeInTheDocument();
});
