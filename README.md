# Code Workbench

Windows x64 桌面应用，在本地项目中进行只读问答与规划，支持多会话历史、草稿恢复和流式 Markdown 回复。AI 工具不能修改项目文件或执行命令。

## 下载与安装

**[下载最新 Windows x64 安装程序](https://github.com/LWS-CSDN/code-workbench/releases/latest)** · [查看所有版本](https://github.com/LWS-CSDN/code-workbench/releases)

1. 从发布页下载 `Code-Workbench-<版本>-x64-setup.exe`，双击并选择「安装」，然后从开始菜单打开 **Code Workbench**。
2. 在「设置」保存自己的 Anthropic API Key，再选择可发送给 Anthropic 的测试项目文件夹。
3. 输入问题并发送。真实调用需联网，按 API 用量计费。应用不会复用 Claude 订阅额度。

应用密钥经 Windows 加密保存在本机，对话历史也保存在本机；不要在未获授权的项目中发送秘密或客户数据。安装程序未签名，Windows 可能显示提示。可从关于页更新或运行新版安装程序升级；卸载可从 Windows 设置中的「已安装的应用」完成。

## 0.4.7 安装诊断

本版 MSI 请求 Windows Installer 将详细日志写入临时目录，无需先打开工作台。系统策略和显式日志选项可能改变日志位置或记录级别。此前观察到的 `1926`（回滚文件权限被拒）及向导无法取消问题尚未确认修复。

安装失败时，在 PowerShell 中运行仓库提供的只读脚本（也可以单独下载此脚本）。不重新运行 MSI，不需管理员权限：

```powershell
.\tools\Get-WorkbenchInstallReport.ps1
# 已知日志位置时，包括 0.4.6 只有错误行的日志：
.\tools\Get-WorkbenchInstallReport.ps1 -LogPath "$env:TEMP\MSI示例.LOG"
```

默认查找 `%TEMP%` 中最近可识别为 Code Workbench 的 MSI 日志。`LogName` 是文件名；`ExitCode` 是最终客户端退出码；`FirstFailedAction` 是最早记录返回值 3 的动作，而非已证明的根因。`Error1926Count`、`Error1402Count` 是匹配的日志行数。没有最终结果时显示 `Unknown`；`RollbackObserved` 为 `false` 只表示未匹配到回滚执行提示。优先分享摘要，原始详细日志可能包含本机路径和用户名。

## 常用操作

| 操作 | 从哪里使用 |
| --- | --- |
| 引用项目代码 | 在输入框键入 `@` 和文件名，用方向键选择文件，按 Enter 添加引用。例如输入 `@main.ts:80-110` 可指定第 80 至 110 行；发送前可移除。 |
| 用截图提问 | 把 PNG 或 JPEG 粘贴或拖入输入区，检查缩略图后发送。支持单独发图，每条消息最多 4 张，合计最多 8 MiB。 |
| 测试官方连接 | 在「设置 → 官方连接」点击测试，用已保存的密钥和当前模型发起最小请求，会产生少量 API 用量。 |
| 复制诊断摘要 | 从「设置 → 关于」复制版本、平台和运行状态。若窗口启动或渲染失败，可在原生对话框复制故障摘要并重启。 |
| 检查更新 | 「设置 → 关于 → 检查更新」。按需连接 GitHub Releases，下载并校验新版 MSI，确认安装后退出工作台并静默升级。旧版本若在浏览器中下载了 MSI，请到同一发布页下载 `-setup.exe`。 |
| 重启工作台 | 从关于页或托盘菜单重启。如果回复仍在生成，先确认是否中断；请先处理未保存的数据。 |
| 最小化到托盘 | 在设置中开启后，点窗口最小化按钮即可隐藏到通知区域；单击托盘图标恢复。关闭按钮仍用于退出，不会悄悄转入后台。 |
| 重新发送 | 带附件的失败请求可在本次运行中重试，沿用发送时的代码和截图；重启后须重新添加附件，不会用历史中的标记冒充原文。每个会话最近一次失败的纯文本请求在重启后仍可手动重发，沿用原问题、模型、模式和上下文。打开会话不会自动调用 API。旧版未记录失败状态，升级不会为旧消息补上入口。手动重发会再次调用 API；如果只是写盘失败，请点「重试保存回复」，不会再次调用 API。 |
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
