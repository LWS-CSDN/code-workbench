# Code Workbench 0.4.12 Windows 源码

本版采用 Swttch 的 WebView、插件后端和 Tauri 桌面宿主。Code Workbench 是独立适配项目。集成桌面应用遵循 GNU AGPL v3，原 Code Workbench 文件保留各自的 Apache-2.0 许可。安装目录的 `licenses` 包含两份上游许可证及原项目许可证。

- [完整上游适配源码及历史](https://github.com/LWS-CSDN/code-workbench/tree/f2bc6d1f1ba9008803ef608ff698820fb2838dde)
- [Swttch 插件源码](https://github.com/Swttch/swttch/tree/5ed3105e3cf7563a4bfa64e38cde4264501b93d8)
- [Swttch 桌面宿主源码](https://github.com/Swttch/swttch-desktop/tree/f2ecab73aae8adc946bf5fb7384da497aefdba07)

`build/workbench-native.sh` 提取固定源码并应用本仓库的桌面产品标识、免登录补丁、简体中文词典和关于页更新功能。Windows 构建使用 Git Bash、Node 24、Corepack、Rust stable、MSVC 和 WebView2。运行 `npm ci` 后，`npm run build` 构建原生宿主和插件运行时，`npm start` 启动构建结果，`npm run msi` 生成当前用户 MSI，并使用 .NET Framework 4 的 64 位 C# 编译器将同一 MSI 嵌入 `Code-Workbench-0.4.12-x64-setup.exe`。`npm test` 运行原生集成的无窗口回归。发布使用同一批源码构建和测试。
