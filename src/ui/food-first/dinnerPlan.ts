import type { RecipeViewModel } from './contract';
import { rebuildShoppingFromMenu } from './shoppingFromMenu';
import { photoForRecipe } from './model';

export type Dinner = { ids: string[]; portions: number; have: string[] };
export const portionSizes = [1, 2, 4];

export function dinnerOptions(recipes: RecipeViewModel[]) {
  // The caller has already applied access, mode, ingredient and profile rules.
  const priority = ['k28', 'k8', 'k9', 'k12', 'k2'];
  const rank = (id: string) => priority.includes(id) ? priority.indexOf(id) : priority.length;
  return recipes.filter(r => photoForRecipe(r.id) && r.basePortions && r.basePortions > 0 &&
    (r.slotType !== 'breakfast' || r.id === 'k2') &&
    portionSizes.every(n => r.portionsVariants[n]?.ingredients.length))
    .sort((a,b) => rank(a.id) - rank(b.id) || a.prepMinutes - b.prepMinutes);
}

export function restoreDinner(raw: unknown, options: RecipeViewModel[]): Dinner | null {
  const plan = raw as Partial<Dinner> | null;
  if (!plan || !Array.isArray(plan.ids) || !plan.ids.length || plan.ids.length > 2 ||
      new Set(plan.ids).size !== plan.ids.length || !plan.ids.every(id => options.some(r => r.id === id)) ||
      !portionSizes.includes(Number(plan.portions)) || typeof plan.portions !== 'number' ||
      !Array.isArray(plan.have) || !plan.have.every(k => typeof k === 'string')) return null;
  return { ids: plan.ids, portions: plan.portions, have: plan.have };
}

export function dinnerList(dinner: Dinner, options: RecipeViewModel[]) {
  if (!restoreDinner(dinner, options)) throw new Error('Unavailable meal');
  const days = dinner.ids.map(id => ({ slots: { dinner: id } }));
  return rebuildShoppingFromMenu({ days }, Object.fromEntries(options.map(r => [r.id,r])), [], dinner.portions)
    .map(item => ({...item, key: JSON.stringify([item.name, item.amountLabel])}));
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
