const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('private support bridge is honest and wired to the real route', () => {
  const page = fs.readFileSync('src/pages/PrivateSupportPage.tsx', 'utf8');
  const pilot = fs.readFileSync('src/PilotApp.tsx', 'utf8');
  const foodApp = fs.readFileSync('src/ui/food-first/FoodFirstApp.tsx', 'utf8');
  const app = fs.readFileSync('src/App.tsx', 'utf8');

  assert.ok(page.includes('keto_balance_userbot?start=question'));
  assert.ok(page.includes('ничего не отправлено'));
  assert.ok(!page.includes('olga_nutri_med'));
  assert.ok(pilot.includes('<PrivateSupportPage'));
  assert.ok(foodApp.includes('<PrivateSupportPage'));
  assert.match(app, /return <PilotApp \/>;/);

  for (const forbidden of ['setTimeout', 'msgs.push', 'type="file"']) {
    assert.ok(!page.includes(forbidden), `PrivateSupportPage must not contain ${forbidden}`);
  }
});
