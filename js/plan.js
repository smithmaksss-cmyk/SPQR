import { useState, useEffect } from '../vendor/preact-htm.js';
import { targetOf } from './raid-data.js';

/* План рейда общий для калькулятора и склада. Лежит в браузере: у каждого свой */
const read = () => {
  try {
    const p = JSON.parse(localStorage.getItem('spqr-raid'));
    return Array.isArray(p) ? p.filter(([id, k]) => targetOf(id) && k > 0 && k < 100) : [];
  } catch { return []; }
};
export function usePlan() {
  const [plan, setPlan] = useState(read);
  // План поменяли в другой вкладке браузера
  useEffect(() => { const f = (e) => { if (e.key === 'spqr-raid') setPlan(read()); }; addEventListener('storage', f); return () => removeEventListener('storage', f); }, []);
  const save = (p) => { setPlan(p); try { localStorage.setItem('spqr-raid', JSON.stringify(p)); } catch { /* без сохранения */ } };
  const put = (id, k) => save(k < 1 ? plan.filter(([x]) => x !== id) : plan.some(([x]) => x === id) ? plan.map((r) => (r[0] === id ? [id, k] : r)) : [...plan, [id, k]]);
  return { plan, put, clear: () => save([]) };
}
