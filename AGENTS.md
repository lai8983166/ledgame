## 游戏端交付

- 每完成一项任务，相关验证通过后，在 Windows 环境从本仓库执行 pnpm portable:dist，重新生成并校验游戏端目录版和 ZIP，再提交和推送。打包流程及数据保留规则见 docs/portable-rebuild.md。
