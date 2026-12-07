# Code Workbench

Windows x64 桌面应用。`0.3.0` 使用深色双栏工作台，提供流式 AI 对话、停止生成、只读项目工具，以及上一次本地会话续接。不包含文件修改、命令执行或在线更新。

1. 从源码启动可运行 `npm ci` 和 `npm start`。如需安装，在项目根目录运行 `npm run msi` 生成安装包，再双击 `release/Code-Workbench-0.3.0-x64.msi`。安装后可从开始菜单打开 **Code Workbench**。
2. 在「设置」保存自己的 Anthropic API Key，再选择可发送给 Anthropic 的测试项目文件夹。
3. 输入问题并发送。真实调用需联网，按 API 用量计费。应用不会复用 Claude 订阅额度。

应用密钥经 Windows 加密保存在本机，对话历史也保存在本机；不要在未获授权的项目中发送秘密或客户数据。MSI 未签名，Windows 可能显示提示。更新版本通过手动安装新版 MSI 交付；卸载可从 Windows 设置中的「已安装的应用」完成。

## 开发与验证

开发机使用 Node.js 22 或以上，目标电脑无需另装 Node.js、Python 或 IDE。

```powershell
npm ci
npm test
npm run msi
./test/inspect-msi.ps1 -Msi ./release/Code-Workbench-0.3.0-x64.msi
./test/smoke-msi.ps1 -Msi ./release/Code-Workbench-0.3.0-x64.msi -CheckAiRuntime
```

冒烟脚本仅在没有本应用安装记录的交互式 Windows 会话中安装和卸载测试包，检查开始菜单窗口以及随包原生运行时版本，不会发起真实 API 请求。

## 许可证

本项目采用 [Apache License 2.0](LICENSE)。
