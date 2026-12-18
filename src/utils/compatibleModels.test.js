import { groupCompatibleModels, summarizeCompatibleModels } from './compatibleModels';

test('agrupa los modelos que solo cambian en chip o generación', () => {
  expect(summarizeCompatibleModels(['iPad Air 11″ (M4)', 'iPad Air 13″ (M2)', 'iPad Air 11″ (M2)', 'iPad Air 11″ (M3)', 'iPad (A16)', 'iPad (10.ª generación)', 'iPad (9.ª generación)']))
    .toBe('iPad Air 11″ (M2, M3, M4) · iPad Air 13″ (M2) · iPad (9.ª gen., 10.ª gen., A16)');
  expect(summarizeCompatibleModels('iPad Pro 11″ (M2), iPad Pro 11″ (A12X)')).toBe('iPad Pro 11″ (A12X, M2)');
});

test('no altera textos libres, iPhone ni variantes con comas', () => {
  expect(summarizeCompatibleModels(['iPhone 15', 'iPhone 15 Pro', 'Galaxy S25'])).toBe('iPhone 15 · iPhone 15 Pro · Galaxy S25');
  expect(groupCompatibleModels(['MacBook Pro 13″ (Intel, 2020, 2 puertos)', 'MacBook Pro 13″ (M1)'])).toHaveLength(2);
  expect(summarizeCompatibleModels('iPad Pro 11" M4/M5 · iPad mini')).toBe('iPad Pro 11" M4/M5 · iPad mini');
  expect(summarizeCompatibleModels(null)).toBe('');
});
