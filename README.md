# Code Workbench

Windows x64 桌面应用，支持多会话标签、本地历史与续接、流式 Markdown 回复、只读工具活动卡片及独立设置页。不包含文件修改、命令执行或自动更新。

## 下载与安装

**[下载最新 Windows x64 MSI](https://github.com/LWS-CSDN/code-workbench/releases/latest)** · [查看所有版本](https://github.com/LWS-CSDN/code-workbench/releases)

1. 双击下载的 `.msi` 文件安装，然后从开始菜单打开 **Code Workbench**。
2. 在「设置」保存自己的 Anthropic API Key，再选择可发送给 Anthropic 的测试项目文件夹。
3. 输入问题并发送。真实调用需联网，按 API 用量计费。应用不会复用 Claude 订阅额度。

应用密钥经 Windows 加密保存在本机，对话历史也保存在本机；不要在未获授权的项目中发送秘密或客户数据。MSI 未签名，Windows 可能显示提示。更新版本通过手动安装新版 MSI 交付；卸载可从 Windows 设置中的「已安装的应用」完成。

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
