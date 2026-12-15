const {test}=require('node:test');
const assert=require('node:assert/strict');
const {loadTs}=require('../helpers/load-ts.cjs');
const {monthRecipes}=require('../../scripts/month-preview.cjs');
const {generateMenu,replacementCandidates}=loadTs('src/domain/menu.ts');
const {dailyMenuCarbs,KETO_DAILY_CARB_LIMIT}=loadTs('src/core/keto-engine/menuCarbs.ts');
const {previewRecipeNutrition,calculateReviewedRecipeNutrition,dailyNutrition}=loadTs('src/core/keto-engine/recipeNutrition.ts');
const recipes=monthRecipes(), byId=new Map(recipes.map(r=>[r.id,r]));
const ids=plan=>plan.days.flatMap(d=>Object.values(d.slots));
test('Month review: 93 different weighed recipes and 6 bakes, never approved by a calculation',()=>{
  assert.equal(byId.size,93);
  assert.equal(new Set(recipes.map(r=>r.title)).size,93);
  assert.equal(new Set(recipes.map(r=>JSON.stringify([...r.ing].sort()))).size,93);
  assert.equal(recipes.filter(r=>r.tags.includes('Орехи')).length,6);
  for(const r of recipes){
    assert.ok(r.steps.length>=2);
    assert.equal(calculateReviewedRecipeNutrition(r,1).status,'unverified');
    assert.equal(previewRecipeNutrition(r,1).status,'candidate');
    const n=previewRecipeNutrition(r,4);
    assert.equal(n.profile.protein, r.p*4);
    assert.equal(dailyNutrition([n]),null);
    assert.equal(dailyNutrition([previewRecipeNutrition(r,1),undefined]),null);
  }
});
test('Three meals or two: no snacks or recycling in full 28–31 day pool',()=>{
  for(const numDays of [28,29,30,31]) for(const meals of [2,3]) for(const random of [()=>0,()=>0.998,()=>0.42]){
    const plan=generateMenu(recipes,{mode:'keto',meals,numDays,profile:{cookTime:35},random});
    assert.equal(new Set(ids(plan)).size,meals*numDays);
    for(const day of plan.days){
      assert.ok(!day.slots.snack);
      assert.ok(dailyMenuCarbs(Object.values(day.slots).map(id=>byId.get(id)))<=KETO_DAILY_CARB_LIMIT);
      for(const [slot,id] of Object.entries(day.slots))assert.equal(byId.get(id).cat,slot);
    }
  }
});
test('Exclusions govern all days and replacements, including almond flour and animal products',()=>{
  for(const [allergy,forbidden] of [['nuts',/миндал/i],['fish',/скумбр|тунец|лосос|горбуш/i],['eggs',/яйц/i],['dairy',/сыр |творог|сливк|сметан|сливочное/i]]){
    const profile={allergies:[allergy],cookTime:30};
    const plan=generateMenu(recipes,{mode:'keto',meals:3,numDays:31,profile,random:()=>0.21});
    for(const day of plan.days){
      const current=Object.values(day.slots);
      const alt=replacementCandidates(current[0],current,recipes,profile,'breakfast','keto');
      for(const r of [...alt,...current.map(id=>byId.get(id))])assert.ok(r.ing.every(([n])=>!forbidden.test(n)),r.title);
    }
  }
});
test('Existing pool: all 20 unrestricted dishes appear even for two meals, soups and salads included',()=>{
  const old=require('../../catalogs/archive/released-catalog-202611-v1.json').recipes.filter(r=>r.mode==='keto');
  for(const meals of [2,3]){
    const plan=generateMenu(old,{mode:'keto',meals,numDays:31,random:()=>0});
    assert.equal(new Set(ids(plan)).size,20);
    assert.equal(new Set(plan.days.slice(7,11).flatMap(d=>Object.values(d.slots))).size,meals*4);
  }
});
