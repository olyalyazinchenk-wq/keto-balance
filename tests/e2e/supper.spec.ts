import { test, expect, passNewUserStartGate, activateSyntheticPremium } from './pilot.fixture';

// Requires a loopback pilot_test_server with the released catalog, not the five synthetic breakfasts.
test.skip(process.env.KETO_RELEASE_SUPPER !== '1', 'Use the release catalog for this journey');
for (const width of [375, 320, 390]) {
  test('two dinners and a local trial '+width,async({createSession}, info)=>{
    const {page}=await createSession({id:Date.now()%1000000000,first_name:'Demo'},{viewport:{width,height:width===320?568:812}});
    const id=(s:string)=>page.getByTestId(s);
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    const shot=async (name:string)=>{
      await page.evaluate(()=>document.fonts.ready);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
      await page.screenshot({path:info.outputPath(name+'.png')});
    };
    if(width===320) await page.emulateMedia({ reducedMotion:'reduce' });
    if(width===390) await page.route('**/api/catalog*',async route=>{
      await new Promise(r=>setTimeout(r,1300));await route.continue();
    });
    await page.goto('/');
    await passNewUserStartGate(page);
    await id('submit-settings-btn').click();
    await id('food-today').waitFor();
    await page.waitForTimeout(350);
    await shot('home');
    await button('Выбрать ужины').click();
    const supper=id('supper');
    await shot('choice');
    await expect(supper).toContainText('Курица с кабачком');
    await button('1').click();
    await expect(supper).toContainText('200 г');
    await button('2').click();
    await expect(supper).toContainText('400 г');
    await button('Рецепт').first().click();
    await expect(id('recipe-portions-2x')).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('.editorial-detail-photo')).toBeVisible();
    await id('app-back-button').click();
    await button('Заменить').first().click();
    await page.getByRole('searchbox').fill('гранатовый щербет');
    await expect(supper).toContainText('Других блюд по запросу нет');
    await button('Закрыть подбор').click();
    await button('Открыть список покупок').click();
    const items=id('supplies').locator('.purchase');
    const herbs=items.filter({hasText:'Зелень'});
    await expect(herbs).toHaveCount(1);
    await expect(herbs).toContainText('40 г');
    await expect(items.filter({hasText:'Оливковое масло'})).toContainText('3 ст. л.');
    await herbs.click();
    const duration = await herbs.locator('input').evaluate(node => getComputedStyle(node).animationDuration);
    expect(duration).toBe(width === 320 ? '0s' : '0.18s');
    await page.waitForTimeout(230);
    await shot('list');
    await page.reload();
    await button('Продолжить покупки').click();
    await expect(herbs.locator('input')).toBeChecked();
    await page.evaluate(() => window.addEventListener('kb:trial-completed', () => performance.mark('trial')));
    const writes:string[]=[];
    page.on('request',req=>{if(req.method()!=='GET')writes.push(req.url())});
    await button('Хочу меню под свою семью').click();
    await page.getByText('Готовить одно блюдо на всех').click();
    await button('Проверить заявку').click();
    await expect(id('trial')).toContainText('Пробная заявка готова');
    expect(writes).toEqual([]);
    expect(await page.evaluate(() => performance.getEntriesByName('trial').length)).toBe(1);
    await shot('trial');
    await id('app-back-button').click();
    await expect(herbs.locator('input')).toBeChecked();
  });
}

test('restrictions apply to replacement and stored plan',async({createSession})=>{
  const session=await createSession({id:Date.now()%1000000000,first_name:'Demo'});
  const {page,user}=session;
  await page.goto('/?screen=supper');
  await passNewUserStartGate(page);
  await page.getByTestId('settings-restriction-exclude_eggs').check();
  await page.evaluate(uid => localStorage.setItem('kb:dinner:v1:'+uid,JSON.stringify({ids:['k8','k9'],portions:2,have:[]})), user.id);
  await page.getByTestId('submit-settings-btn').click();
  await expect(page.getByTestId('supper')).toContainText('Состав доступных блюд изменился');
  await expect(page.getByTestId('supper')).not.toContainText('Салат с тунцом');
  await expect(page.getByTestId('supper')).not.toContainText('Котлеты из индейки');
  await expect(page.getByTestId('supper')).toContainText('Курица с кабачком');
  await page.reload();
  await expect(page.getByTestId('supper')).toContainText('Курица с кабачком');
  await page.goto('/?screen=recipe&recipe=k9');
  await expect(page.getByTestId('recipe-unavailable-notice')).toBeVisible();
});

test('quick intent, ingredient search, steps back and all five photos',async({createSession})=>{
  const {page}=await createSession({id:Date.now()%1000000000,first_name:'Demo'},{viewport:{width:360,height:660}});
  await page.goto('/?screen=supper&quick=1&people=4');
  await passNewUserStartGate(page);
  await page.getByTestId('submit-settings-btn').click();
  await expect(page.getByRole('button',{name:'4',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByTestId('supper')).not.toContainText('Курица с кабачком');
  await page.getByTestId('bottom-nav-catalog').click();
  const catalog=page.getByTestId('editorial-catalog');
  const rows=catalog.locator('.editorial-recipe-row');
  await expect(rows).toHaveCount(5);
  for(const row of await rows.all()){
    await row.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
    await expect.poll(()=>row.locator('img').evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBeGreaterThan(0);
    const y=await page.evaluate(()=>scrollY);
    await row.click();
    await expect.poll(()=>page.locator('.editorial-detail-photo').evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBeGreaterThan(0);
    await page.getByTestId('app-back-button').click();
    await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(y);
  }
  await catalog.getByRole('searchbox').fill('фарш');
  await expect(rows).toHaveCount(1);
  await rows.click();
  await page.getByTestId('app-back-button').click();
  await expect(catalog.getByRole('searchbox')).toHaveValue('фарш');
});

test('bad device data and unavailable storage do not hide the list',async({createSession})=>{
  const {page}=await createSession({id:Date.now()%1000000000,first_name:'Demo'});
  await page.addInitScript(()=>{
    const read=Storage.prototype.getItem, write=Storage.prototype.setItem;
    Storage.prototype.getItem=function(k){return k.includes('kb:dinner') ? '{' : read.call(this,k)};
    Storage.prototype.setItem=function(k,v){if(k.includes('kb:dinner')) throw Error();write.call(this,k,v)};
  });
  await page.goto('/?screen=supper');
  await passNewUserStartGate(page);
  await page.getByTestId('submit-settings-btn').click();
  await expect(page.getByTestId('supper')).toContainText('Не удалось прочитать');
  await page.getByRole('button',{name:'Открыть список покупок'}).click();
  await expect(page.getByTestId('supplies')).toContainText('Память устройства недоступна');
  await expect(page.getByTestId('supplies')).toContainText('400 г');
});

test('empty quick selection, replacement and another user in the same browser', async ({createSession})=>{
  const {page}=await createSession({id:Date.now()%1000000000,first_name:'Demo'});
  await page.goto('/?screen=supper&quick=1');
  await passNewUserStartGate(page);
  await page.getByTestId('settings-restriction-exclude_eggs').check();
  await page.getByTestId('submit-settings-btn').click();
  await expect(page.getByTestId('supper')).toContainText('Нет быстрых вариантов');
  await page.getByText('Показать без лимита времени').click();
  await page.getByText('Открыть список покупок').click();
  await expect(page.getByTestId('supplies')).toContainText('400 г');
  // Confirm a different loopback demo identity cannot see the previous selection.
  const other = Date.now()%1000000000;
  const second = await page.context().browser()!.newContext({storageState:{
    cookies:[], origins:(await page.context().storageState()).origins.map(entry=>({
      ...entry,localStorage:entry.localStorage.filter(item=>item.name.startsWith('kb:dinner:')),
    })),
  }});
  try {
    const fresh=await second.newPage();
    await fresh.goto(process.env.BASE_URL+'/?demo_user='+other+'&screen=supplies');
    await passNewUserStartGate(fresh);
    await fresh.getByTestId('submit-settings-btn').click();
    await expect(fresh.getByTestId('supplies')).toContainText('Сохранённых ужинов пока нет');
    await fresh.getByRole('button',{name:'Выбрать ужины'}).click();
    await fresh.getByRole('button',{name:'Заменить'}).first().click();
    await fresh.locator('.alternatives button').filter({hasText:'Котлеты из индейки'}).click();
    await fresh.getByText('Открыть список покупок').click();
    await expect(fresh.getByTestId('supplies')).toContainText('300 г');
  } finally { await second.close(); }
});

test('all accessible keto photos open in list and detail',async({createSession})=>{
  const session=await createSession({id:Date.now()%1000000000,first_name:'Demo'},{viewport:{width:390,height:800}});
  await activateSyntheticPremium(session);
  const {page}=session;
  await page.goto('/?screen=catalog');
  await passNewUserStartGate(page);
  await page.getByTestId('settings-time-0').click();
  await page.getByTestId('submit-settings-btn').click();
  const rows=page.locator('.editorial-recipe-row:visible');
  await rows.first().waitFor();
  const count=await rows.count();
  expect(count).toBeGreaterThan(5);
  console.log('Visible catalog without time limit',count);
  for(const row of await rows.all()){
    await row.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
    const thumbnail=row.locator('img');
    await expect.poll(()=>thumbnail.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBeGreaterThan(0);
    const src=await thumbnail.getAttribute('src');
    await row.click();
    const photo=page.locator('.editorial-detail-photo');
    await expect(photo).toHaveAttribute('src',src!);
    await expect.poll(()=>photo.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBeGreaterThan(0);
    await page.getByTestId('app-back-button').click();
  }
});

for (const width of [320,375,390]) {
  test('only today changes, shopping remembers the amounts '+width, async ({createSession}, info)=>{
    const {page}=await createSession({id:Date.now()%1000000000,first_name:'Demo'},{viewport:{width,height:812}});
    if(width===320)await page.emulateMedia({reducedMotion:'reduce'});
    const id=(s:string)=>page.getByTestId(s);
    const basket=id('supplies');
    const row=(s:string)=>basket.locator('.purchase').filter({hasText:s});
    const change=async(n:number)=>{
      await id('guests-0-'+n).click();
      await expect(id('guests-1-2')).toHaveAttribute('aria-pressed','true');
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
    };
    await page.goto('/');
    await passNewUserStartGate(page);
    await id('submit-settings-btn').click();
    await page.getByText('Выбрать ужины',{exact:true}).first().click();
    await page.getByText('Открыть список покупок',{exact:true}).click();
    await expect(basket.locator('.purchase')).toHaveCount(8);
    for(const checkbox of await basket.getByRole('checkbox').all())await checkbox.check();
    await expect(basket.getByRole('status')).toContainText('Всё собрано');
    await page.evaluate(()=>window.scrollTo(0,0));
    await change(4);
    await expect(basket.getByRole('status')).toContainText('Осталось купить · 4');
    for(const [food,extra] of [['Куриное филе','400 г'],['Кабачок','1 шт.'],['масло','2 ст. л.'],['Зелень','20 г']]){
      await expect(row(food).locator('.amount b')).toHaveText(extra);
    }
    for(const food of ['Огурцы','Яйца','Тунец']) await expect(row(food).getByRole('checkbox')).toBeChecked();
    await page.screenshot({path:info.outputPath('guests.png')});
    await change(3);
    await expect(row('Кабачок').locator('.amount b')).toHaveText('0,5 шт.');
    await expect(row('Зелень').locator('.amount b')).toHaveText('10 г');
    await change(2);
    await expect(basket.getByRole('status')).toContainText('Всё собрано');
    await change(4);
    const chicken=row('Куриное филе');
    await chicken.locator('button').click();
    const form=basket.locator('.weigh');
    await form.locator('input').fill('-1');
    await expect(form.getByText('Сохранить')).toBeDisabled();
    await form.locator('input').fill('500');
    await form.getByText('Сохранить').click();
    await expect(chicken.locator('.amount b')).toHaveText('300 г');
    await chicken.getByRole('checkbox').check();
    await change(3);
    await expect(basket.getByRole('status')).toContainText('Останется 200 г');
    await basket.getByText('Отменить').click();
    await expect(id('guests-0-4')).toHaveAttribute('aria-pressed','true');
    await change(3);
    await page.reload();
    await page.getByText('Продолжить покупки',{exact:true}).click();
    await expect(basket.getByRole('status')).toContainText('Останется 200 г');
    await basket.getByRole('button',{name:/Сегодня.*открыть рецепт/}).click();
    await expect(id('recipe-portions-3x')).toHaveAttribute('aria-pressed','true');
    await id('app-back-button').click();
    await expect(id('guests-1-2')).toHaveAttribute('aria-pressed','true');
  });
}

for (const width of [320, 375, 390]) {
  test('release: 500 g before guests, Telegram back, restart '+width, async ({createSession}, info)=>{
    const {page}=await createSession({id:Date.now()%1000000000,first_name:'Shopper'},
      {viewport:{width,height:812},theme:width===375?'dark':'light'});
    const id=(s:string)=>page.getByTestId(s);
    const button=(name:string)=>page.getByRole('button',{name,exact:true}).first();
    if(width===320) await page.emulateMedia({reducedMotion:'reduce'});
    await page.addInitScript(()=>{
      const tg=(window as any).Telegram.WebApp;
      tg.isVersionAtLeast=()=>true;
      tg.safeAreaInset={top:12,bottom:14,left:0,right:0};
      tg.contentSafeAreaInset={top:9,bottom:3,left:0,right:0};
      tg.initDataUnsafe.start_param='supper';
      const callbacks=new Set<()=>void>();
      tg.BackButton.onClick=(f:()=>void)=>callbacks.add(f);
      tg.BackButton.offClick=(f:()=>void)=>callbacks.delete(f);
      (window as any).nativeBack=()=>{if(callbacks.size!==1)throw Error('duplicate or missing native handler');[...callbacks][0]()};
    });
    if(width===390) await page.route('**/api/catalog*',async route=>{
      await new Promise(r=>setTimeout(r,950));await route.continue();
    });
    await page.goto('/');
    await passNewUserStartGate(page);
    await id('submit-settings-btn').click();
    await id('supper').waitFor();
    if(width===320)await page.evaluate(()=>{document.documentElement.style.fontSize='21px'});
    const fits=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
    await fits();
    await button('Открыть список покупок').click();
    const basket=id('supplies');
    await expect(basket).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-kb-theme', width===375?'dark':'light');
    expect(await page.locator('.ff-proof__header').evaluate(x=>parseInt(getComputedStyle(x).paddingTop))).toBeGreaterThanOrEqual(21);
    const chicken=basket.locator('.purchase').filter({hasText:'Куриное филе'});
    await chicken.locator('button').click();
    await page.setViewportSize({width,height:420});
    const input=basket.locator('.weigh input');
    await input.fill('500');
    await expect(input).toBeFocused();
    await expect(page.getByTestId('bottom-nav-catalog')).toBeHidden();
    await fits();
    await button('Сохранить').click();
    await expect(input).toHaveCount(0);
    await expect(id('plan-difference')).toContainText('Останется 100 г');
    await page.setViewportSize({width,height:812});
    await page.evaluate(()=>window.scrollTo(0,0));
    const order=()=>basket.getByRole('checkbox').evaluateAll(els=>els.map(e=>e.getAttribute('aria-label')));
    const initial=await order();
    await id('guests-0-4').click();
    const result=id('plan-difference');
    await expect(result).toContainText('Докупить 300 г');
    await expect(result).toContainText('Уже есть 500 г · нужно 800 г');
    await expect(result).toContainText('Завтра без изменений · 2 порции');
    expect(await order()).toEqual(initial);
    await expect(id('guests-1-2')).toHaveAttribute('aria-pressed','true');
    if(width===320)await expect(result.locator('strong')).toHaveCSS('animation-name','none');
    await fits();
    await page.screenshot({path:info.outputPath('changed-plans-'+width+'.png')});
    await basket.getByRole('button',{name:/Сегодня.*открыть рецепт/}).click();
    await expect(id('recipe-portions-4x')).toHaveAttribute('aria-pressed','true');
    await page.evaluate(()=>(window as any).nativeBack());
    await expect(result).toContainText('Докупить 300 г');
    await page.goto('/?screen=today');
    await expect(id('food-today')).toContainText('докупить 300 г');
    await button('Продолжить покупки').click();
    await expect(result).toContainText('Докупить 300 г');
    await expect(id('guests-1-2')).toHaveAttribute('aria-pressed','true');
    await basket.getByRole('button',{name:/Завтра.*открыть рецепт/}).click();
    await expect(id('recipe-portions-2x')).toHaveAttribute('aria-pressed','true');
  });
}
