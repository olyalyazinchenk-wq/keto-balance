import { PortionMacros } from './Macros';
import './basket.css';
import { type BasketLine, portionsAt, remember, resizeDinner, replanDinner, displayAmount } from './basket';
import { useState } from 'react';
import type { RecipeViewModel } from './contract';
import { photoForRecipe } from './model';
import { FoodImage } from './FoodImage';
import { triggerHaptic } from '../../tma/telegram';
import { dinnerLabel, dinnerDate, dinnerList, portionSizes, type Dinner } from './dinnerPlan';
import './supper.css';

type Props = {
  options: RecipeViewModel[];
  saved: Dinner | null;
  previousPlan?: Dinner | null;
  rememberPlan?: (plan: Dinner | null) => void;
  warning: string;
  save: (next: Dinner | null) => void;
  open: (r: string, portions: number) => void;
  show: (screen: 'supplies' | 'supper' | 'trial' | 'guides') => void;
  settings: () => void;
};

export function Supper({ options, saved, save, open, show, warning, settings, rememberPlan }: Props) {
  const params = new URLSearchParams(location.search);
  const requested = Number(params.get('people'));
  const [quick, limitTime] = useState(params.get('quick') === '1');
  const choices = quick ? options.filter(r => r.prepMinutes <= 15) : options;
  const [portions, setPortions] = useState(portionSizes.includes(requested) ? requested : saved?.portions ?? 2);
  const [unify, setUnify] = useState(!!quick || (params.get('screen')==='supper' && portionSizes.includes(requested)));
  const perDish = (i:number) => !unify && saved ? portionsAt(saved,i) : portions;
  const [ids, select] = useState((!quick && saved?.ids) || choices.slice(0,2).map(r => r.id));
  const [beforeQuick, keepBeforeQuick] = useState<{ids:string[];portions:number;unify:boolean} | null>(null);
  const [slot, change] = useState<number | null>(null);
  const [query, search] = useState('');
  const picked = ids.map(id => options.find(r => r.id === id)).filter((r): r is RecipeViewModel => !!r);
  const available = choices.filter(r => !ids.includes(r.id) && [r.title,...r.portionsVariants[1].ingredients.map(i => i.name)]
    .some(s => s.toLowerCase().includes(query.trim().toLowerCase())));
  const [restart, setRestart] = useState(false);
  const dated = !restart && (!quick || beforeQuick !== null) ? saved : null;
  const day = (i:number) => dinnerLabel(dated, i);
  const oldPlan = dated?.startDate && dated.startDate !== dinnerDate();
  let preview: ReturnType<typeof replanDinner> | null = null;
  try {
    if (picked.length && picked.length === ids.length) {
      preview = replanDinner(saved, {
        ids, startDate: dated?.startDate ?? dinnerDate(), portions:perDish(0),
        counts:ids.map((_,i)=>perDish(i)), have:[]
      }, options);
    }
  } catch { /* Keep the existing list if ingredient data is missing. */ }
  function replace(index: number | null) { change(index); search(''); }
  function toggleQuick(){
    replace(null);
    if(quick){
      select(beforeQuick?.ids ?? options.slice(0,2).map(r=>r.id));
      if(beforeQuick){setPortions(beforeQuick.portions);setUnify(beforeQuick.unify)}
      limitTime(false);
    } else {
      keepBeforeQuick({ids,portions,unify});
      select(options.filter(r=>r.prepMinutes<=15).slice(0,2).map(r=>r.id));
      limitTime(true);
    }
  }
  return <section className="supper" data-testid="supper">
    <small>{picked.length===1 ? 'КетоКомпас' : 'Два ужина'}</small><h1>{oldPlan ? 'Мои ужины' : picked.length===1 ? 'Ужин на сегодня' : 'Сегодня и завтра'}</h1>
    {warning && <p role="alert">{warning}</p>}
    {options.length>0 && <button className="line quick-pick" aria-pressed={quick} onClick={toggleQuick}>
      {quick?'Показать без лимита времени':'До 15 минут'}
    </button>}
    {quick && saved && <p>Покупки останутся прежними, пока ты не откроешь новый список.</p>}
    {!picked.length ? <>
      <p role="status">{options.length ? 'Нет быстрых вариантов на 15 минут.' : 'Сейчас нет блюд под твои настройки. Сохрани ограничения по аллергии.'}</p>
      {!options.length && <button className="clay" onClick={settings}>Настройки питания</button>}
    </> : <>
      {oldPlan && <button className="line" onClick={()=>setRestart(true)}>Перенести на сегодня{ids.length>1 ? ' и завтра' : ''}</button>}
      <div className="portions"><b>Порций на блюдо</b>{portionSizes.map(n =>
        <button key={n} aria-pressed={picked.every((_,i)=>perDish(i)===n)} onClick={() => {setUnify(true); setPortions(n)}}>{n}</button>)}</div>
      {picked.length>1 && perDish(0)!==perDish(1) && <p>{day(0)} · {perDish(0)}, {day(1)} · {perDish(1)}. Кнопки выше меняют обе порции.</p>}
      <p hidden={!quick}>Быстрый подбор до 15 минут.</p>
      {choices.length <= ids.length && <p role="status">{ids.length===1 ? 'Подходит только один ужин.' : 'Других блюд для замены нет.'}</p>}
      {picked.some(r=>r.id==='k25') && <p>Для «Цезаря» нужны уже обжаренные курица и бекон.</p>}
      {picked.some(r=>r.portionsVariants[1].ingredients.some(i=>i.name.includes('Запечённая куриная грудка'))) && <p>Время указано для уже запечённой грудки.</p>}
      {picked.map((r,i) => <article key={r.id} className="meal">
        <button className="meal-open" onClick={() => open(r.id,perDish(i))}>
          {photoForRecipe(r.id) && <FoodImage src={photoForRecipe(r.id)!} alt="" width="108" height="104"/>}
          <span><small>{day(i)} · {r.prepMinutes} мин</small><strong>{r.title}</strong>{r.portionsVariants[1]?.nutrition?.profile && <PortionMacros recipe={r} />}
          <span>{r.portionsVariants[perDish(i)].ingredients[0].name} · {r.portionsVariants[perDish(i)].ingredients[0].amountLabel}</span></span>
        </button>
        <div className="meal-links">
          <button onClick={() => open(r.id,perDish(i))}>Рецепт</button>
          {choices.length > ids.length && <button aria-expanded={slot===i} onClick={() => replace(slot===i ? null : i)}>Заменить</button>}
          {i===1 && <button onClick={() => { select(ids.slice(0,1)); replace(null); }}>Убрать</button>}
        </div>
      </article>)}
      {ids.length===1 && choices.length>1 && <button className="line" onClick={() => replace(1)}>{oldPlan ? 'Добавить ужин · '+day(1) : 'Добавить ужин на завтра'}</button>}
      {slot!==null && <div className="alternatives">
        <button className="line" onClick={() => replace(null)}>Закрыть подбор</button>
        <input type="search" aria-label="Блюдо или продукт" placeholder="Блюдо или продукт" value={query} onChange={e => search(e.target.value)}/>
        {!available.length && <p role="status">Других блюд по запросу нет. Попробуй другой продукт.</p>}
        {available.map(r => <button className="meal-open" key={r.id} onClick={() => {
          const next=ids.slice(); next[slot]=r.id; select(next); replace(null);
        }}>{photoForRecipe(r.id) && <FoodImage src={photoForRecipe(r.id)!} alt="" width="64" height="64"/>}<span>{r.title} · {r.prepMinutes} мин{r.portionsVariants[1]?.nutrition?.profile && <PortionMacros recipe={r} />}</span></button>)}
      </div>}
      {!preview && <p role="alert">Не удалось пересчитать. Прежний список сохранён.</p>}
      {!!preview?.removed.length && <p role="status">В новый список не войдут отметки: {preview.removed.join(', ')}.</p>}
      <button className="clay" disabled={!preview} onClick={() => {
        if (!preview) return;
        rememberPlan?.(saved);
        save(preview.next);
        triggerHaptic('success');
        show('supplies');
      }}>Открыть список покупок</button>
      <p>Список хранится на этом устройстве. Для совпадающих продуктов сохраним уже купленное количество. Порции можно менять отдельно.</p>
    </>}
    <button className="line" onClick={() => show('guides')}>Открыть микрогайды</button>
    <button className="line" onClick={() => show('trial')}>Хочу меню под свою семью</button>
  </section>;
}

function PortionChoices({ value, label, index, choose }: {
  value:number; label:string; index:number; choose:(size:number)=>void;
}) {
  return <div className="seat-count" role="group" aria-label={'Порции · '+label}>
    {portionSizes.map(n => <button type="button" key={n} aria-pressed={value===n}
      data-testid={'guests-'+index+'-'+n} onClick={()=>choose(n)}>{n}</button>)}
  </div>;
}

function QuantityForm({ item, close, submit }: {
  item:BasketLine; close:()=>void; submit:(quantity:number)=>void;
}) {
  const [raw, setRaw] = useState(item.stock ? String(item.stock).replace('.',',') : '');
  const num=Number(raw.trim().replace(',','.'));
  const valid=/^\d{1,7}([.,]\d{1,2})?$/.test(raw.trim()) && num<=1000000;
  return <form className="weigh" onSubmit={e=>{e.preventDefault(); if(valid) submit(num)}}>
    <label>Сколько уже есть, {item.unit}
      <input type="text" inputMode="decimal" autoFocus onFocus={e=>{
          e.target.select();
          const field=e.currentTarget;
          requestAnimationFrame(()=>field.closest('form')?.scrollIntoView({block:'center'}));
        }}
        value={raw} placeholder="0" onChange={e=>setRaw(e.target.value)}/>
    </label>
    {!valid && raw && <p role="alert">Укажи число от 0 до 1 000 000, до двух знаков после запятой.</p>}
    <div><button type="button" onClick={close}>Отмена</button><button disabled={!valid} className="clay">Сохранить</button></div>
  </form>;
}

function GroceryLine({ item, editing, edit, update }: {
  item:BasketLine; editing:boolean; edit:(id:string|null)=>void; update:(amount:number)=>void;
}) {
  const {unit, stock, total, missing, done, id, name, amountLabel} = item;
  const excess=Math.round((stock-total)*100)/100;
  const fmt=(n:number)=>displayAmount(n,unit);
  const detail = stock > total ? 'По рецепту '+amountLabel
    : stock > 0 && missing > 0 ? 'Есть '+fmt(stock)+' из '+amountLabel : '';
  return <div className={'grocery'+(done?' collected':'')} data-testid="basket-line">
    <div className="grocery-main purchase">
      <label className="grocery-check">
        <input type="checkbox" aria-label={name} checked={done}
          onChange={e=>update(e.target.checked ? total || 1 : 0)}/>
        <span>{name}
          {detail ? <em>{detail}</em> : item.sources.length>1 && <em>Для двух блюд</em>}
        </span>
      </label>
      {unit ? <button type="button" className="amount" aria-expanded={editing}
        aria-label={'Уточнить количество · '+name} onClick={()=>edit(editing ? null : id)}>
        <b key={missing}>{done ? fmt(stock) : fmt(missing)}</b>
        <span>{done ? 'уже есть' : stock ? 'докупить' : 'уточнить'}</span>
      </button> : <b>{amountLabel}</b>}
    </div>
    {unit && missing>0 && ['шт.','банка'].includes(unit) && !Number.isInteger(missing) &&
      <div className="pack-note">Если продают целиком, возьми {Math.ceil(missing)} {unit==='банка' ? 'шт.' : unit}</div>}
    {editing && <QuantityForm item={item} close={()=>edit(null)} submit={update}/>}
    {excess>0 && <div className="pack-note">Останется {fmt(excess)}</div>}
  </div>;
}

export function Supplies({ options, saved, warning, save, open, show, previousPlan, rememberPlan }: Props) {
  const [editing, edit]=useState<string|null>(null);
  const [localBefore, setLocalBefore]=useState<Dinner|null>(null);
  const before = rememberPlan ? previousPlan : localBefore;
  const rememberBefore = rememberPlan ?? setLocalBefore;
  const [failed, setFailed]=useState(false);
  let list: ReturnType<typeof dinnerList> = [];
  try { if (saved) list = dinnerList(saved, options); } catch { /* Show recovery below. */ }
  const left = list.filter(x=>!x.done).length;
  const surplus = list.filter(x=>x.unit && x.stock>x.total);
  const hasStock=list.some(x=>x.stock || x.done);
  const partial = list.find(x=>x.stock>0 && x.missing>0);
  const highlight = surplus[0] ?? partial;
  const unchanged = saved && before && before.ids.join()===saved.ids.join()
    ? saved.ids.findIndex((_,i)=>portionsAt(before,i)===portionsAt(saved,i)) : -1;
  const changed = saved && before && saved.ids.some((_,i)=>portionsAt(before,i)!==portionsAt(saved,i));
  const fixed = changed && unchanged>=0 ? unchanged : 1;
  const fixedCount = saved && saved.ids.length>1 ? portionsAt(saved,fixed) : 0;
  function apply(next:Dinner, resize=false) {
    if (!saved) return;
    if (resize) {
      try { dinnerList(next,options); }
      catch { setFailed(true); return; }
    }
    setFailed(false); rememberBefore(saved); save({...next,startDate:next.startDate ?? dinnerDate()}); edit(null); triggerHaptic('selection');
  }
  return <section className="supper cart" data-testid="supplies">
    <div className="cart-head"><h1>Мои покупки</h1>
      {before && <button className="undo" onClick={()=>{
        save(before); rememberBefore(null); edit(null); triggerHaptic('selection');
      }}>Отменить</button>}</div>
    {warning && <p role="alert">{warning}</p>}
    {failed && <p role="alert">Не удалось пересчитать. Прежний список сохранён.</p>}
    {saved && list.length ? <>
      <div className="guest-card">
        <div className="guest-title">Сколько порций?</div>
        {saved.ids.map((id,i)=>{
          const recipe=options.find(r=>r.id===id)!;
          const label=dinnerLabel(saved,i);
          return <div className="guest-row" key={id}>
            <button type="button" className="dish" onClick={()=>open(id,portionsAt(saved,i))}
              aria-label={label+' · '+recipe.title+' · открыть рецепт'}>
              {photoForRecipe(id) && <FoodImage src={photoForRecipe(id)!} alt="" width="44" height="48"/>}
              <span><small>{label}</small>{recipe.title}</span>
            </button>
            <PortionChoices index={i} label={label} value={portionsAt(saved,i)}
              choose={n=>{if(n!==portionsAt(saved,i))apply(resizeDinner(saved,i,n),true)}}/>
          </div>;
        })}
      </div>
      <div className="basket-result" role="status" aria-live="polite" aria-atomic="true">
        <div className={'delta-box'+(highlight ? ' delta-active' : '')} data-testid="plan-difference">
          <small>{highlight?.name ?? (saved.ids.length>1 ? 'На оба ужина' : 'На ужин')}</small>
          {highlight ? <>
            <strong key={highlight.missing+'-'+highlight.total}>
              {highlight.done ? 'Останется '+displayAmount(Math.round((highlight.stock-highlight.total)*100)/100,highlight.unit)
                : 'Докупить '+displayAmount(highlight.missing,highlight.unit)}
            </strong>
            <span>Уже есть {displayAmount(highlight.stock,highlight.unit)} · нужно {highlight.amountLabel}</span>
          </> : <>
            <strong>{left ? 'Что уже есть?' : 'Всё собрано'}</strong>
            <span>{left ? 'Нажми на количество, чтобы указать вес.' : 'Меняй порции, если планы изменятся.'}</span>
          </>}
          {fixedCount>0 && <span className="fixed-day">{dinnerLabel(saved,fixed)}{changed && unchanged>=0 ? ' без изменений' : ''} · {fixedCount} {fixedCount===1 ? 'порция' : 'порции'}</span>}
        </div>
        <div className="balance-header">
        <h2>{left ? (hasStock ? 'Осталось купить' : 'Купить')+' · '+left : 'Всё собрано'}</h2>
        </div>
      </div>
      <p className="basket-help">Галочка означает, что всё количество уже есть. Если взято меньше или больше, нажми на цифру.</p>
      {list.map(item=><GroceryLine key={item.id} item={item} editing={editing===item.id} edit={edit}
        update={value=>apply(remember(saved,item,value))}/>)}
      <p>Галочка учитывает всё нужное количество. Указан вес для готовки. Список хранится на этом устройстве.</p>
    </> : <p role="alert">{saved ? 'Не удалось собрать список. Проверь состав в рецептах.' : 'Сохранённых ужинов пока нет.'}</p>}
    <button className="clay" onClick={() => show('supper')}>{saved ? 'Изменить выбор' : 'Выбрать ужины'}</button>
    <button className="line" onClick={() => show('trial')}>Хочу меню под свою семью</button>
    {saved && <button className="line" onClick={() => { rememberBefore(saved); save(null); }}>Убрать список с устройства</button>}
  </section>;
}

export function DinnerTrial() {
  const [task, choose]=useState('');
  const [done, finish]=useState(false);
  const [counted, markCounted]=useState(false);
  return <section className="supper" data-testid="trial">
    <small>Пробная заявка · без оплаты</small><h1>Ужины для всей семьи</h1>
    <p>Выбор двух блюд и пересчёт покупок при смене планов бесплатны.</p>
    <h2>Что подготовит Ольга</h2>
    <p>За семь дней Ольга адаптирует три привычных семейных ужина, рассчитает продукты на всех и составит один список покупок. Если планы изменятся, Ольга один раз переделает ужин с учётом уже купленных продуктов.</p>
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
