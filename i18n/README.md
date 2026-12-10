# 游戏端翻译

简体中文（`zh-CN`）是界面文案的翻译源。Vue 保留稳定的 `t("domain.key")`，在 `src/i18n` 修改该键的中文文案。各语言没有现成译文时，游戏仍回退到英文。

## 本人提交时自动翻译

在个人开发检出中使用 ChatGPT 账号登录 Codex CLI。可以用 `codex login status` 确认登录方式，用 `codex login` 完成浏览器登录。自动翻译使用该账号的 Codex 订阅。

新检出默认跳过自动翻译。只有本人需要使用时，才在该检出执行以下命令：

```sh
git config --local core.hooksPath .githooks
pnpm i18n:auto-translate --enable
```

如果已有自定义钩子，在现有 `pre-commit` 中调用 `node scripts/i18n-auto-translate.mjs`。启用状态只保存在此检出的本地 Git 目录，绑定本机系统用户和 Git 提交作者邮箱。其他检出、其他作者和 CI 提交跳过。需要关闭时，在原检出和作者身份下执行 `pnpm i18n:auto-translate --disable`。

1. 修改中文文案并暂存源文件。
2. 普通 `git commit` 比较暂存区和上次提交，只把新增或修改的键及中文文案交给本机 Codex CLI。
3. 校验 13 种译文和占位符后，钩子更新并暂存 `src/i18n/generated-translations.js`，保留原翻译键。
4. 如需先审阅译文，运行 `pnpm i18n:auto-translate`，再用 `git diff --cached` 查看。源文案没变时会复用已生成的译文。

Codex CLI 缺少 ChatGPT 登录、退出失败或译文无法通过校验时，提交停止并保留原有内容。没有中文改动的提交无需启动 Codex。游戏运行也无需安装或登录 Codex。

## 补齐缺译

- `pnpm i18n:report` 查看实际录入的译文覆盖率和未标记文案。
- `pnpm i18n:extract` 生成缺译队列并保留适用草稿。旧的英文源队列在首次提取时更新。
- 在 `translation-queue.json` 中填写 `translation` 字段，再执行 `pnpm i18n:import` 合并。
- `pnpm i18n:check` 校验键、插值参数、语言选择器和未标记的 Vue 文案。新增界面文案使用稳定的翻译键。
