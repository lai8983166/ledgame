# 游戏端翻译

简体中文（`zh-CN`）是界面文案的翻译源。Vue 保留稳定的 `t("domain.key")`，在 `src/i18n` 修改该键的中文文案。各语言没有现成译文时，游戏仍回退到英文。

## 提交时自动翻译

在新克隆的仓库根目录执行 `git config --local core.hooksPath .githooks` 启用钩子。如果工作区已有自定义钩子，在现有 `pre-commit` 中调用 `node scripts/i18n-auto-translate.mjs`。

在操作系统环境中设置 `OPENAI_API_KEY`，然后从能读取该变量的终端或 Git 客户端提交。默认使用 `gpt-4o-mini`。可通过 `OPENAI_TRANSLATION_MODEL` 选择支持 JSON Schema 结构化输出的模型，也可用 `OPENAI_BASE_URL` 指定兼容接口根地址（包含 `/v1`）。密钥只放在环境变量中。

1. 修改中文文案并暂存源文件。
2. `git commit` 比较暂存区和上次提交的中文目录，只把新增和修改的键及中文文案发送给翻译服务。
3. 校验全部 13 种译文和占位符后，钩子更新并暂存 `src/i18n/generated-translations.js`，保留原翻译键。
4. 如需先审阅译文，运行 `pnpm i18n:auto-translate`，再用 `git diff --cached` 查看。源文案没变时会复用已生成的译文。人工修订可直接修改生成文件里的对应译文并暂存。

服务失败、缺少密钥或返回译文不齐全时，提交停止，已有译文和暂存内容保留。没有中文改动的提交无需连接翻译服务。游戏运行也无需翻译服务。提交包含中文改动时先暂存源文件，再执行不带文件路径的 Git 提交，让生成译文与源文件一起入库。

## 补齐缺译

- `pnpm i18n:report` 查看实际录入的译文覆盖率和未标记文案。
- `pnpm i18n:extract` 生成缺译队列，按中文源文案保留仍适用的草稿。旧的英文源队列在首次提取时更新。
- 在 `translation-queue.json` 中填写 `translation` 字段，再执行 `pnpm i18n:import` 合并。
- `pnpm i18n:check` 校验键、插值参数、语言选择器和未标记的 Vue 文案。新增界面文案使用稳定的翻译键。
