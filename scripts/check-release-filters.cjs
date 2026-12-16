// Compare the two real selectors on the built catalog and an isolated owner draft.
// Only aggregate counts and recipe IDs can appear in output. No user DB or network.
const {strict: assert} = require('node:assert');
const {spawnSync} = require('node:child_process');
const {loadTs} = require('../tests/helpers/load-ts.cjs');
const {preferencesToUserProfile,RESTRICTION_MAP} = loadTs('src/adapters/pilotState.ts');
const {isRecipeAllowed} = loadTs('src/domain/eligibility.ts');
const {dinnerOptions} = loadTs('src/ui/food-first/dinnerPlan.ts');
const {toRecipeViewModel} = loadTs('src/ui/food-first/recipesAdapter.ts');
const {meetsStandardKetoIngredients} = loadTs('src/domain/ketoMenuPolicy.ts');
const catalog = require('../dist/released-catalog.json');
const published = catalog.recipes.filter(r=>catalog.public_released_ids.includes(r.id));
const draft = require('./month-preview.cjs').monthRecipes();
const recipes = [...published,...draft];
assert(published.length && published.length===catalog.public_released_ids.length);
assert.equal(draft.length,93);
assert.equal(new Set(recipes.map(r=>r.id)).size, recipes.length);
assert(recipes.every(r=>r.mode==='keto'));
assert(draft.every(r=>r.editorial_status==='candidate' && !catalog.released_ids.includes(r.id)));
const tokens=Object.keys(RESTRICTION_MAP).filter(t=>t.startsWith('exclude_')).sort();
assert.equal(tokens.length,7);
const profiles=[];
for(let mask=0;mask<2**tokens.length;mask++){
  const restrictions=tokens.filter((_,i)=>mask & (1<<i));
  for(const prepTimeMax of [0,15,35]){
    profiles.push({confirmed18Plus:true,approach:'keto',restrictions,prepTimeMax,mealsPerDay:2});
  }
}
const python=spawnSync('python',['-B','-c',[
  'import json,sys',
  'from bot.recipe_eligibility import is_recipe_allowed, RESTRICTION_MAP',
  'data=json.load(sys.stdin)',
  'rows=[[r["id"] for r in data["recipes"] if is_recipe_allowed(r, {"settings":p})[0]] for p in data["profiles"]]',
  'print(json.dumps([sorted(RESTRICTION_MAP),rows]))'
].join('\n')],{input:JSON.stringify({profiles,recipes}),encoding:'utf8',env:{...process.env,PYTHONUTF8:'1'},maxBuffer:8000000});
assert.equal(python.status,0,python.stderr);
const [keys,rows]=JSON.parse(python.stdout);
assert.deepEqual(keys,Object.keys(RESTRICTION_MAP).sort());
const dinnerIds=new Set(dinnerOptions(published.filter(meetsStandardKetoIngredients).map(toRecipeViewModel)).map(r=>r.id));
const counts={};
profiles.forEach((settings,i)=>{
  const profile=preferencesToUserProfile(settings);
  const legacy=preferencesToUserProfile({...settings,restrictions:settings.restrictions.map(t=>t.replace('exclude_','no_'))});
  const choices=recipes.filter(r=>isRecipeAllowed(r,profile));
  const ids=choices.map(r=>r.id);
  assert.deepEqual(ids,rows[i],JSON.stringify(settings));
  assert.deepEqual(ids,recipes.filter(r=>isRecipeAllowed(r,legacy)).map(r=>r.id));
  if(settings.prepTimeMax)assert(choices.every(r=>r.time<=settings.prepTimeMax));
  const dinners=ids.filter(id=>dinnerIds.has(id));
  const bins=counts[settings.prepTimeMax]??=[0,0,0,0];
  bins[Math.min(3,dinners.length)]++;
  if(settings.restrictions.length===1 && settings.restrictions[0]==='exclude_dairy'){
    assert(!ids.includes('k14') && !ids.includes('k15'));
  }
  if(settings.restrictions.length===1 && settings.restrictions[0]==='exclude_offal' && !settings.prepTimeMax){
    const baked=draft.filter(r=>r.ing.some(([name])=>name.includes('Запечённая куриная грудка')));
    assert(baked.length && baked.every(r=>ids.includes(r.id)));
    assert(choices.every(r=>!r.ing.some(([name])=>name.includes('сердечки'))));
  }
});
console.log(JSON.stringify({published:published.length,draft:draft.length,profiles:profiles.length,decisions:profiles.length*recipes.length,fullCatalogDinnersByLimit_0_1_2_3plus:counts}));
