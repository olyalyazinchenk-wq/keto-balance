import { parseAmount } from './shoppingFromMenu';
import type { Dinner } from './dinnerPlan';
import type { RecipeViewModel } from './contract';

export const portionsAt = (plan: Dinner, index: number) => plan.counts?.[index] ?? plan.portions;

export function displayAmount(value: number, unit: string) {
  return value.toLocaleString('ru-RU', {maximumFractionDigits:2}) + ' ' + unit;
}

// Preserve the checked quantity independently of the next recipe requirement.
// Merge only equal ingredient names in compatible units. A text measure is never subtracted.
export function basket(plan: Dinner, options: RecipeViewModel[]) {
  type Line = { id: string; name: string; required: number; unit: string; note: string; sources: string[] };
  const lines = new Map<string, Line>();
  plan.ids.forEach((id,index) => {
    const recipe = options.find(r => r.id === id);
    const ingredients = recipe?.portionsVariants[portionsAt(plan,index)]?.ingredients;
    if (!recipe || !ingredients?.length) throw new Error('Missing recipe');
    for (const {name, amountLabel} of ingredients) {
      const amount = parseAmount(amountLabel);
      const measured = !amount.isText && amount.unitType !== 'custom' &&
        Number.isFinite(amount.value) && amount.value > 0;
      const unit = measured ? amount.baseUnit : '';
      const note = measured ? '' : amountLabel;
      const lineId = JSON.stringify([name.trim().toLowerCase(), unit, note]);
      const row = lines.get(lineId) ?? {id:lineId,name,required:0,unit,note,sources:[] as string[]};
      row.required += measured ? Math.round(amount.value * 100) : 0;
      if (!row.sources.includes(id)) row.sources.push(id);
      lines.set(lineId,row);
    }
  });
  return [...lines.values()].map(row => {
    const {id,name,unit,note}=row;
    const total=row.required/100;
    const amountLabel=note || displayAmount(total,unit);
    const stock=plan.stock?.[id] ?? 0;
    const missing=Math.max(0,row.required-Math.round(stock*100))/100;
    const done=unit ? missing===0 : plan.have.includes(id);
    return {...row,total,amountLabel,stock,missing,done};
  });
}

export type BasketLine=ReturnType<typeof basket>[number];

export function remember(plan: Dinner, line: BasketLine, value: number): Dinner {
  if (!Number.isFinite(value) || value < 0 || value > 1000000) throw new Error('Invalid quantity');
  if (line.unit) return {...plan,stock:{...plan.stock,[line.id]:value}};
  const next = plan.have.filter(id=>id!==line.id);
  return {...plan,have:value ? [...next,line.id] : next};
}

export function resizeDinner(plan: Dinner, index: number, size: number): Dinner {
  const counts=plan.ids.map((_,i) => i===index ? size : portionsAt(plan,i));
  return {...plan,portions:counts[0],counts};
}

// Rebuild from the confirmed list, so an unrelated, previously hidden key cannot
// reappear. Keys include the base unit or the exact wording for a text measure.
export function replanDinner(saved: Dinner | null, draft: Dinner, options: RecipeViewModel[]) {
  const next: Dinner = {...draft, have: [], stock: {}};
  const keys = new Set(basket(next, options).map(row => row.id));
  const removed: string[] = [];
  if (saved) {
    for (const row of basket(saved, options)) {
      if (!row.stock && !row.done) continue;
      if (!keys.has(row.id)) {
        removed.push(row.name + ' · ' + (row.unit ? displayAmount(row.stock, row.unit) : row.note));
      } else if (row.unit) {
        next.stock![row.id] = row.stock;
      } else {
        next.have.push(row.id);
      }
    }
  }
  return {next, removed};
}
