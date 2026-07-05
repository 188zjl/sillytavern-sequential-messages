# 脱敏说明

发布前仅保留以下内容：

- `manifest.json`
- `index.js`
- `style.css`
- README 与复现文档
- 可选本地冒烟脚本

明确排除：

- API Key、Token、Cookie、Session。
- 私有 API 网关地址。
- 本机绝对路径。
- SillyTavern 用户数据目录。
- 角色卡、聊天记录、预设内容、截图中的个人信息。

可运行本仓库内的简单扫描脚本：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\scan-secrets.ps1
```

这个脚本不是完整安全审计，只用于发布前检查常见泄露模式。

