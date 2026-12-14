const test = require('node:test');
const assert = require('node:assert/strict');
const {loadTs} = require('../helpers/load-ts.cjs');
const {basket,resizeDinner,remember}=loadTs('src/ui/food-first/basket.ts');
const {restoreDinner,dinnerList}=loadTs('src/ui/food-first/dinnerPlan.ts');
const {RECIPES}=loadTs('src/data/recipes.ts');
const {toRecipeViewModel}=loadTs('src/ui/food-first/recipesAdapter.ts');
const options=RECIPES.filter(r=>['k28','k8'].includes(r.id)).map(toRecipeViewModel);
const plan={ids:['k28','k8'],portions:2,have:[]};
const filled=basket(plan,options).reduce((p,row)=>remember(p,row,row.total||1),plan);

test('each dinner changes independently and inventory is conserved through 16 combinations',()=>{
  for (const a of [1,2,3,4]) for (const b of [1,2,3,4]){
    const current=resizeDinner(resizeDinner(filled,0,a),1,b);
    const rows=dinnerList(current,options);
    const get=s=>rows.find(r=>r.name.startsWith(s));
    assert.equal(get('Куриное филе').total,200*a);
    assert.equal(get('Куриное филе').missing,Math.max(0,200*a-400));
    assert.equal(get('Зелень').total,10*(a+b));
    assert.equal(get('Зелень').stock,40);
    assert.equal(get('Оливковое масло').missing,Math.max(0,a+b/2-3));
    assert.equal(get('Яйца').total,b);
    assert.equal(get('Тунец').total,b/2);
    assert.equal(get('Специи').done,true);
  }
});

test('old checkmarks translate once, not after resizing, revoked recipe and invalid stock are rejected',()=>{
  const legacy={...plan,have:[JSON.stringify(['Куриное филе','400 г']),JSON.stringify(['Зелень (укроп, петрушка)','40 г'])]};
  const migrated=restoreDinner(legacy,options);
  assert.equal(basket(resizeDinner(migrated,0,3),options)[0].missing,200);
  assert.equal(restoreDinner(migrated,options.slice(1)),null);
  for (const invalid of [{stock:{a:-2}},{stock:{a:Infinity}},{counts:[2.5,2]},{counts:[2]},{counts:[2,6]}]){
    assert.equal(restoreDinner({...plan,...invalid},options),null);
  }
});

test('matching names keep incompatible units separate and decimal stock survives changes',()=>{
  const mocks=['250 г','0.5 кг','20 мл'].map((label,i)=>({id:String(i),portionsVariants:{2:{ingredients:[{name:'Продукт',amountLabel:label}]}}}));
  const rows=basket({...plan,ids:['0','1','2']},mocks);
  assert.equal(rows.length,2);
  assert.equal(rows[0].total,750);
  assert.equal(rows[1].total,20);
  const next=remember({...plan,ids:['0','1','2']},rows[0],500.25);
  assert.equal(basket(next,mocks)[0].missing,249.75);
});
