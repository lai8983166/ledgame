import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  createApplicationSettingsStore,
  normalizeApplicationSettings,
} = require("../electron/application-settings.cjs");

const DEFAULT_PROMPT_TEXTS = {
  "zh-CN": "开始游戏",
  "en-US": "Start Game",
  "es-ES": "Iniciar juego",
  "pt-PT": "Iniciar jogo",
  "fr-FR": "Démarrer le jeu",
  "de-DE": "Spiel starten",
  "pl-PL": "Rozpocznij grę",
  "ru-RU": "Начать игру",
  "vi-VN": "Bắt đầu trò chơi",
  "it-IT": "Avvia gioco",
  "cs-CZ": "Spustit hru",
  "ko-KR": "게임 시작",
  "ro-RO": "Pornește jocul",
  "ar-SA": "ابدأ اللعبة",
};
const BRAND_DEFAULTS = {
  openSecondaryOnStartup: false,
  secondaryIdleSubtitleFontSize: 72,
  touchPreparationTimeoutSeconds: 20,
  touchReadyCountdownSeconds: 5,
  coinCount: 1,
  secondaryIdleSubtitleText: '',
  secondaryIdleSubtitleStyle: 'sans',
  applicationTitle: "LED Game",
  navigationTitle: "我的游戏",
  applicationIconPath: null,
  secondaryDisplayBackgroundPath: null,
  secondaryIdleMediaPath: null,
  touchExitPassword: "888888",
  secondaryIdlePromptText: "LED FLOOR GAME",
  secondaryIdlePromptFontSize: 72,
};

test('fixed application title and independent navigation name normalize legacy settings', async () => {
  assert.equal(normalizeApplicationSettings({}).navigationTitle, '我的游戏');
  assert.equal(normalizeApplicationSettings({ applicationTitle: 'LED Game' }).navigationTitle, '我的游戏');
  assert.equal(normalizeApplicationSettings({ applicationTitle: ' LED Game ' }).navigationTitle, '我的游戏');
  assert.equal(normalizeApplicationSettings({ applicationTitle: 'Legacy games' }).navigationTitle, 'Legacy games');
  assert.equal(normalizeApplicationSettings({ applicationTitle: 'Legacy games', navigationTitle: 'New games' }).navigationTitle, 'New games');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'led-game-navigation-'));
  try {
    const settingsPath = path.join(directory, 'application.json');
    await writeFile(settingsPath, JSON.stringify({ applicationTitle: 'Legacy games' }));
    const store = createApplicationSettingsStore({ fs, settingsPath });
    assert.equal((await store.get()).navigationTitle, 'Legacy games');
    const saved = await store.update({ navigationTitle: '  My floor  ', applicationTitle: 'Cannot rename app' });
    assert.equal(saved.applicationTitle, 'LED Game');
    assert.equal(saved.navigationTitle, 'My floor');
    assert.deepEqual(await createApplicationSettingsStore({ fs, settingsPath }).get(), saved);
    assert.equal((await store.update({ applicationTitle: 'Another title' })).navigationTitle, 'My floor');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('legacy global debug settings normalize to game without changing connection or entry method', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'led-game-old-mode-'));
  try {
    const settingsPath = path.join(directory, 'application.json');
    await writeFile(settingsPath, JSON.stringify({mode:'debug',entryMethod:'wristband',memberPlatformPort:18090}));
    const store = createApplicationSettingsStore({fs,settingsPath});
    const current = await store.get();
    assert.equal(current.mode,'game');
    assert.equal(current.entryMethod,'wristband');
    assert.equal(current.memberPlatformPort,18090);
    await store.update({applicationTitle:'Changed'});
    assert.equal(JSON.parse(await readFile(settingsPath,'utf8')).mode,'game');
    assert.equal((await store.update({mode:'debug'})).mode,'game');
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test("application settings normalize missing and unsupported fields to safe defaults", () => {
  assert.deepEqual(normalizeApplicationSettings(null), {
    entryMethod: "touch",
    mode: "game",
    memberPlatformHost: "127.0.0.1",
    memberPlatformPort: 8090,
    secondaryDisplay: null,
    touchIdlePromptTexts: DEFAULT_PROMPT_TEXTS,
    touchIdlePromptFontSize: 72,
    ...BRAND_DEFAULTS,
  });
  assert.deepEqual(
    normalizeApplicationSettings({
      entryMethod: "unsupported",
      mode: "game",
      secondaryDisplay: { id: "", bounds: {} },
    }),
    {
      entryMethod: "touch",
      mode: "game",
      memberPlatformHost: "127.0.0.1",
      memberPlatformPort: 8090,
      secondaryDisplay: null,
      touchIdlePromptTexts: DEFAULT_PROMPT_TEXTS,
      touchIdlePromptFontSize: 72,
      ...BRAND_DEFAULTS,
    },
  );
});

test("application settings persist valid values atomically and restore across instances", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "led-game-settings-"));
  const settingsPath = path.join(directory, "settings", "application.json");
  try {
    const store = createApplicationSettingsStore({ fs, settingsPath });
    const saved = await store.update({
      entryMethod: "wristband",
      mode: "game",
      secondaryDisplay: {
        id: "display-2",
        label: "Hall Screen",
        bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
      },
      touchIdlePromptTexts: {
        ...DEFAULT_PROMPT_TEXTS,
        "zh-CN": "准备开始",
        "en-US": "Get Ready",
      },
      touchIdlePromptFontSize: 96,
      secondaryIdlePromptText: "  FLOOR READY  ",
      secondaryIdlePromptFontSize: 96,
    });
    assert.equal(saved.entryMethod, "wristband");
    assert.equal(saved.mode, "game");
    assert.equal(saved.touchIdlePromptTexts["zh-CN"], "准备开始");
    assert.equal(saved.touchIdlePromptTexts["en-US"], "Get Ready");
    assert.equal(saved.touchIdlePromptFontSize, 96);
    assert.equal(saved.secondaryIdlePromptText, "FLOOR READY");
    assert.equal(saved.secondaryIdlePromptFontSize, 96);
    assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), saved);
    assert.deepEqual(
      await createApplicationSettingsStore({ fs, settingsPath }).get(),
      saved,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("application settings reject invalid writes and recover damaged JSON", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "led-game-settings-"));
  const settingsPath = path.join(directory, "application.json");
  try {
    await writeFile(settingsPath, "not-json", "utf8");
    const store = createApplicationSettingsStore({ fs, settingsPath });
    assert.deepEqual(await store.get(), {
      entryMethod: "touch",
      mode: "game",
      memberPlatformHost: "127.0.0.1",
      memberPlatformPort: 8090,
      secondaryDisplay: null,
      touchIdlePromptTexts: DEFAULT_PROMPT_TEXTS,
      touchIdlePromptFontSize: 72,
      ...BRAND_DEFAULTS,
    });
    await assert.rejects(() => store.update({ mode: "operator" }), /Unsupported application mode/);
    await assert.rejects(
      () => store.update({ entryMethod: "card" }),
      /Unsupported entry method/,
    );
    await assert.rejects(
      () => store.update({ touchIdlePromptTexts: { "zh-CN": "   " } }),
      /must not be blank/,
    );
    await assert.rejects(
      () => store.update({ touchIdlePromptTexts: { "zh-CN": "字".repeat(49) } }),
      /at most 48/,
    );
    const maximumFontSize = await store.update({ touchIdlePromptFontSize: 200 });
    assert.equal(maximumFontSize.touchIdlePromptFontSize, 200);
    await assert.rejects(
      () => store.update({ touchIdlePromptFontSize: 201 }),
      /between 32 and 200/,
    );
    await assert.rejects(
      () => store.update({ secondaryIdlePromptText: "   " }),
      /Secondary idle prompt text/,
    );
    await assert.rejects(
      () => store.update({ secondaryIdlePromptText: "x".repeat(65) }),
      /Secondary idle prompt text/,
    );
    await assert.rejects(
      () => store.update({ secondaryIdlePromptFontSize: 201 }),
      /Secondary idle prompt font size/,
    );
    await assert.rejects(
      () => store.update({ memberPlatformHost: "http://bad-host" }),
      /member platform host/i,
    );
    await assert.rejects(
      () => store.update({ memberPlatformPort: 70000 }),
      /member platform port/i,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("application settings migrate the legacy single idle prompt into localized defaults", () => {
  const normalized = normalizeApplicationSettings({ touchIdlePromptText: "自定义开始" });
  assert.equal(normalized.touchIdlePromptTexts["zh-CN"], "自定义开始");
  assert.equal(normalized.touchIdlePromptTexts["en-US"], "Start Game");
});

test('old subtitle sizes inherit the saved top title; independent sizes and preparation timeout survive restart', async () => {
  assert.equal(normalizeApplicationSettings({ secondaryIdlePromptFontSize: 96 }).secondaryIdleSubtitleFontSize, 96);
  assert.equal(normalizeApplicationSettings({ touchPreparationTimeoutSeconds: 0 }).touchPreparationTimeoutSeconds, 20);
  const directory = await mkdtemp(path.join(os.tmpdir(), 'led-game-title-sizes-'));
  try {
    const settingsPath = path.join(directory, 'application.json');
    await writeFile(settingsPath, JSON.stringify({ secondaryIdlePromptFontSize: 96 }));
    const store = createApplicationSettingsStore({ fs, settingsPath });
    assert.equal((await store.get()).secondaryIdleSubtitleFontSize, 96);
    const saved = await store.update({ secondaryIdlePromptFontSize: 120, secondaryIdleSubtitleFontSize: 48, secondaryIdleSubtitleStyle: "serif", touchPreparationTimeoutSeconds: 3600 });
    const reopened = await createApplicationSettingsStore({ fs, settingsPath }).get();
    assert.equal(reopened.secondaryIdlePromptFontSize, 120);
    assert.equal(reopened.secondaryIdleSubtitleFontSize, 48);
    assert.equal(reopened.secondaryIdleSubtitleStyle, "serif");
    await assert.rejects(() => store.update({secondaryIdleSubtitleStyle: "unknown"}), /subtitle style/);
    assert.equal(reopened.touchPreparationTimeoutSeconds, 3600);
    for (const touchPreparationTimeoutSeconds of [0, -1, 1.5, 3601, '20']) await assert.rejects(() => store.update({ touchPreparationTimeoutSeconds }), /between 1 and 3600/);
    for (const secondaryIdleSubtitleFontSize of [31, 200.5, 201, '72']) await assert.rejects(() => store.update({ secondaryIdleSubtitleFontSize }), /subtitle font size/);
    assert.deepEqual(await store.get(), saved);
    assert.equal((await store.update({ touchPreparationTimeoutSeconds: 1 })).touchPreparationTimeoutSeconds, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('touch ready countdown defaults to five seconds and saves independently of the preparation timeout', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'led-game-ready-countdown-'));
  try {
    const settingsPath = path.join(directory, 'application.json');
    await writeFile(settingsPath, JSON.stringify({ touchPreparationTimeoutSeconds: 27 }));
    const store = createApplicationSettingsStore({ fs, settingsPath });
    assert.equal((await store.get()).touchReadyCountdownSeconds, 5);
    await store.update({ touchReadyCountdownSeconds: 3 });
    for (const touchReadyCountdownSeconds of [0, 2.5, 3601, '4']) {
      await assert.rejects(() => store.update({ touchReadyCountdownSeconds }), /Touch ready countdown/);
    }
    const reopened = await createApplicationSettingsStore({ fs, settingsPath }).get();
    assert.equal(reopened.touchReadyCountdownSeconds, 3);
    assert.equal(reopened.touchPreparationTimeoutSeconds, 27);
    assert.equal(normalizeApplicationSettings({ touchReadyCountdownSeconds: -1 }).touchReadyCountdownSeconds, 5);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('secondary subtitle and placeholder coin count persist independently of Touch',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'led-game-subtitle-'));
  try {
    const settingsPath=path.join(directory,'application.json'),store=createApplicationSettingsStore({fs,settingsPath});
    const before=await store.get();
    await store.update({secondaryIdlePromptText:'UPPER',secondaryIdleSubtitleText:' LOWER ',entryMethod:'coin',coinCount:3});
    const saved=await createApplicationSettingsStore({fs,settingsPath}).get();
    assert.equal(saved.secondaryIdleSubtitleText,'LOWER');assert.equal(saved.coinCount,3);
    assert.deepEqual(saved.touchIdlePromptTexts,before.touchIdlePromptTexts);
    await store.update({secondaryIdleSubtitleText:''});
    for(const coinCount of [0,-1,1.5,1000,'2'])await assert.rejects(()=>store.update({coinCount}),/Coin count/);
    await assert.rejects(()=>store.update({secondaryIdleSubtitleText:'x'.repeat(65)}),/subtitle/);
  }finally{await rm(directory,{recursive:true,force:true});}
});

test("navigation title, managed icon and touch exit password persist with safe validation", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "led-game-brand-settings-"));
  const settingsPath = path.join(directory, "application.json");
  try {
    const store = createApplicationSettingsStore({ fs, settingsPath });
    const iconPath = path.join(directory, "brand icon.png");
    const saved = await store.update({
      navigationTitle: "  Fun Floor  ",
      applicationIconPath: iconPath,
      secondaryDisplayBackgroundPath: path.join(directory, "branding", "secondary-display-background.png"),
      secondaryIdleMediaPath: path.join(directory, "branding", "secondary-idle-media-1.mp4"),
      openSecondaryOnStartup: true,
      touchExitPassword: "123456",
    });
    assert.equal(saved.navigationTitle, "Fun Floor");
    assert.equal(saved.applicationIconPath, path.resolve(iconPath));
    assert.equal(
      saved.secondaryDisplayBackgroundPath,
      path.resolve(directory, "branding", "secondary-display-background.png"),
    );
    assert.equal(
      saved.secondaryIdleMediaPath,
      path.resolve(directory, "branding", "secondary-idle-media-1.mp4"),
    );
    assert.equal(saved.openSecondaryOnStartup, true);
    await assert.rejects(() => store.update({ openSecondaryOnStartup: "false" }), /boolean/);
    assert.equal(saved.touchExitPassword, "123456");
    assert.deepEqual(await createApplicationSettingsStore({ fs, settingsPath }).get(), saved);

    await assert.rejects(() => store.update({ navigationTitle: "   " }), /1 to 64/);
    await assert.rejects(() => store.update({ navigationTitle: "x".repeat(65) }), /1 to 64/);
    await assert.rejects(() => store.update({ touchExitPassword: "12ab" }), /4 to 12 digits/);
    await assert.rejects(() => store.update({ touchExitPassword: "1".repeat(13) }), /4 to 12 digits/);
    assert.deepEqual(await store.get(), saved);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('invalid IP and rejected connection leave the previous file and cache intact', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'led-ip-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const settingsPath = path.join(directory, 'application.json');
  const original = JSON.stringify({memberPlatformHost:'192.168.1.10', memberPlatformPort:18090});
  await writeFile(settingsPath, original);
  const calls = [];
  const store = createApplicationSettingsStore({fs, settingsPath, configureMemberPlatform:async (host, port) => {
    calls.push([host, port]);
    assert.equal(await readFile(settingsPath, 'utf8'), original);
    if (host === '192.168.1.11') throw Error('backend rejected');
  }});
  for (const host of ['192.168.1. 10', '999.999.999.999', '192.168.001.2', '127.1', 'localhost', '127.0.0.1:8090']) {
    await assert.rejects(store.update({memberPlatformHost:host}), /host is invalid/);
  }
  assert.deepEqual(calls, []);
  await assert.rejects(store.update({memberPlatformHost:'192.168.1.11', coinCount:7}), /backend rejected/);
  assert.equal(await readFile(settingsPath,'utf8'), original);
  assert.equal((await store.get()).memberPlatformHost,'192.168.1.10');
  assert.deepEqual(await fs.readdir(directory), ['application.json']);
  await store.update({memberPlatformHost:'192.168.1.12'});
  assert.deepEqual(calls, [['192.168.1.11',18090],['192.168.1.12',18090]]);
  assert.equal(JSON.parse(await readFile(settingsPath,'utf8')).memberPlatformHost,'192.168.1.12');
});

test('a failed file replacement restores the prior connection and a legacy invalid IP can be repaired', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'led-ip-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const settingsPath = path.join(directory, 'application.json');
  const original = JSON.stringify({memberPlatformHost:'192.168.1. 10',memberPlatformPort:18090});
  await writeFile(settingsPath, original);
  const calls = [];
  const io = {...fs, rename:async () => { throw Error('file locked'); }};
  const store = createApplicationSettingsStore({fs:io,settingsPath,configureMemberPlatform:async (...args)=>calls.push(args)});
  assert.equal((await store.get()).memberPlatformHost,'192.168.1. 10');
  await assert.rejects(store.update({memberPlatformHost:'192.168.1.10'}), /file locked/);
  assert.deepEqual(calls,[['192.168.1.10',18090],['127.0.0.1',18090]]);
  assert.equal(await readFile(settingsPath,'utf8'),original);
  io.rename = fs.rename;
  await store.update({memberPlatformHost:'192.168.1.10'});
  assert.equal((await createApplicationSettingsStore({fs,settingsPath}).get()).memberPlatformHost,'192.168.1.10');
});
