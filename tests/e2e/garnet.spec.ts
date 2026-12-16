import {test, expect, activateSyntheticPremium, passNewUserStartGate} from './pilot.fixture';

for (const width of [320,360,390,393,427]) {
  test('Garnet kitchen and saved purchases '+width, async ({createSession}, info)=>{
    const {page,user}=await createSession({id:Date.now()%1000000000,first_name:'Demo'},
      {viewport:{width,height:width===320?568:844},theme:width%2?'dark':'light'});
    const id=(s:string)=>page.getByTestId(s);
    const click=(name:string)=>page.getByRole('button',{name,exact:true}).first().click();
    const shot=async(name:string)=>{
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(500);
      await page.screenshot({path:info.outputPath(name+'.png')});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
    };
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto('/');
    await passNewUserStartGate(page);
    await id('submit-settings-btn').click();
    await id('bottom-nav-more').click();
    await page.getByRole('button',{name:/Гранатовый вечер/}).click();
    await page.goto('/');
    await expect(id('food-app-shell')).toHaveAttribute('data-design','garnet');
    if(width===427) await page.addStyleTag({content:'html{font-size:125% !important}'});
    await expect(page.locator('.g-stage img')).toHaveAttribute('src',/garnet/);
    await expect(page.locator('.ff-proof__nav')).toHaveCSS('background-color','rgb(28, 3, 17)');
    await expect(id('bottom-nav-today')).toHaveCSS('color','rgb(255, 153, 110)');
    await expect(page.locator('.ff-proof__brand')).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
    await shot('home');
    await page.locator('.g-dates button').last().click();
    await page.locator('.g-dates button').first().click();
    await page.locator('.g-meta button').click();
    await shot('recipe');
    await page.locator('[aria-controls=editorial-steps]').click();
    await click('Готовим с Ольгой');
    const guide=page.locator('.g-guide');
    await guide.evaluate(el=>el.scrollIntoView({block:'center'}));
    await shot('guide');
    if(width===390){
      const start=guide.getByRole('button',{name:/Таймер/});
      for(let i=0;i<10 && !await start.count();i++) await click('Следующий шаг');
      await start.click();
      await click('Пауза');
      await click('Продолжить');
      await click('Сброс');
      while(await guide.getByText('Следующий шаг').count()) await click('Следующий шаг');
      await click('Завершить готовку');
    }
    await id('app-back-button').click();
    await page.locator('.g-buy').click();
    await click('Открыть список покупок');
    const basket=id('supplies');
    await basket.locator('.purchase').filter({hasText:'Куриное филе'}).locator('button').click();
    await basket.locator('.weigh input').fill('500');
    await click('Сохранить');
    await id('guests-0-4').click();
    await page.reload();
    await page.locator('.g-buy').click();
    const result=id('plan-difference');
    await expect(result).toContainText('Докупить 300 г');
    await expect(result).toContainText('Уже есть 500 г · нужно 800 г');
    await expect(id('guests-1-2')).toHaveAttribute('aria-pressed','true');
    await shot('basket');
    await id('guests-0-2').click();
    await expect(result).toContainText('Останется 100 г');
    if(width===393){
      await id('bottom-nav-menu').click();
      const menu=id('food-menu-screen');
      await expect(menu).toHaveCSS('background-color','rgb(28, 3, 17)');
      await expect(menu.locator('.kb-portion').first()).toHaveCSS('color','rgb(224, 188, 199)');
      await shot('menu');
    }
    if(width!==390)return;
    const read=()=>page.evaluate(uid=>localStorage.getItem('kb:dinner:v1:'+uid),user.id);
    const before=await read();
    await click('Изменить выбор');
    await page.getByRole('button',{name:'Заменить'}).last().click();
    await page.locator('.alternatives .meal-open').first().click();
    expect(await read()).toEqual(before);
    await click('Открыть список покупок');
    expect(await read()).not.toEqual(before);
    await click('Отменить');
    expect(JSON.parse((await read())!)).toEqual(JSON.parse(before!));
    await click('Изменить выбор');
    await click('Убрать');
    await click('Открыть список покупок');
    expect(JSON.parse((await read())!).ids).toHaveLength(1);
    await page.goto('/?tgWebAppStartParam=recipe_k28');
    await expect(page.locator('.editorial-detail')).toContainText('Курица с кабачком');
    await page.goto('/?tgWebAppStartParam=recipe_k9999');
    await expect(page.getByText('Блюдо недоступно')).toBeVisible();
  });
}

for (let mask=0; mask<8; mask++) {
  test('Garnet time and exclusions '+mask,async({createSession})=>{
    const session=await createSession({id:Date.now()%1000000000,first_name:'Demo'});
    await activateSyntheticPremium(session);
    const {page}=session;
    await page.goto('/?design=garnet&screen=supper&quick=1');
    await passNewUserStartGate(page);
    await page.getByTestId('settings-time-0').click();
    for(const [index,name] of ['eggs','dairy','fish'].entries()){
      if(mask & (1<<index))await page.getByTestId('settings-restriction-exclude_'+name).check();
    }
    await page.getByTestId('submit-settings-btn').click();
    if(mask===7){
      await expect(page.getByRole('alert').first()).toContainText('найдено 2');
      for(const name of ['eggs','dairy','fish'])await expect(page.getByTestId('settings-restriction-exclude_'+name)).toBeChecked();
      await page.getByTestId('conflict-two-meals').click();
      for(const name of ['eggs','dairy','fish'])await expect(page.getByTestId('settings-restriction-exclude_'+name)).toBeChecked();
      await page.getByTestId('submit-settings-btn').click();
    }
    const list=page.getByTestId('supper');
    await expect(page.getByTestId('food-app-shell')).toHaveAttribute('data-design','garnet');
    const check=async(quick:boolean)=>{
      const swap=list.getByRole('button',{name:'Заменить'}).first();
      if(await swap.count())await swap.click();
      const texts=await list.locator('.meal-open').allTextContents();
      expect(texts.join(' ')).toContain('Индейка со шпинатом');
      if(mask&1)expect(texts.join(' ')).not.toMatch(/Омлет|тунец|тунцом|Цезарь/i);
      if(mask&2)expect(texts.join(' ')).not.toMatch(/Омлет|Цезарь|тушённая с капустой|квашеной капустой|сливочно/i);
      if(mask&4)expect(texts.join(' ')).not.toMatch(/тунцом|скумбрия|горбуша/i);
      if(quick){
        for(const text of texts)expect(Number(text.match(/(\d+) мин/)?.[1])).toBeLessThanOrEqual(15);
        expect(await swap.count()).toBe(texts.length>2?1:0);
        if(!mask)expect(texts.join(' ')).toContain('Цезарь');
      }else expect(texts.join(' ')).toContain('Курица с кабачком');
      if(await swap.count())await list.getByText('Закрыть подбор').click();
    };
    await list.waitFor();
    await check(true);
    await list.getByText('Показать без лимита времени').click();
    await check(false);
  });
}

test('Garnet keeps owner drafts private for Premium',async({createSession})=>{
  test.setTimeout(65000);
  const session=await createSession({id:Date.now()%1000000000,first_name:'Demo'});
  await activateSyntheticPremium(session);
  const {page}=session;
  await page.goto('/?design=garnet');
  await passNewUserStartGate(page);
  await page.getByTestId('submit-settings-btn').click();
  const response=page.waitForResponse(r=>r.url().endsWith('/api/education/guides'));
  await page.getByTestId('home-open-education').click();
  const result=await response;
  expect(result.status()).toBe(200);
  const {guides}=await result.json();
  expect(guides.every((g:{editorial_status:string})=>g.editorial_status==='approved')).toBe(true);
  await expect(page.getByTestId('education-guides-container')).toBeVisible();
});

test('new client can loosen time only and preview a quick dinner without changing stock',async({createSession})=>{
  const {page,user}=await createSession({id:Date.now()%1000000000,first_name:'Demo'},{viewport:{width:360,height:740}});
  const id=(name:string)=>page.getByTestId(name);
  await page.goto('/?design=garnet&screen=supper');
  await passNewUserStartGate(page);
  await id('settings-restriction-exclude_eggs').check();
  await id('settings-time-15').click();
  await id('conflict-relax-time').click();
  await expect(id('settings-restriction-exclude_eggs')).toBeChecked();
  await id('submit-settings-btn').click();
  await page.getByRole('button',{name:'Открыть список покупок'}).click();
  await id('supplies').getByRole('checkbox').first().check();
  const list=()=>page.evaluate(uid=>localStorage.getItem('kb:dinner:v1:'+uid),user.id);
  const before=await list();
  expect(before).toBeTruthy();
  await page.getByText('Изменить выбор',{exact:true}).click();
  await id('supper').getByText('До 15 минут',{exact:true}).click();
  await expect(id('supper')).toContainText('Нет быстрых вариантов');
  await id('supper').getByText('Показать без лимита времени').click();
  await expect(id('supper')).toContainText('Курица с кабачком');
  expect(await list()).toEqual(before);
  await id('bottom-nav-more').click();
  await expect(page.getByTestId('more-screen')).toBeVisible();
  await expect(page.getByText('Пробная кухня')).toHaveCount(0);
});

test('saved basket never changes position on late owner theme resolution', async({createSession})=>{
  const {page}=await createSession({id:Date.now()%1000000000,first_name:'Demo'},{viewport:{width:390,height:844}});
  await page.route('**/api/catalog*',async route=>{
    const res=await route.fetch();
    const body=await res.json();
    if(body.catalog_id)body.default_design='garnet';
    await route.fulfill({response:res,json:body});
  });
  await page.route('**/api/subscription',async route=>{
    const res=await route.fetch();
    await route.fulfill({response:res,json:{...await res.json(),tier:'owner'}});
  });
  await page.route('**/api/version',async route=>{
    await new Promise(resolve=>setTimeout(resolve,1800));
    await route.fulfill({json:{appStage:'staging'}});
  });
  await page.goto('/');
  await passNewUserStartGate(page);
  await page.getByTestId('submit-settings-btn').click();
  await page.locator('.g-buy').click();
  await page.getByText('Открыть список покупок',{exact:true}).click();
  await page.getByTestId('supplies').waitFor();
  const late=page.waitForResponse(r=>r.url().endsWith('/api/version'));
  await page.reload();
  const button=page.getByRole('button',{name:'Продолжить покупки',exact:true});
  await button.waitFor();
  expect(await page.getByTestId('food-app-shell').getAttribute('data-design')).toBe('garnet');
  await page.evaluate(()=>document.fonts.ready);
  const first=await button.boundingBox();
  await late;
  await expect(page.getByRole('button',{name:'Продолжить покупки',exact:true})).toBeVisible();
  const last=await button.boundingBox();
  expect(Math.abs(first!.y-last!.y)).toBeLessThan(2);
  await button.click();
  await expect(page.getByTestId('supplies')).toBeVisible();
  await page.getByTestId('bottom-nav-more').click();
  await page.getByRole('button',{name:/Гранатовый вечер/}).click();
  await page.goto('/');
  await page.getByTestId('food-today').waitFor();
  await expect(page.locator('.g-buy')).toHaveCount(0);
});
