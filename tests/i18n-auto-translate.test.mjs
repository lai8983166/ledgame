import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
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

test("the pre-commit hook updates only staged Chinese changes and validates all target languages", async () => {
  const repo = await mkdtemp(path.join(tmpdir(), "ledgame-i18n-hook-"));
  const requests = [];
  let badPlaceholders = false;
  const service = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk.toString("utf8");
    const input = JSON.parse(body);
    const payload = JSON.parse(input.messages[1].content);
    requests.push({ url: request.url, payload, store: input.store });
    const entries = payload.entries.map(({ key, source }) => ({
      key,
      translations: Object.fromEntries(locales.map(locale => [
        locale, badPlaceholders ? locale : locale + " " + source,
      ])),
    }));
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ entries }) } }],
    }));
  });
  const env = { ...process.env, OPENAI_API_KEY: "", OPENAI_BASE_URL: "" };
  for (const name of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"]) delete env[name];
  const git = async (...args) => (await run("git", args, { cwd: repo, env })).stdout.trim();

  try {
    await new Promise(resolve => service.listen(0, "127.0.0.1", resolve));
    for (const file of [".githooks", ".gitattributes", "scripts/i18n-auto-translate.mjs",
      "scripts/i18n-catalog.mjs", generated]) {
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

    await writeSource("新文案 {count}");
    await git("add", catalog);
    await writeSource("未暂存 {count}", "Old title", "也未暂存");
    await assert.rejects(git("commit", "-qm", "Missing credentials"), /OPENAI_API_KEY/);
    assert.equal(requests.length, 0);
    assert.equal(await git("diff", "--cached", "--name-only"), catalog);
    env.OPENAI_API_KEY = "test-key";
    env.OPENAI_BASE_URL = "http://127.0.0.1:" + service.address().port + "/v1";

    badPlaceholders = true;
    await assert.rejects(git("commit", "-qm", "Invalid translation"), /placeholders/);
    assert.equal(await git("diff", "--cached", "--name-only"), catalog);

    badPlaceholders = false;
    await git("commit", "-qm", "Translated change");
    assert.equal(requests.length, 2);
    assert.deepEqual(requests.at(-1), {
      url: "/v1/chat/completions",
      payload: { sourceLocale: "zh-CN", targetLocales: locales, entries: [{ key: "window.title", source: "新文案 {count}" }] },
      store: false,
    });
    const published = await git("show", "HEAD:" + generated);
    for (const locale of locales) assert.ok(published.includes(locale + " 新文案 {count}"));
    assert.ok(!published.includes("未暂存"));
    assert.ok((await readFile(path.join(repo, catalog), "utf8")).includes("也未暂存"));

    await writeSource("新文案 {count}", "English only");
    await git("add", catalog);
    env.OPENAI_API_KEY = "";
    await git("commit", "-qm", "No Chinese change");
    assert.equal(requests.length, 2);
    assert.equal(await git("show", "HEAD:" + generated), published);

    await writeSource("手动审阅 {count}");
    env.OPENAI_API_KEY = "test-key";
    await assert.rejects(git("commit", "-qm", "Commit selected file", "--", catalog), /without file paths/);
    assert.equal(requests.length, 2);
    assert.equal(await git("status", "--porcelain"), "M " + catalog);
    await git("add", catalog);
    await git("commit", "-qm", "Reviewable translation");
    assert.equal(requests.length, 3);
    assert.match(await git("show", "HEAD:" + generated), /手动审阅 \{count\}/u);
    assert.equal(await git("status", "--porcelain"), "");
  } finally {
    await new Promise(resolve => service.close(resolve));
    await rm(repo, { recursive: true, force: true });
  }
});
