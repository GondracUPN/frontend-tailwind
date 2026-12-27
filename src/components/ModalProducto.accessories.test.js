import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '../api';
import ModalProducto from './ModalProducto';
jest.mock('../api',()=>({__esModule:true,default:{get:jest.fn(),post:jest.fn(),put:jest.fn(),patch:jest.fn()}}));
jest.mock('../services/appleCatalog',()=>({fetchAppleCatalog:jest.fn(async()=>({families:{}}))}));
const changeSelect=(option,value)=>fireEvent.change(screen.getByRole('option',{name:option,exact:true}).closest('select'),{target:{value}});
const field=(label)=>screen.getByText(label,{selector:'label'}).nextElementSibling;
beforeEach(()=>{jest.clearAllMocks();localStorage.clear();api.get.mockResolvedValue([]);api.post.mockResolvedValue({id:500,tipo:'accesorios',codigoInventario:500});api.put.mockResolvedValue({casillero:'Walter',estado:'comprado_sin_tracking'});});
test('alta Apple permite modelo preconfigurado y casillero; conserva costo unitario al cambiar cantidad y envía tipo de cambio',async()=>{
 const saved=jest.fn();render(<ModalProducto onSaved={saved} onClose={jest.fn()} />);
 changeSelect('Accesorios','accesorios');changeSelect('Apple Pencil','Apple Pencil');changeSelect('Apple Pencil USB-C','Apple Pencil USB-C');
 expect(screen.getByText('Compatible con:')).toBeVisible();expect(screen.getByText(/iPad mini 6/)).toBeVisible();
 expect(screen.queryByLabelText('Originalidad')).toBeNull();expect(screen.queryByLabelText('Marca')).toBeNull();
 fireEvent.change(screen.getByLabelText('Costo por unidad'),{target:{value:'10'}});
 fireEvent.change(field('Cantidad comprada'),{target:{value:'5'}});
 expect(screen.getByLabelText('Costo por unidad')).toHaveValue(10);expect(screen.getByLabelText('Costo total del lote')).toHaveValue('50.00');expect(screen.getByLabelText('Costo total del lote')).toHaveAttribute('readonly');
 expect(screen.getByLabelText('Tipo de cambio de compra')).toHaveValue(3.7);fireEvent.change(screen.getByLabelText('Tipo de cambio de compra'),{target:{value:'4.1'}});
 changeSelect('Nuevo','nuevo');fireEvent.change(field('Casillero'),{target:{value:'Walter'}});
 fireEvent.change(field('Valor DEC ($)'),{target:{value:'20'}});fireEvent.change(field('Peso (kg)'),{target:{value:'0.5'}});fireEvent.change(field('Fecha de Compra'),{target:{value:'2026-10-25'}});
 fireEvent.click(screen.getByRole('button',{name:'Guardar',exact:true}));
 await waitFor(()=>expect(api.post).toHaveBeenCalledWith('/productos',expect.objectContaining({tipo:'accesorios',cantidad:5,estado:'nuevo',detalle:expect.objectContaining({gama:'Apple Pencil',modelo:'Apple Pencil USB-C'}),valor:expect.objectContaining({valorProducto:50,tipoCambioCompra:4.1,valorDec:'20',peso:'0.5'})})));
 const body=api.post.mock.calls.find(([path])=>path==='/productos')[1];expect(body).not.toHaveProperty('soloInventario');expect(body).not.toHaveProperty('referenciaId');
 await waitFor(()=>expect(api.put).toHaveBeenCalledWith('/tracking/producto/500',{casillero:'Walter',estado:'comprado_sin_tracking'}));expect(saved).toHaveBeenCalled();
});

test('Compra Lima guarda el precio en soles sin pedir casillero ni asignar tracking de importación', async () => {
  render(<ModalProducto onSaved={jest.fn()} onClose={jest.fn()} />);
  changeSelect('Accesorios', 'accesorios');
  changeSelect('Apple Pencil', 'Apple Pencil');
  changeSelect('Apple Pencil USB-C', 'Apple Pencil USB-C');
  changeSelect('Nuevo', 'nuevo');
  fireEvent.change(field('Casillero'), { target: { value: 'Walter' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Compra Lima' }));
  for (const label of ['Casillero', 'Valor DEC ($)', 'Peso (kg)', 'Tipo de cambio de compra', 'Vincular envio']) {
    expect(screen.queryByText(label)).not.toBeInTheDocument();
  }
  fireEvent.change(screen.getByLabelText('Precio total del lote (S/)'), { target: { value: '125.50' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/productos', expect.objectContaining({
    compraLima: true,
    valor: { valorProducto: 125.50, monedaCompra: 'PEN', peso: 0, valorDec: 0, fechaCompra: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
  })));
  expect(api.put).not.toHaveBeenCalled();
});

describe('Compra Lima retira el dinero del BCP de Gonzalo', () => {
  const originalFetch = global.fetch;
  const expenses = () => global.fetch.mock.calls.filter(([url]) => String(url).includes('/gastos'));
  beforeEach(() => {
    localStorage.setItem('user', JSON.stringify({ id: 3, username: 'claude_local', role: 'admin' }));
    api.get.mockImplementation(async (path) => (path === '/auth/users'
      ? [{ id: 3, username: 'claude_local', role: 'admin' }, { id: 2, username: 'Renato', role: 'user' }, { id: 1, username: 'Admin', role: 'admin' }] : []));
    global.fetch = jest.fn(async () => ({ ok: true, status: 201, json: async () => ({ id: 90 }) }));
  });
  afterEach(() => { global.fetch = originalFetch; });
  const abrir = (onSaved, onSavedBatch) => {
    render(<ModalProducto onSaved={onSaved} onSavedBatch={onSavedBatch} onClose={jest.fn()} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Compra Lima' }));
    changeSelect('Otro', 'otro');
    changeSelect('Nuevo', 'nuevo');
  };

  test.each([['Gonzalo', true], ['ambos', true], ['Gonzalo (Jorge)', true], ['Renato', false], ['', false]])('vendedor "%s": retiro %s', async (seller, retira) => {
    const onSaved = jest.fn();
    abrir(onSaved);
    fireEvent.change(field('Vendedor'), { target: { value: seller } });
    fireEvent.change(screen.getByLabelText('Precio del producto (S/)'), { target: { value: '2500.50' } });
    expect(Boolean(screen.queryByText(/se retirarán S\/ 2500.50 del BCP/))).toBe(retira);
    fireEvent.click(screen.getByRole('button', { name: 'Guardar', exact: true }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(expenses()).toHaveLength(retira ? 1 : 0);
    if (!retira) return;
    const [url, options] = expenses()[0];
    expect(String(url)).toMatch(/\/gastos\?userId=1$/);
    expect(JSON.parse(options.body)).toMatchObject({
      concepto: 'inversion', metodoPago: 'debito', moneda: 'PEN', monto: 2500.5, tarjeta: 'bcp', productoVinculadoId: 500, notas: '500',
    });
  });

  test('en un lote mixto solo descuenta las unidades de Gonzalo o ambos', async () => {
    api.post.mockResolvedValue([
      { id: 1, vendedor: 'Gonzalo', valor: { valorProducto: '33.34' } },
      { id: 2, vendedor: 'ambos', valor: { valorProducto: '33.33' } },
      { id: 3, vendedor: 'Renato', valor: { valorProducto: '33.33' } },
    ]);
    const onSavedBatch = jest.fn();
    abrir(jest.fn(), onSavedBatch);
    fireEvent.click(screen.getByRole('checkbox', { name: /Crear varios productos iguales/ }));
    fireEvent.change(screen.getByLabelText('Cantidad de la distribución 1').closest('.grid').querySelector('select'), { target: { value: 'Gonzalo' } });
    fireEvent.change(screen.getByLabelText('Precio total del lote (S/)'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear 2 productos' }));
    await waitFor(() => expect(onSavedBatch).toHaveBeenCalled());
    const body = JSON.parse(expenses()[0][1].body);
    expect(expenses()).toHaveLength(1);
    expect(body.monto).toBe(66.67);
    expect(body).not.toHaveProperty('productoVinculadoId');
  });
});
