const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('support is reachable before onboarding without opening other sections', () => {
  const pilot = fs.readFileSync('src/PilotApp.tsx', 'utf8');
  const startGate = fs.readFileSync('src/ui/pilot/StartGateScreen.tsx', 'utf8');

  assert.match(pilot, /p\.get\('screen'\) === 'support'/);
  assert.match(pilot, /<PrivateSupportPage/);
  assert.match(startGate, /data-testid="start-open-support-btn"/);
  assert.match(startGate, /onOpenSupport/);
});
