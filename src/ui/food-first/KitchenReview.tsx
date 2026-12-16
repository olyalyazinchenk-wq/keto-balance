import {useEffect, useState} from 'react';
import {fetchWithTimeout} from '../../api/fetchWithTimeout';
import type {Recipe, UserProfile} from '../../domain/types';
import {isRecipeAllowed} from '../../domain/eligibility';
import {meetsStandardKetoIngredients} from '../../domain/ketoMenuPolicy';
import {toRecipeViewModel} from './recipesAdapter';
import {PortionMacros} from './Macros';

type Trial = Recipe & {note:string; prep:boolean};

function TrialCard({dish,allowed}:{dish:Trial;allowed:boolean}) {
  const [n,set]=useState<1|2|3|4>(1);
  const recipe=toRecipeViewModel(dish);
  const portion=recipe.portionsVariants[n];
  return <details className="trial-dish">
    <summary>{dish.title}<small>{dish.time} мин{dish.prep?' · с готовой грудкой':''}</small></summary>
    {!allowed && <p role="note">Вне настроек питания. Только для редактуры.</p>}
    <p>{dish.note} Исходное число порций — {dish.serv}.</p>
    <strong>{dish.tags?.join(' · ')}</strong>
    <div className="portions"><b>Порции</b>{([1,2,3,4] as const).map(count=>
      <button key={count} aria-pressed={n===count} onClick={()=>set(count)}>{count}</button>
    )}</div>
    <PortionMacros recipe={recipe}/>
    <ul>{portion.ingredients.map((item,i)=><li key={i}>{item.name} · <b>{item.amountLabel.replace('.',',')}</b></li>)}</ul>
    <ol>{recipe.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>
    <small>Основа расчёта · USDA FoodData Central</small>
  </details>;
}

export function KitchenReview({token,profile}:{token:string;profile:UserProfile}){
  const [items,setItems]=useState<Trial[]>([]);
  const [failed,fail]=useState(false);
  const [retry,reload]=useState(0);
  const [quick,choose]=useState(true);
  const [prepared,include]=useState(true);
  const [editorial,showAll]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    fail(false);
    fetchWithTimeout('/api/owner/kitchen-review',{
      signal:controller.signal,cache:'no-store',headers:{Authorization:'Bearer '+token}
    },12000).then(async response=>{
      if(!response.ok)throw Error();
      const data=await response.json();
      if(!Array.isArray(data.recipes)||!data.recipes.length)throw Error();
      if(!controller.signal.aborted)setItems(data.recipes);
    }).catch(()=>{if(!controller.signal.aborted)fail(true)});
    return ()=>controller.abort();
  },[token,retry]);
  const allowed=(r:Trial)=>isRecipeAllowed(r,profile)&&meetsStandardKetoIngredients(r);
  const group=items.filter(r=>(r.time<=15)===quick && (!quick||prepared||!r.prep));
  const filtered=group.filter(r=>editorial||allowed(r));
  return <section className="supper kitchen-review" data-testid="kitchen-review">
    <small>Только для владельца</small><h1>Пробная кухня</h1>
    <p>Проверь время и выход блюда на своей кухне. Здесь можно менять порции без изменений в меню и покупках.</p>
    {failed?<><p role="alert">Не удалось открыть пробные рецепты.</p><button className="line" onClick={()=>reload(retry+1)}>Повторить</button></>:
      !items.length?<p role="status">Загружаю рецепты…</p>:<>
      <div className="trial-switch">
        <button aria-pressed={quick} onClick={()=>choose(true)}>До 15 минут</button>
        <button aria-pressed={!quick} onClick={()=>choose(false)}>Исправленные</button>
      </div>
      {quick && <label><input type="checkbox" checked={prepared} onChange={e=>include(e.target.checked)}/> Есть готовая грудка</label>}
      <label><input type="checkbox" checked={editorial} onChange={e=>showAll(e.target.checked)}/> Редакторский просмотр всех составов</label>
      <p role="status">{editorial?'Включены блюда вне настроек. Только для сверки.':'Учтены текущие исключения и время.'} Показано {filtered.length} из {group.length}.</p>
      {filtered.map(r=><TrialCard key={r.id} dish={r} allowed={allowed(r)}/>)}
      {quick && prepared && <p>Время для блюд с готовой грудкой не включает её запекание и охлаждение.</p>}
      </>}
  </section>;
}
