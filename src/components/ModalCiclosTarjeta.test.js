import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import api from '../api';
import ModalCiclosTarjeta, { buildAllocatedCycles } from './ModalCiclosTarjeta';

describe('ModalCiclosTarjeta', () => {
  it('calcula cargos y pagos a partir del registro aunque el ciclo conserve importes antiguos de un PDF', () => {
    const card = 'bcp_amex';
    const statement = { from: '2026-10-23', to: '2026-11-22', due: '2026-12-21', billedPen: 1015.33, billedUsd: 888.12 };
    const creditRows = [
      { id: 1, metodoPago: 'credito', tarjeta: card, concepto: 'inversion', fecha: '2026-10-15', moneda: 'USD', monto: '282.95' },
      { id: 2, metodoPago: 'credito', tarjeta: card, concepto: 'inversion', fecha: '2026-11-05', moneda: 'USD', monto: '500.00' },
      { id: 3, metodoPago: 'credito', tarjeta: card, concepto: 'inversion', fecha: '2026-11-21', moneda: 'USD', monto: '600.00', cicloOverride: '2027-01' },
    ];
    const payment = { metodoPago: 'debito', concepto: 'pago_tarjeta', tarjetaPago: card };
    const rows = [...creditRows,
      { ...payment, fecha: '2026-11-20', moneda: 'USD', monto: '282.95' },
      { ...payment, fecha: '2026-11-24', moneda: 'PEN', monto: '2119.53', montoUsdAplicado: '606.10', tasaUsdPen: '3.4970' },
      { ...payment, fecha: '2026-11-27', moneda: 'USD', monto: '282.02' },
      { ...payment, fecha: '2026-11-27', moneda: 'PEN', monto: '1015.33', pagoObjetivo: 'PEN' },
    ];
    const cycles = buildAllocatedCycles({
      rows, creditRows, cardKeys: [card], selectedYear: 2026, selectedMonth: 12, billingByCard: { [card]: { '2026-12': statement } },
    });
    expect(cycles.get(`${card}:2026-12`)).toMatchObject({
      totals: { pen: 0, usd: 500 }, paidPenAmount: 0, paidUsdAmount: 500, pendingPen: 0,
    });
    expect(cycles.get(`${card}:2026-11`).paidUsdAmount).toBe(282.95);
    expect(cycles.get(`${card}:2027-01`).pendingUsdAmount).toBe(211.88);
  });

  describe('saldo sin pagar', () => {
    const credit = { metodoPago: 'credito', moneda: 'PEN', tarjeta: 'interbank', concepto: 'gusto' };
    const payment = { metodoPago: 'debito', concepto: 'pago_tarjeta', tarjetaPago: 'interbank', moneda: 'PEN', pagoObjetivo: 'PEN' };
    // Ciclos de Interbank: noviembre vence el 20/11, diciembre el 21/12 y enero el 20/01.
    const purchases = [
      { ...credit, id: 1, fecha: '2026-10-05', monto: '100.00' },
      { ...credit, id: 2, fecha: '2026-11-05', monto: '50.00' },
    ];
    const build = (today, extra = []) => {
      const rows = [...purchases, ...extra];
      return buildAllocatedCycles({
        rows, creditRows: rows.filter((row) => row.metodoPago === 'credito'), cardKeys: ['interbank'],
        selectedYear: 2026, selectedMonth: 12, today,
      });
    };
    const pay98 = { ...payment, id: 9, fecha: '2026-11-18', monto: '98.00' };

    it('reclasifica los cuatro adelantos de Amex sin cambiar el total ni duplicar pagos', async () => {
      const card = 'bcp_amex';
      const cards = [{ tipo: card, billingCycles: { '2026-09': { from: '2026-07-24', to: '2026-08-23', due: '2026-09-21' } } }];
      const rows = [{ ...credit, tarjeta: card, id: 100, fecha: '2026-08-10', moneda: 'USD', monto: 14177.63 },
        ...[1, 1500, 600, 1300, 700, 700].map((monto, i) => ({ ...payment, id: i + 1, tarjetaPago: card,
          moneda: 'USD', pagoObjetivo: 'USD', monto, fecha: '2026-08-' + [19, 20, 22, 23, 23, 23][i] }))];
      const patch = jest.spyOn(api, 'patch').mockImplementation((path, { accion, ciclo }) =>
        Promise.resolve({ ...rows[Number(path.split('/')[2])], ajustePago: { tipos: { [ciclo]: accion } } }));
      const update = row => { rows[row.id] = row; };
      const panel = () => <ModalCiclosTarjeta cards={cards} rows={[...rows]} onRowUpdated={update} />;
      try {
        const { rerender } = render(panel());
        fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-09' } });
        fireEvent.click(screen.getByRole('button', { name: 'BCP Amex' }));
        fireEvent.click(screen.getByRole('button', { name: 'Pagos' }));
        expect(screen.getByText('Total − adelanto: $ 9376.63')).toBeInTheDocument();
        screen.getAllByRole('checkbox').slice(2).forEach(box => fireEvent.click(box));
        fireEvent.click(screen.getByRole('button', { name: 'Marcar como normal' }));
        await screen.findByText('Pagos actualizados.');
        expect(patch).toHaveBeenCalledTimes(4);
        rerender(panel());
        expect(screen.getByText('Total − adelanto: $ 12676.63')).toBeInTheDocument();
        expect(screen.getByText('Total a pagar: $ 14177.63')).toBeInTheDocument();
        expect(screen.getAllByText('Anticipado')).toHaveLength(2);
        expect(screen.queryByText('Normal')).not.toBeInTheDocument();
        fireEvent.click(screen.getAllByRole('checkbox')[2]);
        expect(screen.getByRole('button', { name: 'Restaurar según fecha' })).toBeEnabled();
      } finally {
        patch.mockRestore();
      }
    });

    it('mueve un pago completo y conserva la fecha original', () => {
      const cycles = build(null, [{ ...pay98, ajustePago: { ciclo: '2026-12' } }]);
      expect(cycles.get('interbank:2026-11')).toMatchObject({ paidPenAmount: 0, paymentItems: [] });
      expect(cycles.get('interbank:2026-12').paidPenAmount).toBe(98);
      const expired = build(new Date(2026, 11, 1), [{ ...pay98, ajustePago: { ciclo: '2026-12' } }]);
      expect(expired.get('interbank:2026-12').pendingPenAmount).toBe(52);
      expect(cycles.get('interbank:2026-12').paymentItems).toMatchObject([
        { id: 9, monto: 98, fecha: '2026-11-18', advance: true },
      ]);
    });

    it('lista pagos de la tarjeta desde el día siguiente al cierre hasta el vencimiento inclusive', () => {
      const rows = [...purchases,
        { ...payment, id: 3, fecha: '2026-09-25', monto: '11' },
        { ...payment, id: 4, fecha: '2026-09-26', monto: '12' },
        { ...payment, id: 5, fecha: '2026-10-20', monto: '34', pagoObjetivo: 'USD', montoUsdAplicado: '10' },
        { ...payment, id: 6, fecha: '2026-10-21', monto: '13' },
        { ...payment, id: 7, fecha: '2026-10-19', monto: '14', tarjetaPago: 'io' },
        pay98,
      ];
      render(<ModalCiclosTarjeta rows={rows} />);
      fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-10' } });
      fireEvent.click(screen.getByRole('button', { name: 'Interbank' }));
      expect(screen.getByRole('button', { name: 'Gastos' })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(screen.getByRole('button', { name: 'Pagos' }));
      expect(screen.getByText('2026-09-26 al 2026-10-20')).toBeInTheDocument();
      expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
        '2026-09-26S/ 12.00', '2026-10-20$ 10.00Pagado con S/ 34.00',
      ]);
      expect(screen.getByRole('button', { name: 'Mover al ciclo siguiente' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Ver ciclo siguiente' }));
      expect(screen.getByText('2026-11-18')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Gastos' }));
      expect(screen.getByText('2026-10-05')).toBeInTheDocument();
    });

    it('recorre meses sin pagos entre los extremos de Gastos solo en la vista de Pagos', () => {
      const january = { ...credit, id: 3, fecha: '2026-12-05', monto: '50' };
      render(<ModalCiclosTarjeta rows={[purchases[0], pay98, january]} />);
      fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-11' } });
      fireEvent.click(screen.getByRole('button', { name: 'Interbank' }));
      fireEvent.click(screen.getByRole('button', { name: 'Pagos' }));
      const arrow = (direction) => screen.getByRole('button', { name: 'Ver ciclo ' + direction });
      expect(arrow('anterior')).toBeDisabled();
      fireEvent.click(arrow('siguiente'));
      expect(screen.getByText('Pago de Diciembre 2026')).toBeInTheDocument();
      expect(screen.getByText('No hay pagos en este periodo.')).toBeInTheDocument();
      fireEvent.click(arrow('siguiente'));
      expect(screen.getByText('Pago de Enero 2027')).toBeInTheDocument();
      expect(arrow('siguiente')).toBeDisabled();
      fireEvent.click(arrow('anterior'));
      expect(screen.getByText('Pago de Diciembre 2026')).toBeInTheDocument();
      fireEvent.click(arrow('anterior'));
      fireEvent.click(screen.getByRole('button', { name: 'Gastos' }));
      fireEvent.click(screen.getByRole('button', { name: 'Ver ciclo siguiente con gastos' }));
      expect(screen.getByText('Pago de Enero 2027')).toBeInTheDocument();
    });

    it('compara pagos y deuda por moneda al vencer, con saldo anterior y sin descontar pagos tardíos', () => {
      jest.useFakeTimers('modern');
      try {
        jest.setSystemTime(new Date(2026, 11, 28));
        const rows = [...purchases, pay98,
          { ...credit, id: 3, fecha: '2026-11-06', moneda: 'USD', monto: '10' },
          { ...payment, id: 4, fecha: '2026-12-01', monto: '40' },
          { ...payment, id: 5, fecha: '2026-12-21', monto: '34', pagoObjetivo: 'USD', montoUsdAplicado: '10' },
          { ...payment, id: 6, fecha: '2026-12-22', monto: '12' },
        ];
        render(<ModalCiclosTarjeta rows={rows} />);
        fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-12' } });
        fireEvent.click(screen.getByRole('button', { name: 'Interbank' }));
        expect(screen.queryByText(/Total a pagar/)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Pagos' }));
        expect(screen.getByText('Total a pagar: S/ 52.00')).toBeInTheDocument();
        expect(screen.getByText('Faltaba al vencer: S/ 12.00')).toBeInTheDocument();
        expect(screen.getByText('Por pagar: S/ 0.00')).toHaveClass('text-emerald-700');
        expect(screen.getByText('2026-12-22')).toBeInTheDocument();
        expect(screen.getByText('Total a pagar: $ 10.00')).toBeInTheDocument();
        expect(screen.getByText('Faltaba al vencer: $ 0.00')).toHaveClass('text-emerald-700');
      } finally {
        jest.useRealTimers();
      }
    });

    it('actualiza Pagos abierto al registrar, editar o quitar un abono fuera del periodo', () => {
      const late = { ...payment, id: 10, fecha: '2026-11-23', monto: '2.00' };
      const panel = (extra) => <ModalCiclosTarjeta rows={[...purchases, pay98, ...extra]} />;
      const { rerender } = render(panel([]));
      fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-11' } });
      fireEvent.click(screen.getByRole('button', { name: 'Interbank' }));
      fireEvent.click(screen.getByRole('button', { name: 'Pagos' }));
      expect(screen.getAllByRole('listitem')).toHaveLength(1);
      rerender(panel([late]));
      expect(screen.getAllByRole('listitem')).toHaveLength(2);
      expect(screen.getByText('Después del vencimiento')).toBeInTheDocument();
      expect(screen.getByText('S/ 100.00')).toBeInTheDocument();
      expect(screen.getByText('Por pagar: S/ 0.00')).toBeInTheDocument();
      rerender(panel([{ ...late, monto: '1.00' }]));
      expect(screen.getByText('Por pagar: S/ 1.00')).toBeInTheDocument();
      rerender(panel([]));
      expect(screen.queryByText('2026-11-23')).toBeNull();
    });

    it('muestra solo la parte anticipada aplicada al siguiente ciclo sin descontarla dos veces', () => {
      const advance = { ...payment, id: 10, fecha: '2026-11-19', monto: '22.00' };
      render(<ModalCiclosTarjeta rows={[...purchases, pay98, advance]} />);
      fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-12' } });
      fireEvent.click(screen.getByRole('button', { name: 'Interbank' }));
      fireEvent.click(screen.getByRole('button', { name: 'Pagos' }));
      expect(screen.getByText('Anticipado')).toBeInTheDocument();
      expect(screen.getByText('Del pago de S/ 22.00')).toBeInTheDocument();
      expect(screen.getByText('Total a pagar: S/ 50.00')).toBeInTheDocument();
      expect(screen.getByText('Total − adelanto: S/ 30.00')).toBeInTheDocument();
      expect(screen.getByText(/^(Por pagar|Faltaba al vencer): S\/ 30.00$/)).toBeInTheDocument();
    });

    it('descuenta solo los anticipos de cada moneda antes de los pagos del periodo', () => {
      const usd = { ...payment, moneda: 'USD', pagoObjetivo: 'USD' };
      const rows = [
        purchases[1],
        { ...credit, id: 3, fecha: '2026-11-06', moneda: 'USD', monto: '100' },
        { ...usd, id: 4, fecha: '2026-11-12', monto: '15.60' },
        { ...usd, id: 5, fecha: '2026-11-24', monto: '4.40' },
        { ...usd, id: 6, fecha: '2026-12-02', monto: '30' },
        { ...payment, id: 7, fecha: '2026-12-03', monto: '10' },
      ];
      render(<ModalCiclosTarjeta rows={rows} />);
      fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-12' } });
      fireEvent.click(screen.getByRole('button', { name: 'Interbank' }));
      expect(screen.queryByText(/Total − adelanto/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Pagos' }));
      expect(screen.getByText('Total a pagar: $ 100.00')).toBeInTheDocument();
      expect(screen.getByText('Total − adelanto: $ 80.00')).toBeInTheDocument();
      expect(screen.getByText('Total − adelanto: S/ 50.00')).toBeInTheDocument();
      expect(screen.getByText(/^(Por pagar|Faltaba al vencer): \$ 50.00$/)).toBeInTheDocument();
    });

    it('incluye la deuda anterior al repartir un pago tardío sin repetir el abono en el mismo ciclo', () => {
      const cycles = build(new Date(2026, 11, 27), [pay98, { ...payment, id: 10, fecha: '2026-12-26', monto: '60' }]);
      expect(cycles.get('interbank:2026-11').paymentItems).toMatchObject([{ monto: 98 }, { monto: 2, timing: 'late' }]);
      expect(cycles.get('interbank:2026-12').paymentItems).toMatchObject([{ monto: 52, timing: 'late' }]);
    });

    it('usa fechas editadas y muestra pagos aunque el ciclo no tenga consumos', () => {
      const cycles = buildAllocatedCycles({
        rows: [{ ...payment, id: 1, fecha: '2026-10-23', monto: '800' }], creditRows: [],
        cardKeys: ['interbank'], selectedYear: 2026, selectedMonth: 10,
        billingByCard: { interbank: { '2026-10': { from: '2026-08-27', to: '2026-09-25', due: '2026-10-23' } } },
      });
      expect(cycles.get('interbank:2026-10').paymentItems).toMatchObject([{ id: 1, monto: 800 }]);
    });

    it('pasa al ciclo siguiente solo cuando ya venció', () => {
      const dueDay = build(new Date(2026, 10, 20, 18), [pay98]);
      expect(dueDay.get('interbank:2026-11').pendingPenAmount).toBe(2);
      expect(dueDay.get('interbank:2026-12').pendingPenAmount).toBe(50);

      const after = build(new Date(2026, 10, 21), [pay98]);
      expect(after.get('interbank:2026-11')).toMatchObject({ pendingPen: 0, paidPen: 98 });
      expect(after.get('interbank:2026-12')).toMatchObject({ pendingPen: 52, usedPen: 50, carriedIn: { pen: 2, usd: 0 } });
    });

    it('marca en rojo el importe vencido y conserva el saldo anterior en el siguiente mes', () => {
      jest.useFakeTimers('modern');
      try {
        jest.setSystemTime(new Date(2026, 10, 21));
        const dollars = { ...credit, id: 3, fecha: '2026-10-05', moneda: 'USD', monto: '10.00' };
        render(<ModalCiclosTarjeta rows={[...purchases, pay98, dollars]} />);
        fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-11' } });
        const cardRow = () => within(screen.getByRole('button', { name: 'Interbank' }).closest('tr'));
        expect(within(screen.getByText('Por pagar', { selector: 'div' }).parentElement).getByText('S/ 39.00')).toHaveClass('text-red-600');
        expect(cardRow().getByText('S/ 39.00')).toHaveClass('text-red-600');
        expect(cardRow().getByText('$ 10.00 | S/ 2.00')).toHaveClass('text-red-600');
        expect(screen.queryByText(/Pendiente trasladado/)).toBeNull();
        fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-12' } });
        expect(cardRow().getByText('S/ 89.00')).not.toHaveClass('text-red-600');
        expect(cardRow().getByText('Saldo anterior: $ 10.00 | S/ 2.00')).toBeInTheDocument();
      } finally {
        jest.useRealTimers();
      }
    });

    it('se acumula por moneda hasta el primer ciclo que no ha vencido', () => {
      const cycles = build(new Date(2026, 11, 27), [pay98, { ...credit, id: 3, fecha: '2026-11-06', moneda: 'USD', monto: '10.00' }]);
      expect(cycles.get('interbank:2026-12')).toMatchObject({ pendingPen: 0, carriedOut: { pen: 52, usd: 10 } });
      expect(cycles.get('interbank:2027-01')).toMatchObject({ pendingPenAmount: 52, pendingUsdAmount: 10, carriedIn: { pen: 52, usd: 10 } });
      expect(cycles.get('interbank:2027-02').pendingPen).toBe(0);
    });

    it('desaparece cuando un pago posterior lo cubre', () => {
      const cycles = build(new Date(2026, 11, 27), [pay98, { ...payment, id: 10, fecha: '2026-12-15', monto: '52.00' }]);
      ['2026-11', '2026-12', '2027-01'].forEach((ym) => {
        expect(cycles.get(`interbank:${ym}`).pendingPen).toBe(0);
        expect(cycles.get(`interbank:${ym}`).carriedIn).toBeUndefined();
        expect(cycles.get(`interbank:${ym}`).carriedOut).toBeUndefined();
      });
    });
  });

  it('descuenta un reembolso en soles de IO y conserva el excedente para el siguiente ciclo', () => {
    const card = 'io';
    const credit = { metodoPago: 'credito', moneda: 'PEN', tarjeta: card };
    const rows = [
      { ...credit, id: 1, concepto: 'gusto', fecha: '2026-03-01', monto: '30.00' },
      { ...credit, id: 2, concepto: 'ingreso', fecha: '2026-03-02', monto: '50.00', notas: '__REFUND__:2:13' },
      { ...credit, id: 3, concepto: 'gusto', fecha: '2026-03-27', monto: '40.00' },
    ];
    const cycles = buildAllocatedCycles({ rows, creditRows: rows, cardKeys: [card], selectedYear: 2026, selectedMonth: 4 });
    expect(cycles.get('io:2026-04')).toMatchObject({ totals: { pen: -20, usd: 0 }, pendingPenAmount: 0, paidPenAmount: 0 });
    expect(cycles.get('io:2026-05')).toMatchObject({ totals: { pen: 40, usd: 0 }, pendingPenAmount: 20, paidPenAmount: 0 });
  });

  it('permite editar inicio, cierre y vencimiento del mes de una tarjeta', async () => {
    const onStatementSaved = jest.fn();
    const response = { id: 7, billingCycles: {} };
    const patch = jest.spyOn(api, 'patch').mockResolvedValue(response);
    try {
      render(<ModalCiclosTarjeta cards={[{ id: 7, tipo: 'bcp_amex' }]} onStatementSaved={onStatementSaved} />);
      fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-12' } });
      expect(screen.getByText('21 dic .2026')).toHaveAttribute('datetime', '2026-12-21');
      fireEvent.click(screen.getByRole('button', { name: 'Editar fechas' }));
      fireEvent.change(screen.getByLabelText('Inicio'), { target: { value: '2026-10-23' } });
      fireEvent.change(screen.getByLabelText('Cierre'), { target: { value: '2026-11-22' } });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar fechas' }));
      await waitFor(() => expect(onStatementSaved).toHaveBeenCalledWith(response));
      expect(patch).toHaveBeenCalledWith('/cards/7/billing-cycles/2026-12', {
        from: '2026-10-23', to: '2026-11-22', due: '2026-12-21',
      });
    } finally {
      patch.mockRestore();
    }
  });

  it('resta las devoluciones de reclamos Amex registradas como ingresos positivos', () => {
    const card = 'bcp_amex';
    const credit = { metodoPago: 'credito', moneda: 'USD', tarjeta: card };
    const refunds = ['606.99', '460.00', '204.99', '320.00'].map((monto, index) => ({
      ...credit,
      id: index + 2,
      concepto: 'ingreso',
      monto,
      fecha: '2026-11-10',
      notas: `__REFUND__:2:${index + 13}`,
    }));
    const creditRows = [
      { ...credit, id: 1, concepto: 'inversion', monto: '2783.04', fecha: '2026-11-04' },
      ...refunds,
    ];
    const rows = [
      ...creditRows,
      { id: 6, concepto: 'pago_tarjeta', metodoPago: 'debito', tarjetaPago: card, moneda: 'USD', monto: '1189.43', fecha: '2026-11-27' },
    ];
    const cycles = buildAllocatedCycles({ rows, creditRows, cardKeys: [card], selectedYear: 2026, selectedMonth: 12 });
    const december = cycles.get(`${card}:2026-12`);

    expect(december.totals.usd).toBe(1191.06);
    expect(december.paidUsdAmount).toBe(1189.43);
    expect(december.pendingUsdAmount).toBe(1.63);
    expect(december.items.slice(1).map(({ monto }) => monto)).toEqual([-606.99, -460, -204.99, -320]);
    expect(refunds[0].monto).toBe('606.99');
  });

  it('aplica la devolucion al ciclo correspondiente a su propia fecha', () => {
    const rows = [
      {
        id: 1,
        concepto: 'gusto',
        metodoPago: 'credito',
        moneda: 'USD',
        monto: '100.00',
        fecha: '2026-01-30',
        tarjeta: 'bcp_visa',
      },
      {
        id: 2,
        concepto: 'gusto',
        metodoPago: 'credito',
        moneda: 'USD',
        monto: '80.00',
        fecha: '2026-03-01',
        tarjeta: 'bcp_visa',
      },
      {
        id: 3, notas: 'DEVOLUCIÓN DE COMPRA',
        concepto: 'cashback',
        metodoPago: 'credito',
        moneda: 'USD',
        monto: '-30.00',
        fecha: '2026-03-10',
        tarjeta: 'bcp_visa',
      },
    ];

    const cycles = buildAllocatedCycles({
      rows,
      creditRows: rows,
      cardKeys: ['bcp_visa'],
      selectedYear: 2026,
      selectedMonth: 4,
    });
    const previousCycle = cycles.get('bcp_visa:2026-03');
    const refundCycle = cycles.get('bcp_visa:2026-04');

    // El ciclo de abril abarca 2026-02-26 a 2026-03-25: 80 - 30 = USD 50.
    expect(refundCycle.totals.usd).toBe(50);
    expect(refundCycle.usedPen).toBe(296);
    expect(refundCycle.charges.usd).toBe(80);
    expect(refundCycle.refunds.usd).toBe(30);
    expect(refundCycle.pendingUsdAmount).toBe(50);
    // La devolucion cuenta como movimiento del ciclo, junto con el consumo.
    expect(refundCycle.items).toHaveLength(2);
    // No aparece como pago: el ciclo no tiene pagos de tarjeta registrados.
    expect(refundCycle.paidUsdAmount).toBe(0);
    // El consumo del ciclo anterior conserva toda su deuda.
    expect(previousCycle.totals.usd).toBe(100);
    expect(previousCycle.pendingUsdAmount).toBe(100);
  });

  it('muestra el cashback de IO como pago a la deuda pendiente', () => {
    const rows = [
      {
        id: 1,
        concepto: 'gusto',
        metodoPago: 'credito',
        moneda: 'USD',
        monto: '100.00',
        fecha: '2026-01-27',
        tarjeta: 'io',
      },
      {
        id: 2,
        concepto: 'cashback',
        metodoPago: 'credito',
        moneda: 'USD',
        monto: '-30.00',
        fecha: '2026-03-01',
        tarjeta: 'io',
      },
    ];

    const cycles = buildAllocatedCycles({
      rows,
      creditRows: rows,
      cardKeys: ['io'],
      selectedYear: 2026,
      selectedMonth: 4,
    });
    const previousCycle = cycles.get('io:2026-03');
    const dateCycle = cycles.get('io:2026-04');

    expect(previousCycle.totals.usd).toBe(100);
    expect(previousCycle.paidUsdAmount).toBe(30);
    expect(previousCycle.refunds.usd).toBe(0);
    expect(previousCycle.paymentItems).toMatchObject([{ id: 2, monto: 30, cashback: true }]);
    expect(previousCycle.pendingUsdAmount).toBe(70);
    expect(dateCycle.totals.usd).toBe(0);
    expect(dateCycle.items).toHaveLength(0);
  });

  it('permite llevar el cashback al ciclo siguiente, incluso en IO', () => {
    const cashback = { id: 3, concepto: 'cashback', metodoPago: 'credito', moneda: 'USD', monto: '-30.00', fecha: '2026-03-01', tarjeta: 'io', cicloOverride: '2026-05' };
    const rows = [
      { id: 1, concepto: 'gusto', metodoPago: 'credito', moneda: 'USD', monto: '100.00', fecha: '2026-03-01', tarjeta: 'io' },
      { id: 2, concepto: 'gusto', metodoPago: 'credito', moneda: 'USD', monto: '80.00', fecha: '2026-03-27', tarjeta: 'io' },
      cashback,
    ];
    const cycles = buildAllocatedCycles({ rows, creditRows: rows, cardKeys: ['io'], selectedYear: 2026, selectedMonth: 5 });
    expect(cycles.get('io:2026-04').totals.usd).toBe(100);
    expect(cycles.get('io:2026-05')).toMatchObject({ totals: { usd: 80 }, paidUsdAmount: 30 });
    expect(cycles.get('io:2026-05').paymentItems).toMatchObject([{ id: cashback.id, monto: 30 }]);
  });

  it('descuenta un cashback BCP en el mes de pago elegido', () => {
    const rows = [
      { id: 1, concepto: 'gusto', metodoPago: 'credito', moneda: 'PEN', monto: '100.00', fecha: '2026-03-01', tarjeta: 'bcp_visa' },
      { id: 2, concepto: 'gusto', metodoPago: 'credito', moneda: 'PEN', monto: '80.00', fecha: '2026-03-26', tarjeta: 'bcp_visa' },
      { id: 3, concepto: 'cashback', metodoPago: 'credito', moneda: 'PEN', monto: '-30.00', fecha: '2026-03-10', tarjeta: 'bcp_visa', cicloOverride: '2026-05' },
    ];
    const cycles = buildAllocatedCycles({ rows, creditRows: rows, cardKeys: ['bcp_visa'], selectedYear: 2026, selectedMonth: 5 });
    expect(cycles.get('bcp_visa:2026-04').totals.pen).toBe(100);
    expect(cycles.get('bcp_visa:2026-05')).toMatchObject({ totals: { pen: 80 }, paidPenAmount: 30, pendingPenAmount: 50 });
  });

  it('muestra en julio las compras entre el cierre de Amex y el inicio editado sin duplicar ni cambiar asignaciones', () => {
    const card = 'bcp_amex';
    const billingCycles = { '2026-07': { from: '2026-05-25', to: '2026-06-22', due: '2026-07-20' } };
    const purchase = { tarjeta: card, metodoPago: 'credito', concepto: 'gusto', fecha: '2026-05-23', moneda: 'PEN' };
    const rows = [
      { ...purchase, id: 1, monto: '184.11' },
      { ...purchase, id: 2, fecha: '2026-05-24', moneda: 'USD', monto: '508.37' },
      { ...purchase, id: 3, cicloOverride: '2026-06', monto: '25.00' },
      { ...purchase, id: 4, fecha: '2026-05-25', monto: '10.14' },
    ];
    const cycles = buildAllocatedCycles({ rows, creditRows: rows, cardKeys: [card], selectedYear: 2026,
      selectedMonth: 7, billingByCard: { [card]: billingCycles } });
    expect(cycles.get('bcp_amex:2026-06').totals.pen).toBe(25);
    expect(cycles.get('bcp_amex:2026-07').totals).toMatchObject({ pen: 194.25, usd: 508.37 });
    expect([...cycles.values()].flatMap((cycle) => cycle.items)).toHaveLength(4);
    render(<ModalCiclosTarjeta rows={rows} cards={[{ tipo: card, billingCycles }]} />);
    fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-07' } });
    expect(screen.getByText('Incluye movimientos fuera de periodo')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'BCP Amex' }));
    expect(screen.getAllByText('Fuera de periodo')).toHaveLength(2);
    expect(within(screen.getByText('S/ 184.11').closest('li')).getByText('Fuera de periodo')).toBeInTheDocument();
    expect(screen.getByText('2026-05-25 al 2026-06-22')).toBeInTheDocument();
  });

  it('envia una compra BCP hecha el dia de cierre a la facturacion siguiente', () => {
    const rows = [{
      id: 10,
      concepto: 'gusto',
      metodoPago: 'credito',
      moneda: 'PEN',
      monto: '120.00',
      fecha: '2026-07-24',
      tarjeta: 'bcp_visa',
    }];

    const cycles = buildAllocatedCycles({
      rows,
      creditRows: rows,
      cardKeys: ['bcp_visa'],
      selectedYear: 2026,
      selectedMonth: 9,
    });

    expect(cycles.get('bcp_visa:2026-08').totals.pen).toBe(0);
    expect(cycles.get('bcp_visa:2026-09').totals.pen).toBe(120);
  });

  it('respeta la facturacion elegida para una compra en dia limite', () => {
    const rows = [
      { id: 20, concepto: 'gusto', metodoPago: 'credito', moneda: 'PEN', monto: '50.00', fecha: '2026-08-25', tarjeta: 'interbank' },
      { id: 21, concepto: 'gusto', metodoPago: 'credito', moneda: 'PEN', monto: '70.00', fecha: '2026-08-26', tarjeta: 'interbank', cicloOverride: '2026-10' },
    ];

    const cycles = buildAllocatedCycles({
      rows,
      creditRows: rows,
      cardKeys: ['interbank'],
      selectedYear: 2026,
      selectedMonth: 9,
    });

    // Interbank septiembre: 2026-07-25 al 2026-08-26. La compra del 26 se movio a octubre.
    expect(cycles.get('interbank:2026-09').totals.pen).toBe(50);
    expect(cycles.get('interbank:2026-10').totals.pen).toBe(70);

  });

  it('abre la tarjeta, separa los gastos por moneda y navega solo a ciclos con gastos de esa tarjeta', () => {
    const credit = { metodoPago: 'credito', tarjeta: 'bcp_visa' };
    const rows = [
      { ...credit, id: 1, concepto: 'Gasto en soles', fecha: '2026-08-05', moneda: 'PEN', monto: 55 },
      { ...credit, id: 2, concepto: 'Gasto en dólares', fecha: '2026-08-07', moneda: 'USD', monto: 40 },
      { ...credit, id: 3, concepto: 'cashback', notas: 'Reembolso', fecha: '2026-08-15', moneda: 'USD', monto: -10 },
      { ...credit, id: 4, concepto: 'Gasto anterior', fecha: '2026-06-10', moneda: 'PEN', monto: 70 },
      { ...credit, id: 5, concepto: 'Otra tarjeta', fecha: '2026-09-07', moneda: 'USD', monto: 90, tarjeta: 'bcp_amex' },
    ];
    render(<ModalCiclosTarjeta rows={rows} />);
    fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-09' } });
    fireEvent.click(screen.getByRole('button', { name: 'BCP Visa' }));

    const detail = within(screen.getByRole('dialog', { name: 'Gastos de BCP Visa' }));
    expect(detail.getByText('Pago de Septiembre 2026')).toBeInTheDocument();
    expect(detail.getByText('S/ 55.00', { selector: 'div' })).toBeInTheDocument();
    expect(detail.getByText('$ 30.00')).toBeInTheDocument();
    expect(within(detail.getByRole('region', { name: 'Soles' })).getByText('Gasto en soles')).toBeInTheDocument();
    expect(within(detail.getByRole('region', { name: 'Dólares' })).getByText('Gasto en dólares')).toBeInTheDocument();
    expect(detail.getByRole('button', { name: 'Ver ciclo siguiente con gastos' })).toBeDisabled();

    fireEvent.click(detail.getByRole('button', { name: 'Ver ciclo anterior con gastos' }));
    expect(screen.getByText('Pago de Julio 2026')).toBeInTheDocument();
    expect(screen.getByText('Gasto anterior')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ver ciclo anterior con gastos' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Ver ciclo siguiente con gastos' }));
    expect(screen.getByText('Pago de Septiembre 2026')).toBeInTheDocument();
  });

  it('mueve gastos marcados al siguiente ciclo y permite regresar un gasto único', async () => {
    const credit = { metodoPago: 'credito', tarjeta: 'bcp_visa', fecha: '2026-08-05', moneda: 'USD' };
    const first = { ...credit, id: 1, concepto: 'Primer gasto', monto: 55 };
    const second = { ...credit, id: 2, concepto: 'Segundo gasto', monto: 40 };
    const patch = jest.spyOn(api, 'patch').mockImplementation((path, { cicloOverride }) => Promise.resolve({
      ...(path === '/gastos/1/ciclo' ? first : second), cicloOverride,
    }));
    const onRowUpdated = jest.fn();
    try {
      const { rerender } = render(<ModalCiclosTarjeta rows={[first, second]} onRowUpdated={onRowUpdated} />);
      fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-09' } });
      fireEvent.click(screen.getByRole('button', { name: 'BCP Visa' }));
      expect(screen.getByRole('button', { name: 'Mover al ciclo siguiente' })).toBeDisabled();
      fireEvent.click(screen.getByRole('checkbox', { name: /Primer gasto/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Mover al ciclo siguiente' }));

      const moved = { ...first, cicloOverride: '2026-10' };
      await waitFor(() => expect(onRowUpdated).toHaveBeenCalledWith(moved));
      expect(patch).toHaveBeenCalledTimes(1);
      expect(patch).toHaveBeenCalledWith('/gastos/1/ciclo', { cicloOverride: '2026-10' });
      rerender(<ModalCiclosTarjeta rows={[moved, second]} onRowUpdated={onRowUpdated} />);
      expect(screen.queryByText('Primer gasto')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Ver ciclo siguiente con gastos' }));
      expect(screen.getByText('Primer gasto')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Mover al ciclo anterior' }));
      await waitFor(() => expect(onRowUpdated).toHaveBeenCalledWith({ ...first, cicloOverride: '2026-09' }));
      expect(patch).toHaveBeenLastCalledWith('/gastos/1/ciclo', { cicloOverride: '2026-09' });
    } finally {
      patch.mockRestore();
    }
  });

  it('conserva seleccionados los gastos que fallaron al mover varios a la vez', async () => {
    const rows = ['Primero', 'Segundo', 'Tercero'].map((concepto, index) => ({
      id: index + 1, concepto, metodoPago: 'credito', tarjeta: 'bcp_visa', fecha: '2026-08-05', moneda: 'PEN', monto: 10,
    }));
    const moved = { ...rows[0], cicloOverride: '2026-08' };
    const patch = jest.spyOn(api, 'patch').mockResolvedValueOnce(moved).mockRejectedValueOnce(new Error());
    const onRowUpdated = jest.fn();
    try {
      const { rerender } = render(<ModalCiclosTarjeta rows={rows} onRowUpdated={onRowUpdated} />);
      fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-09' } });
      fireEvent.click(screen.getByRole('button', { name: 'BCP Visa' }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Primero/ }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Segundo/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Mover al ciclo anterior' }));

      expect(await screen.findByText(/Se guardaron 1 de 2 movimientos/)).toBeInTheDocument();
      expect(patch.mock.calls).toEqual([
        ['/gastos/1/ciclo', { cicloOverride: '2026-08' }],
        ['/gastos/2/ciclo', { cicloOverride: '2026-08' }],
      ]);
      expect(onRowUpdated.mock.calls).toEqual([[moved]]);
      rerender(<ModalCiclosTarjeta rows={[moved, ...rows.slice(1)]} onRowUpdated={onRowUpdated} />);
      expect(screen.queryByText('Primero')).not.toBeInTheDocument();
      expect(screen.getByRole('checkbox', { name: /Segundo/ })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: /Tercero/ })).not.toBeChecked();
    } finally {
      patch.mockRestore();
    }
  });

  it('mueve toda una deuda a cuotas comprada el 22 de octubre al ciclo en que la cobró el banco', async () => {
    const debt = {
      id: 9, concepto: 'inversion', notas: 'MDOPAGO*MERCADO PAGO', cuotasMeses: 3, metodoPago: 'credito',
      moneda: 'PEN', monto: '204.68', fecha: '2026-10-22', tarjeta: 'visa_qore',
    };
    const other = { ...debt, id: 10, concepto: 'gusto', notas: 'Otro gasto', cuotasMeses: null, monto: '10.00' };
    const patch = jest.spyOn(api, 'patch')
      .mockImplementation((path, { cicloOverride }) => Promise.resolve({ ...debt, cicloOverride }));
    const onRowUpdated = jest.fn();
    const cuotas = (rows) => {
      const cycles = buildAllocatedCycles({ rows, creditRows: rows, cardKeys: ['visa_qore'], selectedYear: 2026, selectedMonth: 11 });
      return ['2026-11', '2026-12', '2027-01', '2027-02'].map((ym) => cycles.get(`visa_qore:${ym}`).totals.pen);
    };
    try {
      expect(cuotas([debt])).toEqual([68.22, 68.22, 68.24, 0]);
      const { rerender } = render(<ModalCiclosTarjeta rows={[debt, other]} onRowUpdated={onRowUpdated} />);
      // Desde la segunda cuota no se puede mover.
      fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-12' } });
      fireEvent.click(screen.getByRole('button', { name: 'Visa Qore' }));
      expect(screen.getByText('S/ 68.22 · 2/3')).toBeInTheDocument();
      expect(screen.getByText('S/ 204.68')).toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Mover al ciclo siguiente' })).toBeDisabled();

      fireEvent.click(screen.getByRole('button', { name: 'Ver ciclo anterior con gastos' }));
      fireEvent.click(screen.getByRole('checkbox', { name: /MERCADO PAGO/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Mover al ciclo siguiente' }));

      const moved = { ...debt, cicloOverride: '2026-12' };
      await waitFor(() => expect(onRowUpdated).toHaveBeenCalledWith(moved));
      expect(patch.mock.calls).toEqual([['/gastos/9/ciclo', { cicloOverride: '2026-12' }]]);
      expect(cuotas([moved])).toEqual([0, 68.22, 68.22, 68.24]);
      rerender(<ModalCiclosTarjeta rows={[moved, other]} onRowUpdated={onRowUpdated} />);
      expect(screen.queryByText(/\d\/3$/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Ver ciclo siguiente con gastos' }));
      expect(screen.getByText('S/ 68.22 · 1/3')).toBeInTheDocument();
    } finally {
      patch.mockRestore();
    }
  });

  it('cuenta las deudas a cuotas que se pagan en el mes elegido y suma solo su cuota', () => {
    const credit = { metodoPago: 'credito', fecha: '2026-10-10', concepto: 'inversion' };
    render(<ModalCiclosTarjeta rows={[
      { ...credit, id: 1, tarjeta: 'visa_qore', moneda: 'PEN', monto: 204.68, cuotasMeses: 3 },
      { ...credit, id: 2, tarjeta: 'bcp_visa', moneda: 'USD', monto: 100, cuotasMeses: 2 },
      { ...credit, id: 3, tarjeta: 'visa_qore', moneda: 'PEN', monto: 50 },
    ]} />);
    const card = (month) => {
      fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: month } });
      return screen.getByRole('group', { name: 'Deudas a cuotas del mes' });
    };
    expect(card('2026-11')).toHaveTextContent('Deudas a cuotas2 · S/ 253.22$ 50.00 | S/ 68.22');
    expect(card('2027-01')).toHaveTextContent('Deudas a cuotas1 · S/ 68.24$ 0.00 | S/ 68.24');
    expect(card('2027-02')).toHaveTextContent('Deudas a cuotas0 · S/ 0.00');
  });

  it('distribuye una compra en cuotas entre las facturaciones siguientes', () => {
    const rows = [{
      id: 11,
      concepto: 'deuda_cuotas',
      cuotasMeses: 3,
      metodoPago: 'credito',
      moneda: 'USD',
      monto: '300.00',
      fecha: '2026-06-10',
      tarjeta: 'bcp_visa',
    }];

    const cycles = buildAllocatedCycles({
      rows,
      creditRows: rows,
      cardKeys: ['bcp_visa'],
      selectedYear: 2026,
      selectedMonth: 9,
    });

    expect(cycles.get('bcp_visa:2026-07').totals.usd).toBe(100);
    expect(cycles.get('bcp_visa:2026-08').totals.usd).toBe(100);
    expect(cycles.get('bcp_visa:2026-09').totals.usd).toBe(100);
    expect(cycles.get('bcp_visa:2026-07').items[0]).toMatchObject({ cuotaNumero: 1, cuotasMeses: 3, monto: 100 });
    expect(cycles.get('bcp_visa:2026-09').items[0]).toMatchObject({ cuotaNumero: 3, cuotasMeses: 3, monto: 100 });
  });

  it('carga en agosto solo la primera cuota de una compra BCP del 6 de julio', () => {
    const rows = [{
      id: 1183,
      concepto: 'deuda_cuotas',
      cuotasMeses: 6,
      metodoPago: 'credito',
      moneda: 'PEN',
      monto: '1530.00',
      fecha: '2026-07-06T05:00:00.000Z',
      tarjeta: 'bcp_visa',
    }];

    const cycles = buildAllocatedCycles({
      rows,
      creditRows: rows,
      cardKeys: ['bcp_visa'],
      selectedYear: 2026,
      selectedMonth: 8,
    });

    const august = cycles.get('bcp_visa:2026-08');
    expect(august.totals.pen).toBe(255);
    expect(august.items).toHaveLength(1);
    expect(august.items[0]).toMatchObject({ cuotaNumero: 1, cuotasMeses: 6, monto: 255 });
    expect(cycles.get('bcp_visa:2027-01').totals.pen).toBe(255);
  });
});
