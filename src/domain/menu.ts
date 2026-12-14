import type { Recipe, UserProfile } from "./types";
import { isRecipeAllowed } from "./eligibility";
import { dailyMenuCarbs, KETO_DAILY_CARB_LIMIT } from "../core/keto-engine/menuCarbs";
import { meetsStandardKetoIngredients } from "./ketoMenuPolicy";

export interface GenerateMenuOptions {
  mode: "keto" | "carnivore" | string;
  numDays: number;
  meals: number;
  profile?: UserProfile | null;
  catalogId?: string;
  today?: Date;
  startDate?: Date;
  month?: string;
  previousMonthRecipeIds?: readonly string[];
  random?: () => number;
}

export interface DayMenu {
  date: string;
  slots: Record<string, string>;
}

export interface GeneratedMenu {
  mode: string;
  numDays: number;
  meals: number;
  portion: number;
  saved: boolean;
  created: number;
  catalog_id?: string;
  month?: string;
  days: DayMenu[];
}

export function getSlotKeys(meals: number): string[] {
  if (meals === 2) return ["breakfast", "dinner"];
  if (meals === 3) return ["breakfast", "lunch", "dinner"];
  if (meals === 4) return ["breakfast", "lunch", "dinner", "snack"];
  throw new Error(`Недопустимое количество приёмов пищи: ${meals}. Поддерживается: 2, 3, 4.`);
}

export function formatLocalDateISO(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function resolveSelectedDate(
  menu: { days: { date: string }[] },
  preferredDate?: string | null,
  now: Date = new Date()
): string | null {
  if (!menu.days || menu.days.length === 0) return null;
  const availableDates = new Set(menu.days.map((d) => d.date));
  if (preferredDate && availableDates.has(preferredDate)) {
    return preferredDate;
  }
  const todayStr = formatLocalDateISO(now);
  if (availableDates.has(todayStr)) {
    return todayStr;
  }
  return menu.days[0].date;
}

export function generateMenu(
  recipes: Recipe[],
  opts: GenerateMenuOptions
): GeneratedMenu {
  const { mode, numDays, meals, profile } = opts;
  const today = opts.today || new Date();
  const rand = opts.random || Math.random;

  if (mode !== "keto" && mode !== "carnivore") {
    throw new Error(`Недопустимый режим питания для формирования меню: ${mode}.`);
  }

  if (!Number.isInteger(numDays) || ![1, 3, 7, 28, 29, 30, 31].includes(numDays)) {
    throw new Error(`Недопустимое количество дней: ${numDays}. Поддерживается: 1, 3, 7 или календарный месяц (28–31 день).`);
  }
  if (profile) {
    if (
      (profile.allergies !== undefined && profile.allergies !== null && !Array.isArray(profile.allergies)) ||
      (profile.disliked !== undefined && profile.disliked !== null && !Array.isArray(profile.disliked))
    ) {
      throw new Error("Повреждённые ограничения в профиле пользователя.");
    }
  }

  const slotKeys = getSlotKeys(meals);

  // 1. Отбираем рецепты нужного режима, удовлетворяющие всем ограничениям профиля
  const eligible = recipes.filter(r => r.mode === mode && isRecipeAllowed(r, profile) &&
    (mode !== "keto" || (meetsStandardKetoIngredients(r) && dailyMenuCarbs([r]) <= KETO_DAILY_CARB_LIMIT)));

  if (eligible.length < slotKeys.length) {
    throw new Error(
      `Недостаточно подходящих рецептов с учётом ограничений: найдено ${eligible.length}, требуется минимум ${slotKeys.length} на день.`
    );
  }

  let startYear: number;
  let startMonthIdx: number;
  let startDayNum: number;
  let targetDays = numDays;

  if (opts.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(opts.month)) {
    const [yStr, mStr] = opts.month.split('-');
    startYear = parseInt(yStr, 10);
    startMonthIdx = parseInt(mStr, 10) - 1;
    startDayNum = 1;
    const daysInMonth = new Date(startYear, startMonthIdx + 1, 0).getDate();
    targetDays = daysInMonth;
  } else if (opts.startDate) {
    startYear = opts.startDate.getFullYear();
    startMonthIdx = opts.startDate.getMonth();
    startDayNum = opts.startDate.getDate();
    targetDays = numDays;
  } else if (numDays >= 28) {
    const ref = opts.today || new Date();
    startYear = ref.getFullYear();
    startMonthIdx = ref.getMonth();
    startDayNum = 1;
    targetDays = numDays;
  } else {
    const ref = opts.today || new Date();
    startYear = ref.getFullYear();
    startMonthIdx = ref.getMonth();
    startDayNum = ref.getDate();
    targetDays = numDays;
  }

  // Penalise meals built around the same ingredients, even if names differ.
  const features = new Map(eligible.map(r => [r.id, new Set(r.ing.flatMap(([name]) => {
    const family = name.toLowerCase().match(/курин|индейк|говяж|свин|бекон|лосос|горбуш|скумбри|тунец|миндал|кабач|брокколи|капуст|шампиньон|шпинат|авокадо|огурец|сладкий перец|творог/);
    return family ? [family[0]] : [];
  }))]));
  const shared = (a: string, b: string) => [...features.get(a)!].filter(f => features.get(b)!.has(f)).length;
  const days: DayMenu[] = [];
  const lastDay = new Map<string, number>();
  const frequency = new Map<string, number>();
  const pairs = new Set<string>();
  const combinations = new Set<string>();
  const signature = (ids: string[]) => JSON.stringify(ids.slice().sort());
  const previousMonth = new Set(opts.previousMonthRecipeIds);
  const usedThisMonth = new Set<string>();

  for (let dayIdx = 0; dayIdx < targetDays; dayIdx++) {
    const dayDate = new Date(startYear, startMonthIdx, startDayNum + dayIdx);
    const dateStr = formatLocalDateISO(dayDate);
    const usedTodayIds = new Set<string>();
    const selectedRecipes: Recipe[] = [];
    const slots: Record<string, string> = {};

    for (const [slotIndex, slotKey] of slotKeys.entries()) {
      // Доступные рецепты на сегодня (не повторять внутри одного дня)
      const remaining = eligible.filter(r => !usedTodayIds.has(r.id));
      const slotsAfter = slotKeys.length - slotIndex - 1;
      const cheapest = mode === "keto"
        ? [...remaining].sort((a, b) => a.nc - b.nc).slice(0, slotsAfter + 1)
        : [];
      const available = mode === "keto" ? remaining.filter(candidate => {
        const reserve = cheapest.filter(r => r.id !== candidate.id).slice(0, slotsAfter);
        return reserve.length === slotsAfter &&
          dailyMenuCarbs([...selectedRecipes, candidate, ...reserve]) <= KETO_DAILY_CARB_LIMIT;
      }) : remaining;
      if (available.length === 0) {
        throw new Error(`Не удалось подобрать разные блюда на ${dateStr} с учётом исключений и лимита углеводов.`);
      }

      // Use the whole permitted pool before recycling a small category.
      // Lunch and dinner can exchange mains. Soups and salads count as mains.
      const preferred = (r: Recipe) => slotKey === 'snack'
        ? ['snack', 'dessert', 'prep'].includes(r.cat)
        : slotKey === 'lunch' ? ['lunch', 'salad', 'soup'].includes(r.cat) : r.cat === slotKey;
      const main = (r: Recipe) => ['lunch', 'dinner', 'salad', 'soup'].includes(r.cat);
      let finalCandidates = available;
      const prefer = (test: (r: Recipe) => boolean) => {
        const subset = finalCandidates.filter(test);
        if (subset.length) finalCandidates = subset;
      };
      if (mode === 'keto' && (slotKey === 'lunch' || slotKey === 'dinner')) {
        prefer(main);
      } else {
        prefer(preferred);
      }
      const uses = (r: Recipe) => frequency.get(r.id) ?? 0;
      const gap = (r: Recipe) => dayIdx - (lastDay.get(r.id) ?? -100);
      if (slotIndex === slotKeys.length - 1 && targetDays >= 7) {
        prefer(r => gap(r) >= 2);
        prefer(r => !combinations.has(signature([...usedTodayIds, r.id])));
      }
      prefer(r => gap(r) >= 3);
      const fewest = Math.min(...finalCandidates.map(uses));
      prefer(r => uses(r) === fewest);
      if (targetDays >= 28 && previousMonth.size) {
        prefer(r => !usedThisMonth.has(r.id) && !previousMonth.has(r.id));
      }
      if (meals === 3 || meals === 4) {
        // Keep a distinct dinner pool while fresh dishes exist for both slots.
        if (fewest === 0) prefer(preferred);
      }
      prefer(r => gap(r) >= 7);
      prefer(r => selectedRecipes.every(other => !pairs.has(other.id + ':' + r.id)));
      const longest = Math.max(...finalCandidates.map(gap));
      prefer(r => gap(r) >= Math.max(2, longest - 1));
      prefer(preferred);

      // Детерминированный выбор по переданному random
      if (targetDays >= 7 && finalCandidates.length > 1) {
        const score = (r: Recipe) => 5 * selectedRecipes.reduce((n, other) => n + shared(r.id, other.id), 0)
          + Object.values(days[dayIdx - 1]?.slots ?? {}).reduce((n, id) => n + shared(r.id, id), 0);
        const best = Math.min(...finalCandidates.map(score));
        prefer(r => score(r) === best);
      }
      const idx = Math.floor(rand() * finalCandidates.length);
      const chosen = finalCandidates[Math.min(idx, finalCandidates.length - 1)];
      
      slots[slotKey] = chosen.id;
      selectedRecipes.push(chosen);
      usedThisMonth.add(chosen.id);
      usedTodayIds.add(chosen.id);
      lastDay.set(chosen.id, dayIdx);
      frequency.set(chosen.id, uses(chosen) + 1);
      for (const id of usedTodayIds) if (id !== chosen.id) pairs.add(id + ':' + chosen.id);
    }

    combinations.add(signature([...usedTodayIds]));
    days.push({ date: dateStr, slots });
  }

  // Only exchange unique dishes between identical slots. This leaves daily
  // limits, exclusions, the choice of meals and the no-repeat guarantee intact.
  if (mode === 'keto' && targetDays >= 28 && usedThisMonth.size === targetDays * meals) {
    const byId = new Map(eligible.map(r => [r.id, r]));
    const penalty = (day: DayMenu, key: string, id: string) => {
      const rest = Object.entries(day.slots).filter(([k]) => k !== key).map(([,v]) => v);
      if (dailyMenuCarbs([...rest, id].map(v => byId.get(v)!)) > KETO_DAILY_CARB_LIMIT) return Infinity;
      return rest.reduce((n,v) => n + shared(id,v),0);
    };
    for (const day of days) for (const key of slotKeys) {
      const id = day.slots[key];
      const cost = penalty(day, key, id);
      if (!cost) continue;
      const swap = days.find(other => {
        const next = other.slots[key];
        return penalty(day, key, next) === 0 && penalty(other, key, id) < cost + penalty(other, key, next);
      });
      if (swap) [day.slots[key], swap.slots[key]] = [swap.slots[key], id];
    }
  }

  const computedMonth = `${startYear}-${String(startMonthIdx + 1).padStart(2, "0")}`;
  return {
    mode,
    numDays: targetDays,
    meals,
    portion: 1,
    saved: false,
    created: today ? today.getTime() : Date.now(),
    catalog_id: opts.catalogId || "released-catalog-202611-v1",
    month: computedMonth,
    days,
  };
}

export function replacementCandidates(
  currentRecipeId: string,
  currentDayRecipeIds: string[],
  recipes: Recipe[],
  profile?: UserProfile | null,
  preferredCat?: string,
  targetMode?: "keto" | "carnivore" | string
): Recipe[] {
  const currentRecipe = recipes.find(r => r.id === currentRecipeId);
  const mode = targetMode || currentRecipe?.mode;
  const otherRecipes = [...new Set(currentDayRecipeIds)].filter(id => id !== currentRecipeId)
    .map(id => recipes.find(recipe => recipe.id === id));
  return recipes.filter(r => {
    if (mode && r.mode !== mode) return false;
    if (r.id === currentRecipeId) return false;
    if (currentDayRecipeIds.includes(r.id)) return false;
    if (!isRecipeAllowed(r, profile)) return false;
    if (mode === "keto") {
      if (!meetsStandardKetoIngredients(r)) return false;
      if (otherRecipes.some(recipe => !recipe || !meetsStandardKetoIngredients(recipe))) return false;
      if (dailyMenuCarbs([r, ...otherRecipes.filter((recipe): recipe is Recipe => Boolean(recipe))]) > KETO_DAILY_CARB_LIMIT) return false;
    }
    return true;
  }).sort((a, b) => {
    if (preferredCat) {
      const aPref = a.cat === preferredCat ? 1 : 0;
      const bPref = b.cat === preferredCat ? 1 : 0;
      if (aPref !== bPref) return bPref - aPref;
    }
    return a.title.localeCompare(b.title, "ru");
  });
}
