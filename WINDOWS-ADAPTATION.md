# Swttch Windows 适配分支

这是非官方开发分支，不是 Code Workbench 0.4.x 的就地升级。不要将开发安装包发布为上游官方发行版。

| 来源 | 固定提交 | 位置 |
| --- | --- | --- |
| [Swttch/swttch](https://github.com/Swttch/swttch/commit/5ed3105e3cf7563a4bfa64e38cde4264501b93d8) | `5ed3105`（v0.39.4） | 根目录；原版聊天 WebView 和 CLI 后端 |
| [Swttch/swttch-desktop](https://github.com/Swttch/swttch-desktop/commit/f2ecab73aae8adc946bf5fb7384da497aefdba07) | `f2ecab7` | `packages/swttch-desktop/`；原版 Tauri 宿主、终端和分屏 |

改动（2026-12-09）：组合上述两个源码树，新增独立的 Windows 构建工作流；未把旧工作台的固定模型菜单或只读后端移植进来。保留两个上游 LICENSE、版权与第三方声明。按 AGPL 分发修改版时须履行相应源码和通知义务。

上游桌面端要求单独登录 Swttch；Claude Code 登录及用户配置仍由本机 CLI 管理。桌面源码固定引用的上游 CI 基线与本分支选用的插件版本不同，兼容性须通过实际构建和隔离验收确认。不要把库存清单测试视为真实会话或安装验证。

`.github/workflows/workbench-windows.yml` 面向一次性 Windows runner 构建和测试，不发布 Release、不在用户桌面安装。需要 Node 24、pnpm/Corepack、Rust stable 与 MSVC。发布前还须核对独立产品标识/安装路径、第三方资产许可及源码交付、登录流程、真实 CLI 模型选择、权限弹窗和升级行为。不要将未经验证的包用于覆盖旧版。
