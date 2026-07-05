# 复现说明

## 环境

- SillyTavern：第三方扩展目录支持 `manifest.json`、`index.js`、`style.css` 的版本。
- 浏览器：Chromium/Chrome/Edge 均可。
- 构建步骤：无。

## 最小复现流程

1. 将仓库 clone 到：

   ```text
   public/scripts/extensions/third-party/st-sequential-messages
   ```

2. 刷新 SillyTavern。
3. 聊天输入框旁应出现路线图标。
4. 打开面板后，填写第一张后续消息卡片。
5. 按 `Enter`，应自动生成并聚焦下一张卡片。
6. 点击 **启用等待**，主聊天输入框应保持为空。

## 自动验证

在 SillyTavern 已运行的情况下执行：

```bash
ST_URL=http://127.0.0.1:8000 python tools/smoke-playwright.py
```

成功时会输出 JSON，其中：

- `after_enter` 大于 `initial`
- `send_textarea_empty` 为 `true`
- `listener` 为 `true`
- `key_capture` 为 `true`

