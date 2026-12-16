// Private test kitchen. Never add these entries to a release manifest or dist.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {loadTs}=require('../tests/helpers/load-ts.cjs');
const {previewRecipeNutrition}=loadTs('src/core/keto-engine/recipeNutrition.ts');
const {isRecipeAllowed}=loadTs('src/domain/eligibility.ts');
const {preferencesToUserProfile,RESTRICTION_MAP}=loadTs('src/adapters/pilotState.ts');
const {monthRecipes}=require('./month-preview.cjs');
const source=require('../docs/release/nutrition-usda-sources-20261113.json');
const prior=require('../docs/release/nutrition-candidates-v2-20261113.json').recipes;
const jan=monthRecipes();
const recipes=[];
function add(id,title,time,serv,parts,labels,steps,note,prep=false){
  const ingredients=parts.map(([fdcId,name,edibleGrams],index)=>{
    const row=source.records.find(r=>r.fdcId===fdcId);
    assert(row && row.carbohydrateBasis==='total_by_difference_including_fiber');
    const {protein,fat,carbs,fiber}=row.per100g;
    return {index,name,edibleGrams,amount:edibleGrams+' г',foodState:row.description,
      source:{title:'USDA · '+row.description,url:row.url,recordId:String(fdcId),accessedAt:source.accessedAt},
      per100g:{protein,fat,carbs,fiber,carbohydrateBasis:'total_including_fiber'}};
  });
  const recipe={id:'trial-'+id,mode:'keto',title,time,serv,cat:'dinner',tags:labels,steps,prep,note,
    ing:ingredients.map(x=>[x.name,x.amount]),editorial_status:'candidate',subs:{},
    nutrition:{schemaVersion:1,status:'candidate',recipeId:'trial-'+id,basePortions:serv,revision:'kitchen-20261216',method:'keto-engine-default-v1',ingredients}};
  for(const count of [1,2,3,4])assert(previewRecipeNutrition(recipe,count).profile,id);
  recipes.push(recipe);
}
function january(id,note){
  const r=jan.find(x=>x.id===id);
  add(id,r.title,r.time,r.serv,r.nutrition.ingredients.map(i=>[Number(i.source.recordId),i.name,i.edibleGrams]),[],r.steps,note,true);
}
january('kbm22','Холодный суп. Нужны готовая охлаждённая грудка и блендер. Проверь густоту после добавления воды.');
january('kbm35','Нужна готовая охлаждённая грудка. Проверь, держат ли листья начинку.');
add('pepper','Перец с кремом из авокадо и огуречной крошкой',12,1,[
 [170108,'Красный сладкий перец',140],[171705,'Мякоть авокадо',160],[168409,'Огурец',80],
 [171413,'Оливковое масло',12],[167747,'Сок лимона',10],[170416,'Петрушка',6]
],[],['Вымой овощи и зелень. Разрежь перец вдоль, удали семена. Нарежь огурец мелкими кубиками.',
'Разомни авокадо с лимонным соком и маслом. Мелко нарежь петрушку и вмешай половину в крем.',
'Наполни половинки перца кремом, сверху посыпь огурцом и оставшейся петрушкой.'],'Лёгкий овощной вариант. Проверь, удобно ли есть такую порцию.');
add('tuna','Ромэн с тунцом и лимонной заправкой',10,1,[
 [173709,'Тунец в воде без жидкости',130],[169247,'Салат ромэн',90],[171705,'Мякоть авокадо',110],
 [167747,'Сок лимона',12],[171413,'Оливковое масло',12],[172233,'Укроп',5]
],['Рыба'],['Промой листья и укроп, обсуши. Слей жидкость с тунца и отмерь мякоть.',
'Порви ромэн, нарежь авокадо и разложи поверх листьев вместе с тунцом.',
'Взбей масло с лимонным соком и рубленым укропом. Полей салат перед подачей.'],'Используй массу тунца после слива жидкости. Сверь состав консервов.');
add('omelet','Омлет со шпинатом и шапочкой из чеддера',15,1,[
 [171287,'Яйца без скорлупы',120],[168462,'Шпинат',60],[173414,'Сыр чеддер',35],[171413,'Оливковое масло',10]
],['Яйца','Молочные продукты'],['Промой и обсуши шпинат. Натри чеддер, взбей яйца вилкой.',
'В сковороде на масле прогрей шпинат 1–2 минуты. Влей яйца и распредели их по дну.',
'Посыпь сыром, накрой крышкой. Готовь на слабом огне до полного схватывания яйца, проверь температуру в центре — 71 °C.'],'Замерь время от начала подготовки до подачи.');
function revise(id,title,time,tags,steps,note){
  const r=prior.find(x=>x.candidateId===id+'-nutrition-v2');
  const names={175119:'Филе скумбрии без костей',173627:'Куриное бедро без кожи и костей',170859:'Сливки 36%',173414:'Сыр чеддер',168660:'Говядина без костей',173412:'Топлёное масло (гхи)',167843:'Свиная лопатка без кости',169279:'Квашеная капуста с рассолом'};
  add(id,title,time,r.basePortions,r.ingredients.map(i=>[i.fdcId,names[i.fdcId]||i.name,i.edibleGrams]),tags,steps,note);
}
revise('k7','Скумбрия с лимоном и свежей зеленью',30,['Рыба'],[
 'Разогрей духовку до 190 °C. Обсуши филе, посоли, смажь маслом и уложи кожей вниз в форму.',
 'Запекай до 63 °C в толстой части филе. Начни проверять через 12 минут.',
 'Смешай измельчённые укроп и петрушку с лимонным соком. Распредели по готовой рыбе.'],'Лимонный сок теперь есть в составе и в шаге подачи. Взвешивай филе без костей.');
revise('k12','Куриные бёдра в сливочно-чесночном соусе',35,['Молочные продукты'],[
 'Нарежь мясо небольшими кусочками и посоли. На антипригарной сковороде подрумянь с двух сторон.',
 'Измельчи чеснок, добавь к курице и перемешивай 30 секунд. Влей сливки и убавь огонь.',
 'Туши под крышкой до 74 °C внутри самого крупного кусочка. Добавь тёртый чеддер и перемешай до растворения.',
 'Мелко нарежь укроп и петрушку. Посыпь готовое блюдо.'],'Добавлен шаг с чесноком. Сверь жирность сливок и итоговый вес с соусом.');
revise('k14','Говядина с белокочанной капустой',75,['Молочные продукты'],[
 'Нарежь мясо небольшими кубиками, лук полукольцами, нашинкуй капусту.',
 'Растопи гхи в толстостенной кастрюле. Подрумянь мясо, добавь лук и готовь ещё 3 минуты.',
 'Добавь капусту и соль. Накрой крышкой и туши на слабом огне в собственном соку до мягкости. Периодически перемешивай.',
 'Проверь температуру в центре мяса — не ниже 63 °C. Дай постоять минимум 3 минуты.'],'Гхи учтено как молочный ингредиент. Замерь, сколько времени нужно до мягкости.');
revise('k15','Свинина с квашеной капустой на противне',60,['Свинина','Молочные продукты'],[
 'Разогрей духовку до 190 °C. Нарежь свинину кусочками и лук полукольцами.',
 'Растопи гхи. Смешай его с мясом, луком и солью. В глубокий противень выложи квашеную капусту вместе с отмеренным рассолом, сверху распредели мясо с луком.',
 'Накрой фольгой и запекай 35 минут. Перемешай и допеки без фольги. Проверь температуру в центре блюда — не ниже 74 °C.'],'Взвешивай капусту вместе с рассолом. Проверь солёность, зафиксируй фактическое количество соли.');
const tokens=Object.keys(RESTRICTION_MAP).filter(k=>k.startsWith('exclude_'));
const profile=restrictions=>preferencesToUserProfile({confirmed18Plus:true,approach:'keto',prepTimeMax:0,restrictions});
for (const r of recipes) {
  for(const [token,label] of Object.entries({exclude_eggs:'Яйца',exclude_fish:'Рыба',exclude_dairy:'Молочные продукты',exclude_pork:'Свинина'})){
    assert.equal(!isRecipeAllowed(r,profile([token])),r.tags.includes(label),r.id+' '+token);
  }
}
assert.equal(recipes.filter(r=>r.time<=15 && isRecipeAllowed(r,profile(tokens))).length,3);
assert.equal(new Set(recipes.map(r=>r.id)).size,9);
const dist='dist';
if(fs.existsSync(dist)){
  const needles=recipes.flatMap(r=>[r.id,r.title]).filter(s=>!jan.some(r=>r.title===s) && !prior.some(r=>r.title===s));
  for(const name of fs.readdirSync(dist,{recursive:true})){
    if(!/\.(js|json|html)$/.test(name))continue;
    const content=fs.readFileSync(dist+'/'+name,'utf8');
    assert(!needles.some(s=>content.includes(s)),'Private draft in '+name);
  }
}
fs.mkdirSync('output',{recursive:true});
fs.writeFileSync('output/kitchen-review.json',JSON.stringify({revision:'kitchen-20261216',recipes}));
console.log('Owner review only: 4 corrections, 5 quick options, 36 portion calculations.');
