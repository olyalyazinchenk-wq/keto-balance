import type { RecipeViewModel } from './contract';
import type { FullMacroProfileResult } from '../../core/keto-engine/types';
import { dailyNutrition } from '../../core/keto-engine/recipeNutrition';

function figures(p: FullMacroProfileResult) {
  const n = (v: number) => v.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  return `${n(p.calculatedCalories)} ккал · Б ${n(p.protein)} · Ж ${n(p.fat)} · У ${n(p.carbs)} г · чистые У ${n(p.netCarbs)} г`;
}

export function PortionMacros({ recipe }: { recipe: RecipeViewModel }) {
  const value = recipe.portionsVariants[1]?.nutrition;
  return value?.profile
    ? <span className="kb-portion" data-testid="portion-macros">
        {value.status === 'candidate' ? 'Пробный расчёт' : 'КБЖУ'} на порцию · {figures(value.profile)}
      </span>
    : <span className="kb-portion">КБЖУ уточняется автором</span>;
}

export function DayMacros({ recipes }: { recipes: readonly (RecipeViewModel | null)[] }) {
  const total = dailyNutrition(recipes.map(r => r?.portionsVariants[1]?.nutrition));
  if (!total) return <p data-testid="daily-net-carbs">Дневной итог появится после проверки состава всех блюд.</p>;
  return <div className="kb-day" data-testid="daily-net-carbs" aria-live="polite">
    <strong>На человека за день{total.draft && ' · пробный расчёт'}</strong>
    <span>{figures(total.profile)}</span>
    <small>{recipes.length === 2 ? 'В сумме только завтрак и ужин по одной порции. Это не индивидуальная норма.' : 'По одной порции каждого блюда.'} У — все углеводы, чистые указаны отдельно.</small>
  </div>;
}
