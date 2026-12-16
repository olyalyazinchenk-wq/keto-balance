import {useEffect,useState} from 'react';
import {extractStepTimerMinutes} from './state';
import {triggerHaptic} from '../../tma/telegram';

export function KitchenGuide({steps,initial,start,exit}:{
  steps:string[]; initial:number; start:(minutes:number,index:number)=>void; exit:()=>void;
}){
  const [at,go]=useState(initial<0?0:initial);
  const [voiceError,report]=useState(false);
  const [awake,keep]=useState(false);
  const [lit,setLit]=useState(false);
  const minutes=extractStepTimerMinutes(steps[at]);
  useEffect(()=>{
    let lock:WakeLockSentinel|undefined, disposed=false;
    async function acquire(){
      if(!awake || document.hidden || disposed || (lock && !lock.released))return;
      try{
        const next=await navigator.wakeLock.request('screen');
        if(disposed){void next.release();return}
        lock=next;setLit(true);
        next.addEventListener('release',()=>{if(!disposed && lock===next)setLit(false)});
      }catch{if(!disposed)setLit(false)}
    }
    void acquire();
    document.addEventListener('visibilitychange',acquire);
    return ()=>{disposed=true;document.removeEventListener('visibilitychange',acquire);void lock?.release()};
  },[awake]);
  useEffect(()=>()=>{window.speechSynthesis?.cancel()},[at]);
  const read=()=>{
    report(false);
    try{
      const voice=window.speechSynthesis;
      voice.cancel();
      const text=new SpeechSynthesisUtterance(steps[at]);
      text.lang='ru-RU';
      text.onerror=e=>{if(!['interrupted','canceled'].includes(e.error))report(true)};
      voice.speak(text);
    }catch{report(true)}
  };
  return <section className="g-guide" aria-label="Готовим с Ольгой">
    <small>Готовим с Ольгой · {at+1} из {steps.length}</small>
    <p aria-live="polite">{steps[at]}</p>
    <div>
      {window.speechSynthesis && <button onClick={read}>Прочитать вслух · голос устройства</button>}
      {minutes && <button onClick={()=>start(minutes,at)}>Таймер · {minutes} мин</button>}
      {navigator.wakeLock && <button aria-pressed={awake} onClick={()=>{setLit(false);keep(!awake)}}>{awake?'Разрешить гашение экрана':'Не гасить экран'}</button>}
    </div>
    {awake && !lit && <small>Экран может погаснуть</small>}
    {voiceError && <small>Озвучка недоступна на этом устройстве</small>}
    <div><button disabled={!at} onClick={()=>go(at-1)}>Назад</button>
      {at<steps.length-1 && <button className="next" onClick={()=>{triggerHaptic('selection');go(at+1)}}>Следующий шаг</button>}
      {at===steps.length-1 && <button className="next" onClick={exit}>Завершить готовку</button>}
      <button onClick={exit}>Все шаги</button>
    </div>
  </section>
}
