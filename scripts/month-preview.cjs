// Isolated owner review only. Never writes dist, archives or a release manifest.
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('../tests/helpers/load-ts.cjs');
const { previewRecipeNutrition } = loadTs(path.resolve(__dirname, '../src/core/keto-engine/recipeNutrition.ts'));
const usda = require('../docs/release/nutrition-usda-sources-20261113.json');
const names = [
  'Яйца без скорлупы', '', 'Шпинат', 'Сливочное масло без соли', 'Сыр чеддер', 'Сливки жирные 36%', 'Укроп', 'Петрушка',
  'Творог зернёный со сливками', 'Миндальная мука из цельного миндаля, без добавок', 'Сметана около 20%', 'Мякоть авокадо',
  'Оливковое масло','Красный сладкий перец','Куриная грудка без кожи','Брокколи','Лук','Филе атлантической скумбрии',
  'Тунец в воде без жидкости','Огурец с кожицей','Фарш индейки','Кабачок с кожицей','Говяжий фарш 15% жира',
  'Шампиньоны','Куриное бедро без кожи и кости','Филе горбуши','','Белокочанная капуста','','Свиная лопатка без кости',
  'Запечённая куриная грудка без кожи','Салат ромэн','Сыр пармезан тёртый','Бекон обжаренный','Чеснок','Сок лимона',
  'Филе грудки индейки','Говяжий стейк рибай','','Куриные сердечки','','Филе атлантического лосося','','','','','Чёрный перец',
  'Квашеная капуста с рассолом','Питьевая вода'
];
const expected = [171287,168277,168462,173430,173414,170859,172233,170416,172179,170567,171257,171705,171413,170108,171077,170379,170000,175119,173709,168409,171505,169291,171796,169251,173627,175138,168660,169975,173412,167843,171477,169247,171247,168322,169230,167747,174515,172156,171447,171458,169451,175167,167811,168625,172408,173468,170931,169279,173647];
function makeRecipe(line, i) {
  const [minutes, title, weights, ...steps] = line.split('|');
  const id = 'kbm' + String(i+1).padStart(2,'0');
  const keys = new Set();
  const ingredients = weights.split(' ').map((part,index) => {
    const [key, edibleGrams] = part.split(':').map(Number);
    const row = usda.records[key];
    if (!names[key] || keys.has(key) || row.fdcId !== expected[key] || row.carbohydrateBasis !== 'total_by_difference_including_fiber') throw Error(id + ' ' + key);
    keys.add(key);
    const {protein,fat,carbs,fiber} = row.per100g;
    return {index, name:names[key], edibleGrams, amount:edibleGrams+' г',
      foodState:row.description, source:{title:'USDA · '+row.description,url:row.url,recordId:String(row.fdcId),accessedAt:usda.accessedAt},
      per100g:{protein,fat,carbs,fiber,carbohydrateBasis:'total_including_fiber'}};
  });
  const has = (...ids) => ids.some(key => keys.has(key));
  const safety = [];
  if(has(14,20,24,36,39)) safety.push('птица в центре 74 °C');
  if(has(22)) safety.push('говяжий фарш 71 °C');
  if(has(29,37)) safety.push('цельное мясо 63 °C, затем отдых 3 минуты');
  if(has(17,25,41)) safety.push('рыба 63 °C');
  if(has(0)) safety.push('яичное блюдо 71 °C, белок и желток плотные');
  if(/запеканк|гратен|лазанья/i.test(title) || (has(30,33) && /запекай|прогрей|пеки|увари|туши/i.test(steps.join(' ')))) safety.push('запеканка или повторный разогрев 74 °C');
  if(safety.length) steps.push('Проверь готовность термометром. '+safety.join('. ')+'.');
  const recipe = {id,title,mode:'keto',cat:['breakfast','lunch','dinner'][Math.floor(i/31)],time:Number(minutes),serv:1,
    tags:has(9)?['Миндальная выпечка','Орехи']:[], ing:ingredients.map(x=>[x.name,x.amount]),steps,subs:{},
    store:'Готовь на один приём пищи. Срок хранения не проверен.',editorial_status:'candidate',sourceStatus:'candidate',
    nutrition:{schemaVersion:1,status:'candidate',method:'keto-engine-default-v1',recipeId:id,basePortions:1,revision:'month-20261215',ingredients}};
  const n=previewRecipeNutrition(recipe,1);
  if (!n.profile) throw Error(id+' '+n.issues);
  const {calculatedCalories:kcal,protein:p,fat:f,netCarbs:nc}=n.profile;
  return {...recipe,kcal,p,f,nc};
}
function monthRecipes() {
  return fs.readFileSync(path.resolve(__dirname,'../docs/release/month-20261215.txt'),'utf8')
    .trim().split(/\r?\n/).filter(line=>line && !line.startsWith('#')).map(makeRecipe);
}
module.exports={monthRecipes};
if(require.main===module){
  const recipes=monthRecipes();
  const ids=recipes.map(r=>r.id);
  fs.mkdirSync('output/month',{recursive:true});
  fs.writeFileSync('output/month/review.json',JSON.stringify({catalog_id:'released-catalog-202701-review1', catalog_month:'2027-01',
    editorial_status:'draft_for_owner_review',test_only:true,released_ids:ids,owner_review_ids:ids,public_released_ids:[],recipes}));
  if (fs.existsSync('dist/index.html')) {
    fs.cpSync('dist','output/month/owner/app',{recursive:true,filter:file=>!file.endsWith('.json') || file.endsWith('released-catalog.json') || file.endsWith('release.json')});
    fs.mkdirSync('output/month/owner/catalogs/archive',{recursive:true});
    fs.copyFileSync('output/month/review.json','output/month/owner/catalogs/archive/released-catalog-202701-review1.json');
  }
  for (const cat of ['breakfast','lunch','dinner']) {
    const group=recipes.filter(r=>r.cat===cat);
    console.log(cat,group.length,Math.min(...group.map(r=>r.kcal)),Math.max(...group.map(r=>r.kcal)),Math.max(...group.map(r=>r.nc)));
  }
}
