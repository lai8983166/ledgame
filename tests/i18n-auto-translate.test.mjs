import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { canonicalLocales } from "../src/i18n/messages.js";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const locales = canonicalLocales.filter(locale => locale !== "zh-CN");
const catalog = "src/i18n/messages.js";
const generated = "src/i18n/generated-translations.js";

test("only the opted-in developer translates staged Chinese changes via ChatGPT login", async () => {
  const repo = await mkdtemp(path.join(tmpdir(), "ledgame-i18n-hook-"));
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(CI$|GIT_|I18N_TEST_)/i.test(name)) delete env[name];
  }
  const git = async (...args) => (await run("git", args, { cwd: repo, env })).stdout.trim();

  try {
    for (const file of [".githooks", ".gitattributes", "scripts/i18n-auto-translate.mjs",
      "scripts/i18n-catalog.mjs", "scripts/i18n-codex.mjs", generated]) {
      await cp(path.join(root, file), path.join(repo, file), { recursive: true });
    }
    await writeFile(path.join(repo, "package.json"), '{"type":"module"}');
    const writeSource = (chinese, english = "Old title", other = "保持原样") => writeFile(
      path.join(repo, catalog),
      "export const canonicalLocales = " + JSON.stringify(canonicalLocales) + ";\n" +
      "export const authoredMessages = " + JSON.stringify({
        "zh-CN": { window: { title: chinese, other } },
        "en-US": { window: { title: english } },
      }) + ";\n",
    );
    await writeSource("旧文案 {count}");
    await git("init", "-q");
    await git("config", "user.name", "Localization Test");
    await git("config", "user.email", "localization-test@example.invalid");
    await git("config", "commit.gpgsign", "false");
    await git("add", ".");
    await git("update-index", "--chmod=+x", ".githooks/pre-commit");
    await git("commit", "-qm", "Baseline");
    await git("config", "core.hooksPath", ".githooks");

    const fixtures = path.join(repo, ".git", "fixtures");
    const log = path.join(fixtures, "calls.jsonl");
    await mkdir(fixtures);
    env.I18N_TEST_CLI = path.join(fixtures, "fake-codex.mjs");
    env.I18N_TEST_LOG = log;
    env.I18N_TEST_LOGIN = "chatgpt";
    env.OPENAI_API_KEY = "mock-unused";
    env.CODEX_ACCESS_TOKEN = "mock-unused";
    env.PATH = fixtures + path.delimiter + env.PATH;
    await writeFile(env.I18N_TEST_CLI, [
      'import assert from "node:assert/strict";',
      'import { appendFileSync, writeFileSync } from "node:fs";',
      'const args = process.argv.slice(2);',
      'assert.ok(args.includes("forced_login_method=chatgpt"));',
      'assert.equal(process.env.OPENAI_API_KEY, undefined);',
      'assert.equal(process.env.CODEX_ACCESS_TOKEN, undefined);',
      'if (args.includes("login")) {',
      '  appendFileSync(process.env.I18N_TEST_LOG, JSON.stringify({ login: true }) + String.fromCharCode(10));',
      '  console.log(process.env.I18N_TEST_LOGIN === "chatgpt" ? "Logged in using ChatGPT" : "Logged in using an API key");',
      '} else {',
      '  assert.ok(args.includes("--ignore-user-config") && args.includes("--ephemeral") && args.includes("read-only"));',
      '  let input = ""; process.stdin.setEncoding("utf8");',
      '  for await (const chunk of process.stdin) input += chunk;',
      '  const payload = JSON.parse(input.split(String.fromCharCode(10)).at(-1));',
      '  appendFileSync(process.env.I18N_TEST_LOG, JSON.stringify({ payload }) + String.fromCharCode(10));',
      '  const entries = payload.entries.map(({key, source}) => ({ key, translations: Object.fromEntries(',
      '    payload.targetLocales.map(locale => [locale, process.env.I18N_TEST_INVALID ? locale : locale + " " + source]),',
      '  ) }));',
      '  writeFileSync(args[args.indexOf("-o") + 1], JSON.stringify({ entries }));',
      '}',
    ].join("\n"));
    await writeFile(path.join(fixtures, "codex.cmd"), '@echo off\r\nnode "%I18N_TEST_CLI%" %*\r\n');
    await writeFile(path.join(fixtures, "codex"), '#!/bin/sh\nexec node "$I18N_TEST_CLI" "$@"\n', { mode: 0o755 });
    const calls = async () => (await readFile(log, "utf8").catch(() => ""))
      .split("\n").filter(Boolean).map(line => JSON.parse(line));
    const translations = async () => (await calls()).filter(call => call.payload);

    await writeSource("未启用 {count}");
    await git("add", catalog);
    await git("commit", "-qm", "No personal opt-in");
    assert.deepEqual(await calls(), []);
    await run(process.execPath, ["scripts/i18n-auto-translate.mjs", "--enable"], { cwd: repo, env });

    env.CI = "true";
    await writeSource("持续集成 {count}");
    await git("add", catalog);
    await git("commit", "-qm", "Skip CI");
    delete env.CI;
    env.GIT_AUTHOR_EMAIL = "other-developer@example.invalid";
    await writeSource("其他作者 {count}");
    await git("add", catalog);
    await git("commit", "-qm", "Skip other author");
    delete env.GIT_AUTHOR_EMAIL;
    assert.deepEqual(await calls(), [{ login: true }]);

    await writeSource("新文案 {count}");
    await git("add", catalog);
    await writeSource("未暂存 {count}", "Old title", "也未暂存");
    env.I18N_TEST_LOGIN = "api";
    await assert.rejects(git("commit", "-qm", "Refuse API login"), /ChatGPT account/);
    assert.equal((await translations()).length, 0);
    assert.equal(await git("diff", "--cached", "--name-only"), catalog);

    env.I18N_TEST_LOGIN = "chatgpt";
    env.I18N_TEST_INVALID = "1";
    await assert.rejects(git("commit", "-qm", "Invalid translation"), /placeholders/);
    assert.equal(await git("diff", "--cached", "--name-only"), catalog);
    delete env.I18N_TEST_INVALID;
    await git("commit", "-qm", "Translated change");
    assert.deepEqual(await translations(), Array(2).fill({
      payload: { sourceLocale: "zh-CN", targetLocales: locales, entries: [{ key: "window.title", source: "新文案 {count}" }] },
    }));
    const published = await git("show", "HEAD:" + generated);
    for (const locale of locales) assert.ok(published.includes(locale + " 新文案 {count}"));
    assert.ok(!published.includes("未暂存"));
    assert.ok((await readFile(path.join(repo, catalog), "utf8")).includes("也未暂存"));

    await writeSource("新文案 {count}", "English only");
    await git("add", catalog);
    const total = (await calls()).length;
    await git("commit", "-qm", "No Chinese change");
    assert.equal((await calls()).length, total);
    assert.equal(await git("show", "HEAD:" + generated), published);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
