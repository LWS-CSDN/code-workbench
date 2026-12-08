# Code Workbench

Windows x64 桌面应用，在本地项目中进行只读问答与规划，支持多会话历史、草稿恢复和流式 Markdown 回复。AI 工具不能修改项目文件或执行命令。

## 下载与安装

**[下载最新 Windows x64 MSI](https://github.com/LWS-CSDN/code-workbench/releases/latest)** · [查看所有版本](https://github.com/LWS-CSDN/code-workbench/releases)

1. 双击下载的 `.msi` 文件安装，然后从开始菜单打开 **Code Workbench**。
2. 在「设置」保存自己的 Anthropic API Key，再选择可发送给 Anthropic 的测试项目文件夹。
3. 输入问题并发送。真实调用需联网，按 API 用量计费。应用不会复用 Claude 订阅额度。

应用密钥经 Windows 加密保存在本机，对话历史也保存在本机；不要在未获授权的项目中发送秘密或客户数据。MSI 未签名，Windows 可能显示提示。更新版本通过手动安装新版 MSI 交付；卸载可从 Windows 设置中的「已安装的应用」完成。

## 常用操作（0.4.5）

| 操作 | 从哪里使用 |
| --- | --- |
| 检查更新 | 「设置 → 关于 → 检查更新」。按需连接 GitHub Releases，显示稳定版版本号和发布说明；点「下载 MSI」用浏览器下载，不会静默安装。 |
| 重启工作台 | 从关于页或托盘菜单重启。如果回复仍在生成，先确认是否中断；请先处理未保存的数据。 |
| 最小化到托盘 | 在设置中开启后，点窗口最小化按钮即可隐藏到通知区域；单击托盘图标恢复。关闭按钮仍用于退出，不会悄悄转入后台。 |
| 重新发送 | 从 0.4.5 起，每个会话最近一次失败的请求在重启后仍可手动重发，沿用原问题、模型、模式和上下文。打开会话不会自动调用 API。旧版未记录失败状态，升级不会为旧消息补上入口。手动重发会再次调用 API；如果只是写盘失败，请点「重试保存回复」，不会再次调用 API。 |
| 搜索对话内容 | 点顶部会话标题，在历史搜索框输入关键词。点击消息匹配项可打开对应会话并跳到该条消息。 |
| 导出 Markdown | 打开要导出的会话，点顶部「导出」，自行选择 `.md` 文件位置。输入框里的草稿不在导出范围内；分享前请检查正文是否含有敏感信息。 |

## 开发与验证

开发机使用 Node.js 22 或以上，目标电脑无需另装 Node.js、Python 或 IDE。

```powershell
npm ci
npm start
npm test
npm run msi
$version = node -p "require('./package.json').version"
$msi = "./release/Code-Workbench-$version-x64.msi"
./test/inspect-msi.ps1 -Msi $msi
./test/smoke-msi.ps1 -Msi $msi -CheckAiRuntime
```

冒烟脚本仅在没有本应用安装记录的交互式 Windows 会话中安装和卸载测试包，检查开始菜单窗口以及随包原生运行时版本，不会发起真实 API 请求。

## 许可证

本项目采用 [Apache License 2.0](LICENSE)。
