import type { RecipeViewModel } from './contract';
import { basket, remember } from './basket';
import { photoForRecipe } from './model';

export type Dinner = { startDate?: string; ids: string[]; portions: number; have: string[]; counts?: number[]; stock?: Record<string, number> };
export const portionSizes = [1, 2, 3, 4];

// These are local calendar days. Adding 24 hours can skip a day around DST.
export function dinnerDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return dinnerDate(new Date(value+'T12:00:00')) === value;
}

export function dinnerLabel(plan: Dinner | null, index: number, now = new Date()) {
  if (!plan?.startDate) return index ? 'Завтра' : 'Сегодня';
  const date = new Date(plan.startDate+'T12:00:00');
  date.setDate(date.getDate()+index);
  if (dinnerDate(date) === dinnerDate(now)) return 'Сегодня';
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate()+1);
  if (dinnerDate(date) === dinnerDate(tomorrow)) return 'Завтра';
  return date.toLocaleDateString('ru-RU', {day:'numeric',month:'short',...(date.getFullYear()!==now.getFullYear() ? {year:'numeric'} : {})});
}

export function dinnerOptions(recipes: RecipeViewModel[]) {
  // The caller has already applied access, mode, ingredient and profile rules.
  const priority = ['k28', 'k8', 'k9', 'k12', 'k2'];
  const rank = (id: string) => priority.includes(id) ? priority.indexOf(id) : priority.length;
  return recipes.filter(r => (photoForRecipe(r.id) || r.portionsVariants[1]?.nutrition?.profile) && r.basePortions && r.basePortions > 0 &&
    (r.slotType !== 'breakfast' || r.id === 'k2' || r.id === 'k27') &&
    portionSizes.every(n => r.portionsVariants[n]?.ingredients.length))
    .sort((a,b) => rank(a.id) - rank(b.id) || a.prepMinutes - b.prepMinutes);
}

export function restoreDinner(raw: unknown, options: RecipeViewModel[]): Dinner | null {
  const plan = raw as Partial<Dinner> | null;
  if (!plan || !Array.isArray(plan.ids) || !plan.ids.length || plan.ids.length > 2 ||
      new Set(plan.ids).size !== plan.ids.length || !plan.ids.every(id => options.some(r => r.id === id)) ||
      !portionSizes.includes(Number(plan.portions)) || typeof plan.portions !== 'number' ||
      !Array.isArray(plan.have) || !plan.have.every(k => typeof k === 'string')) return null;
  if (plan.counts !== undefined && (!Array.isArray(plan.counts) || plan.counts.length !== plan.ids.length ||
      plan.counts.some(n => !portionSizes.includes(n)) || plan.counts[0] !== plan.portions)) return null;
  if (plan.stock !== undefined && (!plan.stock || typeof plan.stock !== 'object' || Array.isArray(plan.stock) ||
      Object.values(plan.stock).some(n => !Number.isFinite(n) || n<0 || n>1000000))) return null;
  let restored: Dinner = {ids:plan.ids,portions:plan.portions,have:plan.have,counts:plan.counts,stock:plan.stock};
  if (isDate(plan.startDate)) restored.startDate = plan.startDate;
  if (!plan.stock && plan.have.length) {
    restored = {...restored, stock:{}, have:[]};
    for (const row of basket(restored, options)) {
      const legacy = JSON.stringify([row.name,row.amountLabel.replace(',','.')]);
      if (plan.have.includes(legacy) || plan.have.includes(row.id)) restored=remember(restored,row,row.total || 1);
    }
  }
  return restored;
}

export function dinnerList(dinner: Dinner, options: RecipeViewModel[]) {
  const plan = restoreDinner(dinner, options);
  if (!plan) throw new Error('Unavailable meal');
  return basket(plan,options);
}

export function readDinner(key: string | null, options: RecipeViewModel[]) {
  try {
    const raw = key && localStorage.getItem(key);
    const plan = raw ? restoreDinner(JSON.parse(raw), options) : null;
    return { key, plan, warning: raw && !plan ? 'Состав доступных блюд изменился. Выбери ужин заново.' : '' };
  } catch {
    return { key, plan: null, warning: 'Не удалось прочитать список. Можно выбрать блюда заново.' };
  }
}
