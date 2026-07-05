# SillyTavern 后续消息队列

一个零构建的 SillyTavern 第三方扩展，用来预设“第二条、第三条……”后续消息。

## 功能

- 先在插件面板里写好后续消息。
- 点击 **启用等待**。
- 你自己正常发送第一条消息。
- 等 AI 回复完成后，插件自动发送预设好的下一条。
- 每一条后续消息都会等上一轮 AI 回复结束后再继续。
- 编辑卡片时按 `Enter` 跳到下一条，`Shift + Enter` 换行。

## 安装

### 方法一：SillyTavern 扩展安装器

在 SillyTavern 的扩展安装入口填入：

```text
https://github.com/188zjl/sillytavern-sequential-messages
```

### 方法二：手动 clone

进入 SillyTavern 的第三方扩展目录：

```bash
cd /path/to/SillyTavern/public/scripts/extensions/third-party
git clone https://github.com/188zjl/sillytavern-sequential-messages.git st-sequential-messages
```

然后刷新 SillyTavern 页面。

## 使用方式

1. 点击聊天输入框旁边的路线图标。
2. 在卡片里填写后续消息。
3. 按 `Enter` 新建/跳到下一条预设。
4. 点 **启用等待**。
5. 回到主聊天框，手动发送你的第一条消息。

插件不会主动发送第一条消息，只会在 AI 回复结束后接着发送你预设好的后续消息。

## 隐私与脱敏

这个仓库只包含扩展源码和验证脚本：

- 不包含 API Key、Token、Cookie、账号凭证。
- 不包含 API 代理地址或私有域名。
- 不包含角色卡、聊天记录、用户配置、SillyTavern 数据目录。
- 草稿只保存在浏览器 `localStorage` 的 `st_sequential_messages_cards_v2` 键里，不会上传到外部服务。
- 扩展自身不主动调用任何外部网络接口，只操作 SillyTavern 页面内已有的输入框和发送按钮。

## 可复现验证

语法检查：

```bash
node --check index.js
```

可选的本地 UI 冒烟测试：

```bash
pip install playwright
python -m playwright install chromium
ST_URL=http://127.0.0.1:8000 python tools/smoke-playwright.py
```

冒烟脚本只测试扩展面板、`Enter` 跳转、启用等待状态，不会点击主聊天发送按钮。

## 文件

```text
manifest.json   SillyTavern 扩展清单
index.js        扩展逻辑
style.css       面板样式
tools/          可选验证脚本
docs/           脱敏与复现说明
```

