import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const { chromium } = createRequire(path.join(root, '../ledGame-platform/package.json'))('playwright');
const cache = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const chrome = (await readdir(cache)).filter(name => /^chromium-\d+$/.test(name)).sort().at(-1);
const output = path.join(root, '.build/secondary-gameplay-hud');
await mkdir(output, { recursive: true });
const server = await createServer({ root, server: { host: '127.0.0.1', port: 0, hmr: false } });
await server.listen();
const browser = await chromium.launch({ executablePath: path.join(cache, chrome, 'chrome-win64/chrome.exe') });
try {
  const page = await browser.newPage({ viewport: { width: 1720, height: 814 } });
  await page.addInitScript(() => {
    window.ledGame = {
      touchGameState: async () => ({ engineState: 'IDLE' }),
      onEngineState(fn) { window.publishGameState = fn; },
    };
  });
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/tests/ui/catalog-library-harness.html', {waitUntil:'domcontentloaded', timeout:120000});
  await page.waitForFunction(() => window.mountComponent);
  await page.addStyleTag({ content: '#app { padding: 0 !important; }' });
  await page.evaluate(async () => { await window.changeTestLocale('zh-CN'); window.mountComponent('SecondaryDisplayView'); });
  await page.getByTestId('secondary-display-idle').waitFor();
  const publish = state => page.evaluate(value => window.publishGameState(value), state);
  async function checkHudMargins(hud) {
    const bounds = await hud.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(bounds.x >= viewport.width * .05 && bounds.y >= viewport.height * .05);
    assert.ok(bounds.x + bounds.width <= viewport.width * .95);
    assert.ok(bounds.y + bounds.height <= viewport.height * .95);
  }
  const challenge = {
    gameType: 'default', engineState: 'RUNNING', currentStageIndex: 1,
    gameTime: { mode: 'LIMITED', remainingMillis: 883000, running: false },
    gameplay: { stageLabel: 'Level 2', life: 10, lifeLimited: true, rewardPoints: 10, targetCount: 70, completedTargetCount: 8 },
  };
  await publish(challenge);
  const hub = page.getByTestId('challenge-hud');
  await hub.getByText('14:43').waitFor();
  await checkHudMargins(hub);
  assert.equal(await hub.locator('.life-icon').count(), 8);
  assert.deepEqual(await hub.locator('.stat-row strong').allTextContents(), ['10', '62']);
  await hub.getByText('奖励积分').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(output, 'challenge.png') });
  await publish({ ...challenge, gameplay: { ...challenge.gameplay, life: 3, completedTargetCount: 69 } });
  await hub.getByText('x3').waitFor();
  assert.deepEqual(await hub.locator('.stat-row strong').allTextContents(), ['10', '1']);
  await publish({ ...challenge, gameplay: { ...challenge.gameplay, lifeLimited: false } });
  await hub.getByText('x∞').waitFor();
  const colors = ['#1400ff','#15ff00','#ff0000','#00ffff','#ffee00','#ff00ff'];
  function rank(count) {
    return { engineState: 'RUNNING', gameType: 'rank', gameplay: { levelLabel: 'Ranking', remainingMillis: 41000,
      players: colors.slice(0,count).map((color,i) => ({ color, playerNumber:i+1, stageScore:i, totalScore:i+10 })) } };
  }
  await publish(rank(2));
  const board = page.getByTestId('secondary-rank-hud');
  await board.getByText('玩家A').waitFor();
  await board.getByText('41').waitFor();
  await checkHudMargins(board);
  assert.deepEqual(await board.locator('.rank-player-score').allTextContents(), ['0','1']);
  await page.screenshot({ path: path.join(output,'rank.png') });
  await publish(rank(6));
  assert.equal(await board.locator('.rank-player').count(), 6);
  await publish({ ...rank(2), engineState: 'PAUSED' });
  await page.getByText('已暂停').waitFor();
  await publish({ ...rank(2), engineState: 'SETTLING', stageOutcome: 'SUCCESS' });
  await page.locator('.result-layer').waitFor();
  await publish({ engineState:'IDLE' });
  await page.getByTestId('secondary-display-idle').waitFor();

  await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T12:00:01Z'));
  const final = page.getByTestId('secondary-rank-final');
  async function finalSnapshot() {
    const gameplay = rank(2).gameplay;
    gameplay.players[0].rank = 2;
    gameplay.players[1].rank = 1;
    return { gameName: 'Rank 测试', expiresAt: await page.evaluate(() => Date.now() + 10_000), gameplay };
  }
  const finished = await finalSnapshot();
  await publish({ engineState: 'STOPPED', rankFinalResult: finished });
  await final.getByRole('heading', { name: '最终排名' }).waitFor();
  assert.deepEqual(await final.locator('.rank-player-card header strong').allTextContents(), ['2P', '1P']);
  await page.clock.runFor(9_000);
  await publish({ engineState: 'IDLE', rankFinalResult: finished });
  await page.clock.runFor(999);
  assert.equal(await final.isVisible(), true);
  await page.clock.runFor(1);
  await page.getByTestId('secondary-display-idle').waitFor();
  await publish({ engineState: 'IDLE', rankFinalResult: finished });
  assert.equal(await final.isVisible(), false);

  for (const next of [challenge, rank(2)]) {
    const previous = await finalSnapshot();
    await publish({ engineState: 'PREPARING', rankFinalResult: previous });
    await final.waitFor();
    await publish({ ...next, engineState: 'STARTING' });
    await final.waitFor({ state: 'hidden' });
    await publish(next);
    await page.getByTestId(next.gameType === 'rank' ? 'secondary-rank-hud' : 'challenge-hud').waitFor();
  }
  console.log('Passed live HUDs, pause, the 10-second final ranking deadline, and early transitions to the next game.');
} finally { await browser.close(); await server.close(); }
