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
      await page.getByTestId('settings-meals-2').click();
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

test('Garnet recovers after two timeouts, then reopens both learning sections',async({createSession})=>{
  test.setTimeout(65000);
  const session=await createSession({id:Date.now()%1000000000,first_name:'Demo'});
  await activateSyntheticPremium(session);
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
  await passNewUserStartGate(page);
  await page.getByTestId('submit-settings-btn').click();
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
