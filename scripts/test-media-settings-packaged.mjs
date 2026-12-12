import { cleanOnSuccess } from './lib/clean-test-runtime.cjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, unlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageDir = path.resolve(process.env.LED_TEST_PACKAGE_DIR || path.join(root, 'release/win-unpacked'));
const require = createRequire(path.join(root, '../ledGame-platform/package.json'));
const { chromium, expect: baseExpect } = require('@playwright/test');
const expect = baseExpect.configure({ timeout: 30_000 });
await mkdir(path.join(root, '.build'), { recursive: true });
const data = await mkdtemp(path.join(root, '.build/media-settings-packaged-'));
cleanOnSuccess(data);
const media = path.join(data, 'media');
const fixtures = path.resolve(root, '../ledGame-backend/media');
await mkdir(media);
await mkdir(path.join(media, 'sample folder'));
await copyFile(path.join(fixtures, 'dashboard/idle.mp4'), path.join(media, 'intro.mp4'));
await copyFile(path.join(fixtures, 'KOYOTE-火花.mp3'), path.join(media, 'preview.mp3'));

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function verifyPlayback(player) {
  await expect.poll(() => player.evaluate(element =>
    Number.isFinite(element.duration) && element.duration > 10
  )).toBe(true);
  await player.evaluate(element => {
    element.muted = true;
    element.currentTime = element.duration - 2;
  });
  await expect.poll(() => player.evaluate(element =>
    !element.seeking && element.currentTime >= element.duration - 2.05
  )).toBe(true);
  await player.evaluate(element => element.play());
  await expect.poll(() => player.evaluate(element =>
    element.ended && !element.error && element.currentTime >= element.duration
  )).toBe(true);
}

const devToolsPort = await freePort();
const backendPort = await freePort();
const endpoint = 'http://127.0.0.1:' + devToolsPort;
const env = {
  ...process.env,
  LED_USER_DATA_DIR: data,
  LED_MEDIA_DIR: media,
  LED_PORTABLE_BACKEND_PORT: String(backendPort),
  LED_DEBUG_TCP_PORT: '0',
  LED_ROOM_CONNECTION_ENABLED: 'false',
  ELC408_ENABLED: 'false',
  LED_DISABLE_DEVTOOLS: '1',
};
delete env.ELECTRON_RUN_AS_NODE;
let app, browser, page;
const testLicense = path.join(data, 'activation/license.json');
try {
  await mkdir(path.dirname(testLicense));
  await copyFile(path.join(process.env.APPDATA, 'led-game/activation/license.json'), testLicense);
  app = spawn(path.join(packageDir, 'LED Game.exe'), ['--remote-debugging-port=' + devToolsPort], {
    env, windowsHide: true, stdio: 'ignore',
  });
  await expect.poll(async () => {
    try {
      return (await fetch(endpoint + '/json/version')).ok;
    } catch {
      return false;
    }
  }).toBe(true);
  browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  await expect.poll(() => {
    page = context.pages().find(item => item.url().endsWith('/dist/index.html'));
    return Boolean(page);
  }).toBe(true);
  const button = name => page.getByRole('button', { name, exact: true });
  const menu = name => page.getByRole('menuitem', { name, exact: true });
  await expect(page.locator('.game-category-heading')).toBeVisible();

  await page.locator('.nav-tab').filter({ hasText: /^媒体库$/ }).click();
  await expect(page.locator('.media-heading')).not.toContainText('刷新');
  await expect(page.locator('.media-view')).not.toContainText('目标目录');
  await page.getByText('sample folder', { exact: true }).click();
  await page.locator('.media-tree-root').click();
  await button('新建文件夹').click();
  await page.locator('.media-folder-dialog input').fill('root test');
  await page.locator('.media-folder-dialog .primary').click();
  await expect(page.getByText('root test', { exact: true })).toBeVisible();
  const rootItems = await page.evaluate(async () => (await window.mediaLibrary.list()).items);
  assert.ok(rootItems.some(item => item.relativePath === 'root test'));
  await page.getByText('preview.mp3', { exact: true }).click();
  await verifyPlayback(page.locator('.media-audio-player audio'));
  console.log('媒体库页头、根目录新建文件夹及 MP3 时长、跳播、自然结束通过');

  await page.getByTestId('game-menu-button').click();
  await menu('游戏列表').click();
  await button('新建游戏').click();
  await page.locator('.game-creation-dialog').getByRole('button', { name: /排位赛/ }).click();
  await page.locator('.game-creation-dialog footer .primary').click();
  await page.locator('.rank-editor .sequence-pill').first().click();
  const introduction = page.locator('.rank-level-media').filter({ hasText: '玩法介绍' });
  await introduction.getByRole('button', { name: '选择', exact: true }).click();
  await page.locator('.media-picker-row[data-path="intro.mp4"]').dblclick();
  await verifyPlayback(page.locator('video.rank-intro-preview'));
  console.log('Rank 编辑器内联 MP4 时长、跳播、自然结束通过');

  await page.locator('.nav-tab').filter({ hasText: /^配置$/ }).click();
  await button('不保存并离开').click();
  const entryMethod = page.locator('select:has(option[value=coin])');
  const coinCount = page.getByRole('spinbutton', { name: /投币数量/ });
  await expect(entryMethod).toBeVisible();
  await expect(coinCount).toHaveCount(0);
  await entryMethod.selectOption('coin');
  assert.equal(await coinCount.evaluate(input =>
    input.closest('label').previousElementSibling.querySelector('select').value), 'coin');
  await coinCount.fill('3');
  await button('保存').click();
  await expect.poll(async () => {
    const contents = await readFile(path.join(data, 'settings/application.json'), 'utf8').catch(() => '{}');
    const { entryMethod, coinCount } = JSON.parse(contents);
    return { entryMethod, coinCount };
  }).toEqual({ entryMethod: 'coin', coinCount: 3 });

  const help = page.locator('.nav-help-button').filter({ hasText: /^帮助/ });
  await help.click();
  await menu('调试助手').click();
  await expect(page.getByRole('heading', { name: '调试助手', exact: true })).toBeVisible();
  await help.click();
  await menu('版本变更记录').click();
  await expect(page.locator('.help-document-dialog pre')).toHaveText('');
  await page.locator('.help-document-dialog header button').click();

  await page.evaluate(() => window.ledGame.enterGameFlow({ mode: 'game' }));
  let touch;
  await expect.poll(() => {
    touch = context.pages().find(item => item.url().includes('window=touch'));
    return Boolean(touch);
  }).toBe(true);
  const idle = touch.getByTestId('game-touch-idle');
  const prompt = idle.locator('.touch-idle-title-face');
  const touchShell = touch.getByTestId('game-touch');
  const readState = () => touch.evaluate(async () => (await window.ledGame.touchGameState()).data);
  await expect(prompt).toHaveText('请投币 0/3');
  await idle.dispatchEvent('click');
  await idle.dispatchEvent('keydown', { key: 'Enter' });
  await idle.dispatchEvent('keydown', { key: ' ' });
  await expect(idle.locator('.touch-language-trigger')).toBeEnabled();
  assert.equal((await readState()).engineState, 'IDLE');

  await touch.keyboard.down('Control');
  await touch.keyboard.down('r');
  await touch.keyboard.down('r');
  await touch.keyboard.up('r');
  await touch.keyboard.up('Control');
  await expect(prompt).toHaveText('请投币 1/3');

  await touch.keyboard.press('Control+r');
  await expect(prompt).toHaveText('请投币 2/3');
  assert.equal((await readState()).engineState, 'IDLE');

  await touch.keyboard.press('Control+r');
  await expect(touchShell).toHaveAttribute('data-state', 'PREPARING');
  const sessionId = (await readState()).preparation.sessionId;
  await touch.keyboard.press('Control+r');
  assert.equal((await readState()).preparation.sessionId, sessionId);
  await touch.getByTestId('game-player-count-1').click();
  await expect(touchShell).toHaveAttribute('data-preparation-step', 'game');
  await expect(touch.getByTestId('game-wristband-prompt')).toHaveCount(0);

  await touch.locator('.touch-wizard-cancel').click();
  await expect(prompt).toHaveText('请投币 0/3');
  await touch.keyboard.press('Control+r');
  await expect(prompt).toHaveText('请投币 1/3');
  await page.evaluate(() => window.appSettings.update({ coinCount: 2 }));
  await expect(prompt).toHaveText('请投币 0/2');
  await page.evaluate(() => window.appSettings.update({ entryMethod: 'touch' }));
  await expect(idle).toHaveAttribute('aria-disabled', 'false');
  await idle.click();
  await expect(touchShell).toHaveAttribute('data-state', 'PREPARING');
  console.log('投币配置持久化、去除自动重复、达标开局、跨局与改配置清零、触屏直接开局通过');
  console.log('调试助手标题和空白版本记录通过');
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(data, 'failure.png') });
  console.error('验收目录 ' + data);
  throw error;
} finally {
  if (app?.exitCode === null) {
    await page?.evaluate(() => { void window.ledGame.closeWindow(); }).catch(() => {});
    await expect.poll(() => app.exitCode, { timeout: 10_000 }).not.toBeNull().catch(() => {
      execFileSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    });
  }
  await browser?.close();
  await unlink(testLicense).catch(error => { if (error.code !== 'ENOENT') throw error; });
}
