import {test, expect, passNewUserStartGate} from './pilot.fixture';
test.skip(process.env.KETO_MONTH_REVIEW_TEST !== '1', 'Separate owner review fixture only');
test('Month, macros, days 8–11, portions and swaps in a synthetic owner session', async ({createSession}) => {
  const {page} = await createSession({id:9515,first_name:'Test'}, {viewport:{width:360,height:800}});
  await page.addInitScript(() => localStorage.setItem('kb:dinner:v1:9515', JSON.stringify({ids:['k28','k8'],portions:2,have:[]})));
  await page.goto('/');
  await passNewUserStartGate(page);
  await expect(page.getByTestId('settings-days-month')).toContainText('Январь');
  await page.getByTestId('settings-days-month').click();
  await page.getByTestId('settings-meals-3').click();
  await page.getByTestId('submit-settings-btn').click();
  await expect(page.getByTestId('food-today')).toBeVisible();
  await expect(page.getByTestId('food-today').getByTestId('daily-net-carbs')).toContainText('ккал');
  await page.getByTestId('bottom-nav-menu').click();
  await page.getByTestId('menu-week-tab-1').click();
  const titles = new Set<string>();
  for(let i=7;i<=10;i++){
    await page.getByTestId('menu-day-tab-'+i).click();
    await expect(page.getByTestId('menu-day-tab-'+i)).toHaveAttribute('aria-selected','true');
    await expect(page.getByTestId('food-menu-screen').getByTestId('daily-net-carbs')).toContainText('ккал');
    await expect(page.getByTestId('food-menu-screen').getByTestId('portion-macros')).toHaveCount(3);
    for(const t of await page.locator('.fm-card h3').allTextContents())titles.add(t);
    if(i===7)await page.screenshot({path:'output/month/day8.png',fullPage:true});
  }
  expect(titles.size).toBe(12);
  await page.getByTestId('replace-slot-btn-breakfast').click();
  await page.getByPlaceholder('Блюдо или продукт').fill('миндал');
  const choice = page.locator('.fm-candidate').filter({hasText:/Миндальная фокачча|Миндальный киш|Миндальные корзиночки/}).filter({has:page.locator('button:enabled')}).first();
  const nextTitle = await choice.locator('strong').innerText();
  const nextId = nextTitle.startsWith('Миндальная фокачча') ? 'kbm03' : nextTitle.startsWith('Миндальный киш') ? 'kbm06' : 'kbm01';
  const saved = page.waitForResponse(response => {
    if (!response.url().endsWith('/api/user') || response.request().method() !== 'PUT') return false;
    const body = response.request().postDataJSON();
    return body.state?.menu?.days?.[10]?.slots?.breakfast === nextId;
  }, {timeout:12000});
  await choice.getByRole('button',{name:'Поставить в план'}).click();
  await expect(page.getByTestId('menu-slot-breakfast')).toContainText(nextTitle);
  const response = await saved;
  expect(response.status()).toBe(200);
  await page.getByTestId('open-recipe-btn-breakfast').click();
  const portion = page.getByTestId('food-recipe-screen').getByTestId('portion-macros');
  const before = await portion.innerText();
  const batch = page.getByTestId('recipe-candidate-nutrition');
  const one = await batch.innerText();
  await page.getByTestId('recipe-portions-4x').click();
  await expect(portion).toHaveText(before);
  await expect(batch).not.toHaveText(one);
  await page.screenshot({path:'output/month/recipe.png',fullPage:true});
  await page.getByTestId('bottom-nav-catalog').click();
  const list = page.getByTestId('editorial-catalog');
  await list.getByRole('button',{name:/Миндальная выпечка/}).click();
  await expect(list.locator('.editorial-recipe-row')).toHaveCount(6);
  await page.getByTestId('bottom-nav-menu').click();
  await expect(page.getByTestId('menu-slot-breakfast')).toContainText(nextTitle);
  await page.reload();
  await page.getByTestId('bottom-nav-menu').click();
  await page.getByTestId('menu-week-tab-1').click();
  await page.getByTestId('menu-day-tab-10').click();
  await expect(page.getByTestId('menu-slot-breakfast')).toContainText(nextTitle);
  await page.getByTestId('bottom-nav-today').click();
  await page.getByRole('button',{name:'Выбрать ужины',exact:true}).click();
  await expect(page.getByTestId('supper').getByTestId('portion-macros')).toHaveCount(2);
  await page.getByRole('button',{name:'Открыть список покупок',exact:true}).click();
  await expect(page.getByTestId('supplies')).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('kb:dinner:v1:9515')!).ids)).toEqual(['k28','k8']);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('kb:dinner:v1:9515:draft:released-catalog-202701-review1')!).ids)).toHaveLength(2);
});

test('Garnet recovers after two timeouts, then reopens both learning sections',async({createSession})=>{
  test.setTimeout(65000);
  const session=await createSession({id:9515,first_name:'Demo'});
  const {page}=session;
  let calls=0;
  await page.route('**/api/education/guides',async route=>{
    if(++calls<=2) {
      // Deliberately leave each request pending until the app aborts it.
      return;
    }
    await route.continue();
  });
  await page.goto('/?design=garnet');
  const gate=page.getByTestId('start-gate-screen');
  await gate.or(page.getByTestId('food-today')).waitFor();
  if(await gate.isVisible()){
    await passNewUserStartGate(page);
    await page.getByTestId('submit-settings-btn').click();
  }
  await expect(page.getByTestId('food-app-shell')).toHaveAttribute('data-design','garnet');
  await page.getByTestId('home-open-education').click();
  const retry=page.getByTestId('guides-retry-btn');
  await expect(retry).toBeVisible({timeout:38000});
  expect(calls).toBe(2);
  await retry.click();
  const loaded=async(kind:string)=>{
    const screen=page.getByTestId(kind+'-screen');
    await expect(screen.getByTestId('education-guides-container')).toBeVisible();
    await expect(screen.locator('[data-testid^="guide-card-"]').first()).toBeVisible();
    await page.getByTestId('app-back-button').click();
  };
  await loaded('education');
  for(const kind of ['guides','education','guides']){
    await page.getByTestId('home-open-'+kind).click();
    await loaded(kind);
  }
  expect(calls).toBe(3);
});

test('owner can inspect draft weights separately from the current meal plan',async({createSession},info)=>{
  const {page}=await createSession({id:9515,first_name:'Demo'},{viewport:{width:360,height:790},theme:'dark'});
  await page.goto('/?design=garnet');
  const gate=page.getByTestId('start-gate-screen');
  await gate.or(page.getByTestId('food-today')).waitFor();
  if(await gate.isVisible()){
    await passNewUserStartGate(page);
    await page.getByTestId('submit-settings-btn').click();
  }
  await page.getByTestId('bottom-nav-more').click();
  const writes:string[]=[];
  page.on('request',r=>{if(r.method()!=='GET')writes.push(r.method())});
  await page.getByRole('button',{name:/Пробная кухня/}).click();
  const kitchen=page.getByTestId('kitchen-review');
  const cards=kitchen.locator('details');
  await expect(cards).toHaveCount(5);
  await page.screenshot({path:info.outputPath('quick.png')});
  await kitchen.getByLabel('Есть готовая грудка').uncheck();
  await expect(cards).toHaveCount(3);
  await kitchen.getByText('Исправленные',{exact:true}).click();
  await kitchen.getByLabel('Редакторский просмотр всех составов').check();
  await expect(cards).toHaveCount(4);
  const fish=cards.first();
  await fish.locator('summary').click();
  await expect(fish).toContainText('Лимонный сок свежий · 10 г');
  await fish.getByRole('button',{name:'2',exact:true}).click();
  await expect(fish).toContainText('Лимонный сок свежий · 20 г');
  await expect(fish).toContainText('Пробный расчёт');
  await fish.evaluate(el=>el.scrollIntoView());
  await page.screenshot({path:info.outputPath('revision.png')});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.getByTestId('app-back-button').click();
  await expect(page.getByTestId('more-screen')).toBeVisible();
  expect(writes).toEqual([]);
});
