const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');

test('Honesty baseline and removal of simulated services (P08)', async (t) => {
  const appContent = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf-8');
  const pilotContent = fs.readFileSync(path.join(ROOT, 'src/PilotApp.tsx'), 'utf-8');
  const foodAppContent = fs.readFileSync(path.join(ROOT, 'src/ui/food-first/FoodFirstApp.tsx'), 'utf-8');
  const pageContent = fs.readFileSync(path.join(ROOT, 'src/pages/PrivateSupportPage.tsx'), 'utf-8');

  await t.test('legacy App.tsx monolith is retired and delegates strictly to PilotApp', () => {
    assert.match(appContent, /import PilotApp from '\.\/PilotApp'/);
    assert.match(appContent, /return <PilotApp \/>;/);
    for (const retired of ['#/legacy', 'useStore', 'carbs: 6.4', 'Мария ответит', 'Отправить всем']) {
      assert.ok(!appContent.includes(retired), `App.tsx must not retain legacy code: ${retired}`);
    }
  });

  await t.test('active app contains no simulated OCR or fake broadcast controls', () => {
    for (const [name, content] of [['PilotApp.tsx', pilotContent], ['FoodFirstApp.tsx', foodAppContent]]) {
      assert.ok(!content.includes('carbs: 6.4, sugar: 4.2'), `${name} must not simulate OCR numbers`);
      assert.ok(!content.includes('Отправить всем'), `${name} must not contain fake broadcast button`);
      assert.ok(!content.includes('Мария ответит'), `${name} must not contain fake nutritionist persona`);
    }
  });

  await t.test('PrivateSupportPage is honest and wired into active PilotApp/FoodFirstApp without simulated sending', () => {
    assert.ok(pilotContent.includes('<PrivateSupportPage'), 'PilotApp must render PrivateSupportPage');
    assert.ok(foodAppContent.includes('<PrivateSupportPage'), 'FoodFirstApp must render PrivateSupportPage');
    assert.ok(pageContent.includes('ничего не отправлено'));
    assert.ok(pageContent.includes('keto_balance_userbot?start=question'));
    for (const forbidden of ['setTimeout', 'msgs.push', 'type="file"', 'Мария ответит']) {
      assert.ok(!pageContent.includes(forbidden), `PrivateSupportPage must not contain ${forbidden}`);
    }
  });
});
