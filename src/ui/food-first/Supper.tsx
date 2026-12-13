import { useState } from 'react';
import type { RecipeViewModel } from './contract';
import { photoForRecipe } from './model';
import { FoodImage } from './FoodImage';
import { triggerHaptic } from '../../tma/telegram';
import { dinnerList, portionSizes, type Dinner } from './dinnerPlan';
import './supper.css';

type Props = {
  options: RecipeViewModel[];
  saved: Dinner | null;
  warning: string;
  save: (next: Dinner | null) => void;
  open: (r: string, portions: number) => void;
  show: (screen: 'supplies' | 'supper' | 'trial' | 'guides') => void;
  settings: () => void;
};

export function Supper({ options, saved, save, open, show, warning, settings }: Props) {
  const params = new URLSearchParams(location.search);
  const requested = Number(params.get('people'));
  const quick = params.get('quick') === '1';
  const choices = quick ? options.filter(r => r.prepMinutes <= 15) : options;
  const [portions, setPortions] = useState(portionSizes.includes(requested) ? requested : saved?.portions ?? 2);
  const [ids, select] = useState((!quick && saved?.ids) || choices.slice(0,2).map(r => r.id));
  const [slot, change] = useState<number | null>(null);
  const [query, search] = useState('');
  const picked = ids.map(id => options.find(r => r.id === id)).filter((r): r is RecipeViewModel => !!r);
  const available = options.filter(r => !ids.includes(r.id) && [r.title,...r.portionsVariants[1].ingredients.map(i => i.name)]
    .some(s => s.toLowerCase().includes(query.trim().toLowerCase())));
  function replace(index: number | null) { change(index); search(''); }
  return <section className="supper" data-testid="supper">
    <small>КетоКомпас</small><h1>Что на ужин?</h1>
    {warning && <p role="alert">{warning}</p>}
    {!picked.length ? <>
      <p role="status">{options.length ? 'Нет быстрых вариантов на 15 минут.' : 'Сейчас нет блюд под твои настройки. Сохрани ограничения по аллергии.'}</p>
      {options.length ? <button className="clay" onClick={() => select(options.slice(0,2).map(r => r.id))}>Показать без лимита времени</button> :
        <button className="clay" onClick={settings}>Настройки питания</button>}
    </> : <>
      <div className="portions"><b>Порций на блюдо</b>{portionSizes.map(n =>
        <button key={n} aria-pressed={portions===n} onClick={() => setPortions(n)}>{n}</button>)}</div>
      {quick && <p>Быстрый подбор до 15 минут. При замене видны все варианты.</p>}
      {picked.map((r,i) => <article key={r.id} className="meal">
        <button className="meal-open" onClick={() => open(r.id,portions)}>
          <FoodImage src={photoForRecipe(r.id)!} alt="" width="108" height="104"/>
          <span><small>{i ? 'Про запас' : 'Сегодня'} · {r.prepMinutes} мин</small><strong>{r.title}</strong>
          <span>{r.portionsVariants[portions].ingredients[0].name} · {r.portionsVariants[portions].ingredients[0].amountLabel}</span></span>
        </button>
        <div className="meal-links">
          <button onClick={() => open(r.id,portions)}>Рецепт</button>
          {options.length > ids.length && <button aria-expanded={slot===i} onClick={() => replace(slot===i ? null : i)}>Заменить</button>}
          {i===1 && <button onClick={() => { select(ids.slice(0,1)); replace(null); }}>Убрать</button>}
        </div>
      </article>)}
      {ids.length===1 && options.length>1 && <button className="line" onClick={() => replace(1)}>Добавить запасной вариант</button>}
      {slot!==null && <div className="alternatives">
        <button className="line" onClick={() => replace(null)}>Закрыть подбор</button>
        <input type="search" aria-label="Блюдо или продукт" placeholder="Блюдо или продукт" value={query} onChange={e => search(e.target.value)}/>
        {!available.length && <p role="status">Других блюд по запросу нет. Попробуй другой продукт.</p>}
        {available.map(r => <button className="meal-open" key={r.id} onClick={() => {
          const next=ids.slice(); next[slot]=r.id; select(next); replace(null);
        }}><FoodImage src={photoForRecipe(r.id)!} alt="" width="64" height="64"/><span>{r.title} · {r.prepMinutes} мин</span></button>)}
      </div>}
      <button className="clay" onClick={() => {
        const same=saved && saved.portions===portions && saved.ids.join()===ids.join();
        save({ ids, portions, have: same ? saved.have : [] }); triggerHaptic('success'); show('supplies');
      }}>Открыть список покупок</button>
      <p>Блюда и отметки сохраняются на этом устройстве. При смене порций или блюда отметки сбросятся.</p>
    </>}
    <button className="line" onClick={() => show('guides')}>Открыть микрогайды</button>
    <button className="line" onClick={() => show('trial')}>Хочу меню под свою семью</button>
  </section>;
}

export function Supplies({ options, saved, warning, save, open, show }: Props) {
  let list: ReturnType<typeof dinnerList> = [];
  try { if (saved) list = dinnerList(saved, options); } catch { /* Keep recipes accessible on incomplete amounts. */ }
  const left = list.filter(x => !saved?.have.includes(x.key)).length;
  return <section className="supper" data-testid="supplies">
    <small>Ужин и запасной вариант</small><h1>Одна закупка</h1>
    {warning && <p role="alert">{warning}</p>}
    {saved && saved.ids.map(id => <button className="line" key={id} onClick={() => open(id,saved.portions)}>
      {options.find(r => r.id===id)?.title} · {saved.portions} порц.</button>)}
    {saved && list.length ? <>
      <p>Отметь то, что уже есть дома или в корзине. Количества указаны для готовки, без округления до упаковок.</p>
      <h2 role="status">{left ? 'Осталось купить · '+left : 'Всё собрано'}</h2>
      {list.map(item => <label className="purchase" key={item.key}>
        <input type="checkbox" checked={saved.have.includes(item.key)} onChange={e => {
          save({...saved, have:e.target.checked ? [...saved.have,item.key] : saved.have.filter(k=>k!==item.key)});
          triggerHaptic('selection');
        }}/><span>{item.name}{(item.linkedRecipeTitles?.length ?? 0)>1 && <em>Для двух блюд</em>}</span>
        <b>{item.amountLabel}</b></label>)}
    </> : <p role="alert">{saved ? 'Не удалось собрать список. Проверь состав в рецептах.' : 'Сохранённых ужинов пока нет.'}</p>}
    <button className="clay" onClick={() => show('supper')}>{saved ? 'Изменить выбор' : 'Выбрать ужины'}</button>
    <button className="line" onClick={() => show('trial')}>Хочу меню под свою семью</button>
    {saved && <button className="line" onClick={() => save(null)}>Убрать список с устройства</button>}
  </section>;
}

export function DinnerTrial() {
  const [task, choose]=useState('');
  const [done, finish]=useState(false);
  const [counted, markCounted]=useState(false);
  return <section className="supper" data-testid="trial">
    <small>Пробная заявка · без оплаты</small><h1>Ужины для всей семьи</h1>
    <p>Самостоятельно выбрать два блюда и собрать покупки можно бесплатно.</p>
    <h2>Что подготовит Ольга</h2>
    <p>За семь дней Ольга адаптирует три привычных семейных ужина, рассчитает продукты на всех и составит один список покупок. После первой готовки можно один раз скорректировать план.</p>
    <p>Это проект платной услуги. Цена пока не утверждена. Заявка никуда не отправляется.</p>
    {done ? <><h2 role="status">Пробная заявка готова</h2><p>{task}. Никто не получит заявку. Деньги не списаны.</p>
      <button className="line" onClick={()=>finish(false)}>Изменить ответ</button></> :
    <form onSubmit={e => {
      e.preventDefault();
      if (!counted) {
        window.dispatchEvent(new Event('kb:trial-completed'));
        markCounted(true);
      }
      finish(true);
      triggerHaptic('success');
    }}>
      <fieldset><legend>Что важнее всего?</legend>
        {['Готовить одно блюдо на всех','Тратить меньше времени на покупки','Найти варианты на занятые дни'].map(s=>
          <label className="purchase" key={s}><input type="radio" name="goal" required checked={task===s} onChange={()=>choose(s)}/>{s}</label>)}
      </fieldset><button disabled={!task} className="clay">Проверить заявку</button>
    </form>}
  </section>;
}
