import { cleanOnSuccess } from './lib/clean-test-runtime.cjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, '../ledGame-platform/package.json'));
const { _electron, expect } = require('@playwright/test');
await mkdir(path.join(root, '.build'), { recursive: true });
const data = await mkdtemp(path.join(root, '.build/settings-touch-packaged-'));
cleanOnSuccess(data);
const healthRequests = [];
const member = http.createServer((request, response) => {
  healthRequests.push(request.url);
  response.writeHead(request.url === '/api/health' ? 200 : 404, {'Content-Type':'application/json'});
  response.end('{"status":"UP"}');
});
await new Promise(resolve => member.listen(0, '127.0.0.1', resolve));
const memberPort = member.address().port;
await mkdir(path.join(data, 'settings'), { recursive: true });
await writeFile(path.join(data, 'settings/application.json'), JSON.stringify({ memberPlatformPort: memberPort, mode: 'debug', entryMethod: 'touch' }));
const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port; await new Promise(resolve => server.close(resolve));
const env = { ...process.env, LED_USER_DATA_DIR: data, LED_DEBUG_TCP_PORT: '0', LED_PORTABLE_BACKEND_PORT: String(port), LED_ROOM_CONNECTION_ENABLED: 'false', ELC408_ENABLED: 'false', LED_DISABLE_DEVTOOLS: '1' };
delete env.ELECTRON_RUN_AS_NODE;
let app, page;
const passed = [];
async function launch() {
  app = await _electron.launch({ executablePath: path.join(root, 'release/win-unpacked/LED Game.exe'), env, timeout: 90000 });
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    page = app.windows().find(window => !window.isClosed() && window.url().includes('/dist/index.html') && !window.url().includes('window='));
    if (page && await page.getByTestId('game-menu-button').count()) {
      await page.locator('.game-category-heading').waitFor();
      await expect.poll(() => page.evaluate(async () => (await window.ledGame.backendStatus()).status), { timeout: 90000 }).toBe('ready');
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Packaged main window did not become ready');
}
async function selectGames() {
  await page.getByTestId('game-menu-button').click();
  await page.getByRole('menuitem', { name: '游戏列表', exact: true }).click();
  await page.locator('.game-card').first().waitFor();
}
async function findWindow(kind) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const window = app.windows().find(window => window.url().includes(`window=${kind}`));
    if (window) return window;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Missing ${kind} window`);
}
try {
  const config = JSON.parse(await readFile(path.join(root, 'release/win-unpacked/elc408/conf.json'), 'utf8'));
  const wiring = JSON.parse(await readFile(path.join(root, 'release/win-unpacked/elc408/wiring.json'), 'utf8'));
  assert.equal(config.rgbMode, 'GRB'); assert.equal(config.tcpServerPort, 3003);
  assert.equal(wiring.width, 16); assert.equal(wiring.height, 36);
  passed.push('打包默认 GRB、16×36、3003；网卡选择配置保留');
  await launch();
  const connection = await (await fetch(`http://127.0.0.1:${port}/api/member-platform/connection`)).json();
  assert.equal(connection.port, memberPort);
  await page.locator('.nav-tab').filter({ hasText: /^配置$/ }).click();
  await page.locator('.application-settings-field input').first().fill('验收标题');
  const settingInput=label=>page.locator('.application-settings-field').filter({has:page.locator('span').filter({hasText:new RegExp('^'+label+'(?:\\s*\\*)?$')})}).locator('input');
  await settingInput('副屏上标题').fill('上标题验收');await settingInput('副屏下标题').fill('下标题验收');
  assert.equal(await page.locator('input[maxlength="12"]').getAttribute('type'),'text');
  assert.equal(await page.locator('input[maxlength="12"]').inputValue(),'888888');
  await page.locator('input[maxlength="12"]').fill('12ab');
  assert.equal(await page.locator('.application-settings-save').isDisabled(),true);
  assert.equal(await page.locator('input[maxlength="12"]').getAttribute('aria-invalid'),'true');
  await page.locator('input[maxlength="12"]').fill('12345678');
  await page.locator('input[min="32"]').nth(1).fill('120');await page.locator('input[min="32"]').nth(2).fill('48');
  await page.getByRole('spinbutton', { name: /返回首页倒计时/ }).fill('37');
  const readyCountdown = page.getByRole('spinbutton', { name: /触屏就绪倒计时/ });
  assert.equal(await readyCountdown.inputValue(), '5');
  await readyCountdown.fill('3');
  await page.locator('select:has(option[value=coin])').selectOption('coin');await page.locator('input[max="999"]').fill('3');
  assert.equal(await page.locator('input[max="65535"]').count(), 0);
  assert.equal(await page.locator('.application-settings-panel small').count(),0);
  assert.equal(await page.locator('select').filter({has:page.locator('option[value="debug"]')}).count(),0);
  assert.equal(await page.evaluate(async()=> (await window.appSettings.get()).mode),'game');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.waitForFunction(async () => (await window.appSettings.get()).navigationTitle === '验收标题');
  assert.equal(await page.locator('.window-titlebar-title').innerText(), 'LED Game');
  assert.equal(await page.locator('.app-brand-title').innerText(), '验收标题');
  assert.equal(await page.locator('input[maxlength="12"]').inputValue(),'12345678');
  assert.equal(await page.evaluate(async () => (await window.appSettings.get()).memberPlatformPort), memberPort);
  const settings=await page.evaluate(()=>window.appSettings.get());assert.equal(settings.secondaryIdlePromptText,'上标题验收');assert.equal(settings.secondaryIdleSubtitleText,'下标题验收');assert.equal(settings.coinCount,3);
  assert.equal(settings.secondaryIdlePromptFontSize,120);assert.equal(settings.secondaryIdleSubtitleFontSize,48);assert.equal(settings.touchPreparationTimeoutSeconds,37);
  assert.equal(settings.touchReadyCountdownSeconds, 3);
  await page.getByRole('button', {name:'测试连接',exact:true}).click();
  await page.getByText('会员管理端可访问', {exact:true}).waitFor();
  // The room WebSocket may connect in the background; the connection-test API
  // itself must use only the public health endpoint.
  assert.deepEqual(healthRequests.filter(url => url.startsWith('/api/')), ['/api/health']);
  await page.screenshot({ path: path.join(data, 'settings.png') });
  passed.push('真实 EXE 配置保存、隐藏端口及旧自定义端口保留');
  await page.locator('.nav-tab').filter({ hasText: /^帮助/ }).click();
  await page.getByRole('menuitem').filter({ hasText: '调试助手' }).click();
  assert.equal(await page.getByRole('tab').count(), 0);
  assert.equal(await page.locator('.elc408-wiring-panel').count(),0);
  assert.equal(await page.getByRole('combobox', { name: 'RGB 线序', exact: true }).inputValue(), 'GRB');
  await page.screenshot({ path: path.join(data, 'assistant.png') });
  passed.push('真实 EXE 调试助手无重复布线、调试默认 GRB');
  if(process.argv.includes('--settings-only')) {
    await app.close();app=null;await launch();
    const reopened=await page.evaluate(()=>window.appSettings.get());
    assert.equal(reopened.secondaryIdlePromptText,'上标题验收');assert.equal(reopened.secondaryIdleSubtitleText,'下标题验收');assert.equal(reopened.coinCount,3);
    assert.equal(reopened.touchExitPassword,'12345678');assert.equal(reopened.secondaryIdlePromptFontSize,120);assert.equal(reopened.secondaryIdleSubtitleFontSize,48);assert.equal(reopened.touchPreparationTimeoutSeconds,37);
    assert.equal(reopened.touchReadyCountdownSeconds, 3);
    passed.push('重启后副屏上下标题和投币数量持久化');
    await page.evaluate(()=>window.secondaryDisplay.open());const secondary=await findWindow('secondary');
    await secondary.locator('.secondary-subtitle').waitFor();assert.deepEqual(await secondary.locator('.touch-idle-title-face, .secondary-subtitle').allTextContents(),['上标题验收','下标题验收']);
    assert.equal(await secondary.locator('.touch-idle-prompt').evaluate(node => node.style.getPropertyValue('--idle-prompt-font-size')), '120px');
    assert.equal(await secondary.locator('.secondary-subtitle').evaluate(node => node.style.getPropertyValue('--subtitle-size')), '48px');
    await page.evaluate(()=>window.ledGame.enterGameFlow({mode:'game'}));const touch=await findWindow('touch');
    await touch.locator('.touch-language-trigger').waitFor();
    assert.equal(await touch.evaluate(async () => (await window.appSettings.get()).touchReadyCountdownSeconds), 3);
    for(const language of ['zh-CN','en-US']){await touch.locator('.touch-language-trigger').click();await touch.locator(`.touch-language-dialog input[value="${language}"]`).click();await touch.locator('.touch-language-dialog').waitFor({state:'hidden'});}
    await touch.locator('.touch-exit-edge').dispatchEvent('pointerup',{pointerType:'mouse',button:0});await touch.locator('.touch-exit-caret').waitFor();
    for(const digit of '12345678')await touch.locator('.touch-exit-grid').getByRole('button',{name:digit,exact:true}).click();
    assert.equal((await touch.locator('.touch-exit-code').innerText()).trim(),'••••••••');
    passed.push('真实副屏两行标题，Touch语言选择自动关闭、空光标与8位密码遮蔽输入');
  } else {
  await selectGames();
  const id = Number(await page.locator('.game-card').first().getAttribute('data-id'));
  await page.evaluate(() => window.ledGame.enterGameFlow({ mode: 'debug' }));
  const touch = await findWindow('touch');
  await touch.locator('.touch-shell[data-state="IDLE"]').waitFor();
  assert.equal(app.windows().filter(w=>w.url().includes('window=debug')).length,0);
  assert.equal(await touch.locator('.touch-shell').evaluate(node=>node.classList.contains('touch-game-presentation')),true);
  await touch.screenshot({ path: path.join(data, 'touch-idle.png') });
  await page.evaluate(async id => {
    const prepared = (await window.ledGame.createPreparation()).data;
    if (prepared.preparation.options.runtimeMode !== 'PRODUCTION') throw new Error('普通游戏准备必须使用生产模式');
    await window.ledGame.selectPreparationGame(prepared.preparation.sessionId, id);
  }, id);
  await touch.getByTestId('game-player-count-1').click();
  assert.equal(await touch.getByTestId('game-player-next').count(),0);
  await touch.getByTestId('game-carousel').waitFor();
  const category=touch.locator(`[data-testid^="game-category-"][data-game-ids~="${id}"]`);
  if(await category.count())await category.first().click();
  for (let attempts = 0; attempts < 20; attempts += 1) {
    if (Number(await touch.getByTestId('game-carousel').getAttribute('data-selected-game-id')) === id) break;
    await touch.getByTestId('game-carousel-next').click();
  }
  assert.equal(Number(await touch.getByTestId('game-carousel').getAttribute('data-selected-game-id')), id);
  await touch.locator('.touch-carousel-card.current').click();
  await touch.locator('.touch-level-step').waitFor();
  await touch.screenshot({path:path.join(data,'touch-level-new-layout.png')});
  await page.locator(`.game-card[data-id="${id}"] .game-card-edit`).click();
  await page.locator('.game-info-name input').fill('不会保存的草稿');
  await page.locator('.game-info-visibility input').uncheck();
  await touch.locator('.touch-shell[data-state="IDLE"]').waitFor();
  await page.locator('.game-info-actions .soft-button').click();
  assert.ok((await page.evaluate(async () => (await window.ledGame.listManageableGames()).data)).some(game => game.gameId === id));
  assert.ok(!(await page.evaluate(async () => (await window.ledGame.listPlayableGames()).data)).some(game => game.gameId === id));
  passed.push('真实跨窗口立即更新，取消准备回待机，取消草稿不撤销显示开关');
  // Hidden games remain editable and can be started explicitly in simulation.
  await page.evaluate(id => window.ledGame.startGame({ id, runtimeMode: 'SIMULATION' }), id);
  assert.ok(['STARTING', 'RUNNING'].includes((await page.evaluate(() => window.ledGame.state())).data.engineState));
  await page.evaluate(() => window.ledGame.stop());
  await page.evaluate(() => window.ledGame.startSystemIdle());
  passed.push('隐藏游戏仍可编辑器指定调试启动，不变成权限限制');
  await page.evaluate(() => window.secondaryDisplay.open());
  const secondary = await findWindow('secondary');
  await secondary.screenshot({ path: path.join(data, 'secondary-idle.png') });
  await app.close(); app = null;
  await launch();
  assert.equal(await page.evaluate(async () => (await window.appSettings.get()).navigationTitle), '验收标题');
  assert.equal(await page.evaluate(async () => (await window.appSettings.get()).applicationTitle), 'LED Game');
  assert.equal(await page.evaluate(async () => (await window.appSettings.get()).memberPlatformPort), memberPort);
  const restartedConnection = await (await fetch(`http://127.0.0.1:${port}/api/member-platform/connection`)).json();
  assert.equal(restartedConnection.port, memberPort);
  assert.ok(!(await page.evaluate(async () => (await window.ledGame.listPlayableGames()).data)).some(game => game.gameId === id));
  assert.notEqual((await page.evaluate(async () => (await window.ledGame.listManageableGames()).data)).find(game => game.gameId === id).name, '不会保存的草稿');
  passed.push('关闭再启动，标题、旧端口和触屏显示开关持久化');
  }
  console.log(JSON.stringify({ data, passed }, null, 2));
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(data, 'failure.png') });
  console.error('Evidence: ' + data); throw error;
} finally {
  await app?.close();
  await new Promise(resolve => member.close(resolve));
  await writeFile(path.join(data, 'results.json'), JSON.stringify({ passed }, null, 2));
}
