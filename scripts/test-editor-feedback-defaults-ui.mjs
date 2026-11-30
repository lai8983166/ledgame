// Real Vue/browser regression with in-memory IPC fixtures; no daily database is opened.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(path.join(root, '../ledGame-platform/package.json'))('playwright');
const cache = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const chrome = (await readdir(cache)).filter(name => /^chromium-\d+$/.test(name)).sort().at(-1);
const output = path.join(root, '.build/editor-feedback-defaults-ui');
await mkdir(output, { recursive: true });
const server = await createServer({ root, server: { middlewareMode: true, hmr: false } });
const { createServer: createHttpServer } = await import('node:http');
const http = createHttpServer(server.middlewares);
await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: path.join(cache, chrome, 'chrome-win64/chrome.exe') });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const passed = [], errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.addInitScript(() => {
  const makeDraft = (rank = false) => ({
    id: null, name: 'Draft', displayName: 'Draft', type: rank ? 'rank' : 'default', mode: '[1]',
    siteSizeWidth: 16, siteSizeHeight: 20, cover: 'cover.png', firstCatalog: '娱乐挑战',
    audio: { scoreSound: 'score.mp3', injurySound: 'injury.mp3', purpleSound: 'double.mp3' },
    gif: { standby: 'idle.gif', gameFailure: 'fail.gif', gameOver: 'over.gif' },
    commonConfig: { gameStartAudio: 'start.mp3', gameEndSuccessAudio: 'win.mp3', gameEndFailAudio: 'fail.mp3', levelPassAudio: 'pass.mp3', levelRestartAudio: 'restart.mp3' },
    levels: rank ? [{ type: 1, durationSeconds: 60, bounds: { minX: 0, maxX: 15, minY: 0, maxY: 19 }, targetsPerPlayerMin: 1, targetsPerPlayerMax: 2, bombMin: 0, bombMax: 1 }]
      : [{ label: 'A', option: { timeLimitMode: 'UNLIMITED', lifeLimitMode: 'UNLIMITED', rewardPoints: 0 }, frameList: [{ repeatTimes: 7, matrix: [] }, { repeatTimes: 3, matrix: [] }] }],
  });
  const simple = { ...makeDraft(), id: 1 }, rank = { ...makeDraft(true), id: 2 };
  window.fixture = { simple, rank, reads: [], writes: [], makeDraft };
  window.appLanguage = { get: async () => 'zh-CN', onChanged: () => () => {} };
  window.ledGame = {
    windowKind: 'main',
    activationStatus: async () => ({ data: { activated: true } }),
    state: async () => ({ data: { engineState: 'IDLE' } }),
    getGameEditor: async id => { window.fixture.reads.push(id); return { data: structuredClone(simple) }; },
    getRankGameEditor: async id => { window.fixture.reads.push(id); return { data: structuredClone(rank) }; },
    newGameDraft: async family => ({ data: { ...makeDraft(family === 'ranked'), mode: window.fixture.draftMode || '[1]' } }),
    listGameCategories: async () => ({ data: [{ id: 1, name: '娱乐挑战', code: '娱乐挑战' }] }),
    seedSimpleVariants: async () => {}, seedRankType1: async () => {},
    listManageableGames: async () => ({ data: [simple, rank] }),
    createGameEditor: async payload => { window.fixture.writes.push(payload); return { data: { saved: true, gameId: 3 } }; },
    createRankGameEditor: async payload => { window.fixture.writes.push(payload); return { data: { saved: true, gameId: 4 } }; },
  };
  window.spiritLibrary = { list: async () => ({ data: [] }) };
  window.mediaLibrary = { getPreviewUrl: async () => ({ url: '' }) };
});
const mount = (name, props = {}) => page.evaluate(([name, props]) => window.mountComponent(name, props), [name, props]);
const check = async (name, fn) => { await fn(); passed.push(name); console.log('通过：' + name); };
const button = name => page.getByRole('button', { name, exact: true });
const creation = page.getByRole('dialog', { name: '选择游戏类型', exact: true });
const catalogCreate = page.locator('.catalog-toolbar').getByRole('button', { name: '新建游戏', exact: true });
const globalPage = page.locator('.global-config-page');
const globalName = globalPage.locator('.global-config-field').filter({
  has: page.locator('.global-config-label').filter({ hasText: /^名称$/ }),
}).locator('input');
async function openCatalog(menuItem) {
  await mount('App');
  await page.getByTestId('game-menu-button').click();
  await page.getByRole('menuitem', { name: menuItem, exact: true }).click();
}
async function assertDraftConfiguration(name) {
  await globalPage.waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await button('保存').count(), 1);
  assert.equal(await globalName.inputValue(), 'Draft');
  await globalName.fill(name);
  await page.locator('.level-sequence-row .sequence-pill').first().click();
  await globalPage.waitFor({ state: 'hidden' });
  await button('全局配置').click();
  assert.equal(await globalName.inputValue(), name);
  assert.deepEqual(await page.evaluate(() => window.fixture.writes), []);
}
try {
  await page.goto(`http://127.0.0.1:${http.address().port}/tests/ui/catalog-library-harness.html`);
  await page.waitForFunction(() => window.mountComponent);
  await check('插入帧继承直接前帧，末尾新增与复制自动新增继承，首帧默认 1', async () => {
    await mount('SimpleGameEditorView', { gameId: 1 });
    await page.waitForFunction(() => window.getComponentSetup()?.editorFitReady);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('在当前帧后添加帧').click();
    assert.deepEqual(await page.evaluate(() => window.getComponentSetup().activeLevel.frameList.map(frame => frame.repeatTimes)), [7, 7, 3]);
    await page.evaluate(() => window.getComponentSetup().selectFrame(2));
    await button('在当前帧后添加帧').click();
    assert.deepEqual(await page.evaluate(() => window.getComponentSetup().activeLevel.frameList.map(frame => frame.repeatTimes)), [7, 7, 3, 3]);
    await page.evaluate(() => { const s = window.getComponentSetup(); s.activeFrame.repeatTimes = 9; s.addFrame(); });
    assert.equal(await page.evaluate(() => window.getComponentSetup().activeFrame.repeatTimes), 9);
    await button('复制当前帧到后一帧').click();
    assert.equal(await page.evaluate(() => window.getComponentSetup().activeFrame.repeatTimes), 9);
    await page.evaluate(() => window.getComponentSetup().addLevel());
    assert.equal(await page.evaluate(() => window.getComponentSetup().activeFrame.repeatTimes), 1);
    assert.deepEqual(await page.evaluate(() => window.fixture.simple.levels[0].frameList.map(frame => frame.repeatTimes)), [7, 3]);
  });
  await check('循环次数显示次数整数输入，秒数仍显示时长（秒），保存 payload 保留次数', async () => {
    const timeMode = page.locator('.level-limit-fields select').first();
    await timeMode.selectOption('CYCLE_COUNT');
    const count = page.locator('.level-limit-fields label').filter({ has: page.locator('span').filter({ hasText: /^次数$/ }) }).locator('input');
    await count.fill('5');
    assert.equal(await count.getAttribute('step'), '1');
    const option = await page.evaluate(() => window.getComponentSetup().createEditorPayload().levels.at(-1).option);
    assert.equal(option.timeLimitMode, 'CYCLE_COUNT'); assert.equal(option.timeLimitValue, 5);
    await timeMode.selectOption('CYCLE_SECONDS');
    const seconds = page.locator('.level-limit-fields label').filter({ has: page.locator('span').filter({ hasText: /^时长（秒）$/ }) }).locator('input');
    assert.equal(await seconds.inputValue(), '5');
    await timeMode.selectOption('UNLIMITED'); assert.equal(await seconds.count(), 0);
  });
  await check('复制中间帧插入独立副本并保留原后一帧，复制末帧追加', async () => {
    await mount('SimpleGameEditorView', { gameId: 1 });
    await page.waitForFunction(() => window.getComponentSetup()?.editorFitReady);
    const copy = page.getByRole('button', { name: '复制当前帧到后一帧', exact: true });
    await page.evaluate(() => {
      const { activeLevel } = window.getComponentSetup();
      activeLevel.frameList[0].matrix = [{ id: 'source', x: 0, y: 0, color: 0, points: [[0, 0]] }];
      activeLevel.frameList[1].matrix = [{ id: 'original-next', x: 4, y: 4, color: 0, points: [[0, 0]] }];
    });
    const frameData = () => page.evaluate(() => window.getComponentSetup().activeLevel.frameList.map(
      frame => [frame.repeatTimes, ...frame.matrix.map(object => [object.id, object.points[0][0]])],
    ));
    await copy.click();
    assert.deepEqual(await frameData(), [[7, ['source', 0]], [7, ['source', 0]], [3, ['original-next', 0]]]);
    assert.equal(await page.evaluate(() => window.getComponentSetup().activeFrameIndex), 1);
    await page.evaluate(() => {
      const editor = window.getComponentSetup();
      editor.activeFrame.matrix[0].points[0][0] = 1;
      editor.selectFrame(2);
    });
    await copy.click();
    assert.deepEqual(await frameData(), [[7, ['source', 0]], [7, ['source', 1]], [3, ['original-next', 0]], [3, ['original-next', 0]]]);
  });
  await check('游戏列表新建入口打开类型选择，取消不进入草稿', async () => {
    await openCatalog('游戏列表');
    await catalogCreate.click();
    await creation.getByRole('button', { name: '取消', exact: true }).click();
    await creation.waitFor({ state: 'hidden' });
    assert.equal(await globalPage.count(), 0);
    assert.deepEqual(await page.evaluate(() => window.fixture.writes), []);
  });
  for (const mode of ['[1]', '[2]', '[3]']) await check(
    mode + ' 新建 Simple 首先显示全局配置，切换关卡保留草稿',
    async () => {
      await page.evaluate(mode => { window.fixture.draftMode = mode; }, mode);
      await openCatalog('游戏列表');
      const readsBefore = await page.evaluate(() => window.fixture.reads);
      await catalogCreate.click();
      await creation.getByRole('button', { name: '新建游戏', exact: true }).click();
      await page.locator('.simple-editor-fit-shell.ready').waitFor();
      await assertDraftConfiguration('Simple 本地草稿');
      assert.deepEqual(await page.evaluate(() => window.fixture.reads), readsBefore);
    },
  );
  await check('分类内新建 Rank 首先显示全局配置，普通编辑直接进入关卡', async () => {
    await openCatalog('首页');
    await page.locator('.game-category-card-main').filter({ hasText: '娱乐挑战' }).click();
    await page.getByRole('heading', { name: '娱乐挑战', level: 1, exact: true }).waitFor();
    await catalogCreate.click();
    await creation.getByRole('button', { name: /排位赛/ }).click();
    await creation.getByRole('button', { name: '新建游戏', exact: true }).click();
    await page.locator('.rank-editor').waitFor();
    await assertDraftConfiguration('Rank 本地草稿');
    for (const [component, gameId, levelPage] of [
      ['SimpleGameEditorView', 1, '.editor-level-page'],
      ['RankGameEditorView', 2, '.rank-config-editor'],
    ]) {
      await mount(component, { gameId });
      await page.locator(levelPage).waitFor();
      assert.equal(await globalPage.count(), 0);
    }
    await page.screenshot({ path: path.join(output, '普通编辑直接进入关卡.png') });
  });
  assert.deepEqual(errors, []);
} catch (error) {
  await page.screenshot({ path: path.join(output, '失败.png') }); throw error;
} finally {
  await writeFile(path.join(output, '验收结果.json'), JSON.stringify({ passed, errors }, null, 2));
  await browser.close(); await server.close(); await new Promise(resolve => http.close(resolve));
}
