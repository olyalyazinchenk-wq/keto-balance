import {useEffect, useRef, useState} from 'react';
import {FoodImage} from './FoodImage';
import {ShoppingBag, Clock, ArrowRight} from './Icons';
import type {RecipeViewModel} from './contract';
import {dinnerLabel, type Dinner} from './dinnerPlan';
import {portionsAt} from './basket';
import {photoForRecipe} from './model';
import {triggerHaptic} from '../../tma/telegram';

export function Garnet({options,saved,open,shop,edit,summary,progress,compass}:{
  options:RecipeViewModel[]; saved:Dinner|null; open:(id:string,n:number)=>void;
  shop:()=>void; edit:()=>void; summary:string; progress:()=>void; compass:()=>void;
}) {
  const dishes=saved ? options.filter(r=>saved.ids.includes(r.id)).sort((a,b)=>saved.ids.indexOf(a.id)-saved.ids.indexOf(b.id)) : options.slice(0,2);
  const [selected,set]=useState(()=>dishes.findIndex((_,i)=>dinnerLabel(saved,i)==='Сегодня'));
  const [day, setDay] = useState(() => new Date().toDateString());
  useEffect(() => {
    const tick = () => setDay(new Date().toDateString());
    const timer = window.setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  useEffect(() => {
    set(dishes.findIndex((_,i)=>dinnerLabel(saved,i)==='Сегодня'));
  }, [day,saved?.startDate]);
  const index=dishes[selected]?selected:0;
  const dish=dishes[index], other=dishes[1-index];
  const touch=useRef<{x:number;y:number}|null>(null);
  if (!dish) return null;
  const photo=photoForRecipe(dish.id), count=saved?portionsAt(saved,index):2;
  const date=new Date(saved?.startDate?saved.startDate+'T12:00:00':Date.now());
  date.setDate(date.getDate()+index);
  function choose(i:number){
    if (dishes[i] && i!==index){set(i);triggerHaptic('selection')}
  }
  return <header className="g-cover" data-testid="home-hero-banner">
    <div className="g-dates">{dishes.map((r,i)=><button key={r.id} aria-pressed={i===index} onClick={()=>choose(i)}>{dinnerLabel(saved,i)}</button>)}
      <time>{date.toLocaleDateString('ru-RU',{day:'numeric',month:'long',weekday:'short'})}</time>
    </div>
    <div className="g-stage" key={dish.id} onTouchStart={e=>{const t=e.touches[0];touch.current={x:t.clientX,y:t.clientY}}}
      onTouchEnd={e=>{const t=e.changedTouches[0],s=touch.current;touch.current=null;
        if(s && Math.abs(s.x-t.clientX)>54 && Math.abs(s.y-t.clientY)<35)choose(index+(s.x>t.clientX?1:-1))}}>
      {photo && <FoodImage retryable src={photo} alt={dish.title}/>}
      <div className="g-title" aria-live="polite">
        <small>{saved?'Мои ужины':'Выбор на ужин'}　/　0{index+1}</small>
        <h1>{dish.title.split(' ').slice(0,1)} <i>{dish.title.split(' ').slice(1).join(' ')}</i></h1>
        <div className="g-meta"><Clock/>{dish.prepMinutes} мин　·　{count} {count===1?'порция':'порции'}
          <button onClick={()=>open(dish.id,count)}>Рецепт <ArrowRight/></button>
        </div>
      </div>
    </div>
    {other && <button className="g-next" onClick={()=>choose(1-index)}>
      {photoForRecipe(other.id) && <FoodImage alt="" src={photoForRecipe(other.id)!}/>}
      <span><small>{dinnerLabel(saved,1-index)}</small>{other.title}</span><ArrowRight/>
    </button>}
    {summary && <p>{summary}</p>}
    <button className="g-buy" onClick={shop}><ShoppingBag/>{saved?'Продолжить покупки':'Список покупок'}</button>
    <div className="g-links"><button onClick={edit}>Изменить ужин</button><button onClick={compass}>Подбор</button><button onClick={progress}>Вес и объёмы</button></div>
  </header>
}
