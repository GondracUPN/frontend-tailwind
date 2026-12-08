import api from '../api';

export const EXPENSE_CONCEPTS_CHANGED = 'expense-concepts:changed';

export function getExpenseConcepts({ userId, refresh = false } = {}) {
  const query = userId == null ? '' : `?userId=${encodeURIComponent(String(userId))}`;
  return api.get(`/catalog/expense-concepts${query}`, { maxAgeMs: refresh ? 0 : 60_000 });
}

export function notifyExpenseConceptsChanged(userId) {
  try { localStorage.removeItem(`gastos-panel-cache:${userId}`); } catch { /* El catálogo se revalida al cargar. */ }
  window.dispatchEvent(new CustomEvent(EXPENSE_CONCEPTS_CHANGED, { detail: { userId } }));
}
