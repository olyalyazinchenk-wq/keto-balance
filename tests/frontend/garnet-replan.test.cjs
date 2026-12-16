const {test} = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');

function load(name, deps = {}) {
  const file = path.join(__dirname, '../../src/ui/food-first', name + '.ts');
  const {outputText} = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS}
  });
  const exports = {};
  new Function('exports','require',outputText)(exports, id => {
    if (!deps[id]) throw Error('Unexpected dependency: '+id);
    return deps[id];
  });
  return exports;
}
const amounts = load('shoppingFromMenu');
const api = load('basket', {'./shoppingFromMenu':amounts});
const {basket, remember, resizeDinner, replanDinner} = api;
const {dinnerLabel, restoreDinner} = load('dinnerPlan', {'./basket':api,'./model':{}});
function dish(id, lines) {
  return {id, portionsVariants:Object.fromEntries([1,2,3,4].map(n=>[n,{
    ingredients:lines(n).map(([name,amountLabel])=>({name,amountLabel}))
  }]))};
}
const options = [
  dish('a', n=>[['Курица',n*200+' г'],['Соль','по вкусу']]),
  dish('b', ()=>[['Масло','20 мл'],['Укроп','пучок']]),
  dish('c', n=>[['курица',n*0.2+' кг'],['Масло','20 г'],['Соль','по вкусу']]),
  dish('d', ()=>[['Рыба','1 шт.']])
];
test('replacing both dinners carries compatible purchases only and keeps undo source intact', ()=>{
  let saved={ids:['a','b'],portions:2,have:[],startDate:'2026-12-31'};
  for (const row of basket(saved, options)) {
    saved = remember(saved, row, row.name==='Курица' ? 500 : row.total || 1);
  }
  const snapshot = JSON.stringify(saved);
  const {next,removed} = replanDinner(saved,{...saved,ids:['c','d'],portions:4,counts:[4,2]},options);
  assert.equal(JSON.stringify(saved), snapshot);
  assert.deepEqual(removed,['Масло · 20 мл','Укроп · пучок']);
  const restored = restoreDinner(JSON.parse(JSON.stringify(next)), options);
  const [meat,oil,salt] = basket(restored, options);
  assert.deepEqual([meat.total,meat.stock,meat.missing],[800,500,300]);
  assert.equal(oil.stock,0);
  assert.ok(salt.done);
  const resized = resizeDinner(restored,0,2);
  assert.deepEqual(resized.counts,[2,2]);
  assert.equal(basket(resized,options)[0].missing,0);
  assert.equal(basket(saved,options)[2].stock,20);
  assert.throws(()=>replanDinner(saved,{...saved,ids:['missing']},options));
});
test('calendar anchors survive restoration, including the turn of the year', ()=>{
  const plan = restoreDinner({ids:['a','b'],portions:2,have:[],startDate:'2026-12-31'},options);
  const first = new Date(2026,11,31,23,59);
  const second = new Date(2027,0,1,0,1);
  assert.equal(dinnerLabel(plan,1,first),'Завтра');
  assert.equal(dinnerLabel(plan,1,second),'Сегодня');
  assert.match(dinnerLabel(plan,0,second),/31.*2026/);
  assert.equal(restoreDinner({...plan,startDate:'2026-02-30'},options).startDate,undefined);
});
