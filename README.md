# Agy Design Studio (`agy-plugin-design`)

![Agy Design Studio](assets/cover.png)

面向 **Google Antigravity**（基于 [Agy-Daddy](https://github.com/agy-daddy/agy-daddy) 微内核 v2 底座）的 **Open Artifacts 宿主集成壳插件**：保留 Agy-Daddy 顶栏胶囊、右侧边栏直嵌体验与工作区读写授权管理，底层通过 `@openartifactsai/harness-kit` 对接统一本地 `open-artifacts` Daemon，一次解锁全部 **9 类作品 + 模板市场 + 评论标注回流 + 纯 MIT / Apache-2.0 开源合规**。

| 工作台项目库 | 画布编辑器 |
| :---: | :---: |
| ![工作台项目库](assets/gallery.png) | ![画布编辑器](assets/editor.png) |

---

## 九类内置作品（Open Artifacts v0.37.1）

| 类型 | 说明 | 识别文件 | 导出格式 | 兼容旧 ID |
|---|---|---|---|---|
| **Slides（幻灯片）** | 可编辑/可演示幻灯片、内嵌活作品、图表属性编辑 | `project/deck.json` | PDF / PPTX / HTML / PNG | `claude-slides` |
| **Design（设计画布）** | `.dc.html` 无限画布、多画板、组件与交互原型 | `project/canvas.json` | PNG / JPEG / PDF / HTML | `claude-design` |
| **Design System（设计系统）** | 可检索品牌手册、多主题 Token、WCAG 对比度、自定义 HTML 页、整本打印 | `project/design-system.json` | ZIP | `claude-design-system` |
| **Whiteboard（白板）** | 共享无限白板：便签、图形、连线、手绘、表格、计时器 | `db/board/meta.json` | PNG / GIF / MP4 | — |
| **Sheets（电子表格）** | 完整公式引擎、多工作表、筛选、条件格式与图表 | `sheet/sheet.json` | XLSX / CSV | — |
| **Data（数据看板）** | 上传文件 + MCP 查询 + 数值溯源实时看板 | `db/dash/meta.json` | PDF / HTML / JSON | `claude-dashboard` |
| **Docs（协作文档）** | 多标签活文档、修订建议、版本历史，支持推微信草稿箱/飞书/Google Docs | `doc/doc.json` | MD / DOCX / PDF / HTML | — |
| **Motion（短动画）** | 声音、字幕、时间轴与帧级评论短动画 | `db/film/meta.json` | MP4 / GIF / MOV / HTML / ZIP | `claude-motion` |
| **Page（自由页面）** | 自由 HTML 互动页面/小工具，支持按需声明本地能力 | `index.html` + `.artifact.json` | HTML | — |

---

## 分体分发架构（薄壳 + 按需运行时）

本插件不再在仓库内静态打包 154 个旧版 `baoyu-design` 文件，而是采用 **薄壳 + 按需运行时** 架构：

1. **优先复用本机已有运行时**：若环境变量（`AGY_DESIGN_OA_RUNTIME` / `OPEN_ARTIFACTS_RUNTIME_DIR`）或本机已授权目录已有兼容版本的 Open Artifacts 运行时，零下载直接连接。
2. **一键按需下载（SHA-512 强校验）**：首次打开若未检测到运行时，点击工作台内 **「一键安装并启动运行时」**，按 `vendor/runtime-manifest.json` 从 `registry.npmjs.org`（失败自动回退 `registry.npmmirror.com`）下载并做严格 `sha512` 校验后原子解压。
3. **离线 `.tgz` 导入**：无外网环境可展开 **「离线 .tgz 导入」**，选择本地 `@openartifactsai-cli-0.37.1.tgz` 校验并解压。
4. **旧版 `.design/` 作品无缝兼容**：继续识别当前工作区下的 `<workspace>/.design/*` 目录，点击顶部快捷条即可在 Open Artifacts 中直接打开。

---

## 安装与使用（非开发者操作指南）

### 第一步：安装并授权插件
1. 打开 **Google Antigravity** → 点击顶部栏 **Agy-Daddy 设置** → 进入 **插件管理**。
2. 安装 **Agy Design Studio**（`agy-daddy.design`），在权限确认弹窗中同意授权并启用。
3. 预期看到：顶部栏右侧出现 **Design** 胶囊按钮。

### 第二步：打开工作台并管理工作区权限
1. 可从以下任一入口唤起或收起 **Agy Design Studio**（均可在插件设置中单独开关）：
   - 顶栏右侧 **Design** 胶囊按钮（或按 `Option + Command + P` / `Alt + Ctrl + P`）
   - 左侧边栏增强视图「插件」「自动化」导航区中的 **设计工作台** 入口
   - 窗口右侧边栏插件入口栏中的 **设计工作台** 图标入口
2. 右侧边栏立即展开 **Agy Design Studio**，顶部工具栏包含：
   - 当前工作区名称
   - **工作区读写权限状态胶囊**（支持在面板内按最小权限分别申请「仅可读」/「可读写」或撤销授权）
   - **外置浏览器打开** 与 **关闭** 按钮
3. 首次使用点击 **「一键安装并启动运行时」**，进度条完成后自动加载完整的 Open Artifacts 作品库与模板页；在作品内发送评论或从模板启动任务时，消息会直接回流到 Antigravity 对话输入框。

---

## 权限与安全边界

- 渲染层运行于 `world: "isolated"`，不申请 `page:main-world`、`host:launch-args`、`host:control`、`rpc:write`、`fs:brain-read`。
- 声明的最小权限集合：`dom:read`、`dom:write`、`rpc:read`、`fs:user-files`、`net:listen`、`net:outbound:registry.npmjs.org`、`net:outbound:registry.npmmirror.com`、`process:spawn`。
- 两个出站域名仅用于按 `vendor/runtime-manifest.json` 下载经 `sha512` 校验的 `@openartifactsai/cli` 运行时包。
- 本地 Shell 服务仅绑定 `127.0.0.1`，所有 `POST` 路由强制执行 `Host` 回环检查、`Content-Type: application/json`、同源 `Origin` 校验与 64 KiB 请求体上限。

---

## 开发与验证

```bash
node tools/vendor-open-artifacts.mjs --check
npm run verify
npm run typecheck
npm test
bash bin/package.sh
```

更新上游 Open Artifacts 版本：
```bash
node tools/vendor-open-artifacts.mjs manifest --version <新版本号>
node tools/vendor-open-artifacts.mjs bundle-kit --version <新版本号>
node tools/vendor-open-artifacts.mjs --check
```

## 许可证

- 插件本体（宿主适配层、渲染层、本地壳服务、运行时管理器与测试）：**MIT License**（见 [LICENSE](LICENSE)）。
- Open Artifacts Harness SDK（`src/vendor/harness-*.mjs`）与按需运行时（`@openartifactsai/cli`）：**Apache License 2.0**（见 [NOTICE.md](NOTICE.md) 与 [vendor/LICENSE.open-artifacts](vendor/LICENSE.open-artifacts)）。
