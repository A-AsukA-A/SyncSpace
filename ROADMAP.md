# SyncSpace 演进路线图（Roadmap）

本文档记录 SyncSpace 面向长期日常使用与开源社区演进的三个核心阶段，并与 [GitHub Issues](https://github.com/A-AsukA-A/SyncSpace/issues) 保持同步追踪。

## 优先级总览

| 阶段 | 主题 | 核心价值 | 追踪 Issue | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 1** | 画板基础体验补齐 | 补全多看板管理、导出一致性、开放格式导入导出与本地安全/容错 | [#1](https://github.com/A-AsukA-A/SyncSpace/issues/1) | Completed |
| **Phase 2** | 视觉自检闭环（Screenshot-in-the-Loop） | AI 在复杂排版后自动截屏审视，自主修正裁切、溢出与留白异常 | [#2](https://github.com/A-AsukA-A/SyncSpace/issues/2) | Completed |
| **Phase 3** | 交互式微组件（Interactive Widgets） | 在纯白画板上原生承载带参数滑块的数学/物理图、可筛选表与步进推演器 | [#3](https://github.com/A-AsukA-A/SyncSpace/issues/3) | Completed |

> **交付说明**：Phase 1–3 已完成实现并经过全部 6 个 workspace 自动化测试（42/42 通过）及隔离服务与浏览器端到端验收（参见提交 `8d22902`、`4394c40`、`d9682a1`）。

---

## Phase 1：画板基础体验补齐（[#1](https://github.com/A-AsukA-A/SyncSpace/issues/1)）

**目标**：让多看板管理、导出效果、安全性与前端容错达到成熟白板工具的日常可用标准。

- **多看板生命周期管理**：在 `packages/engine/src/storage.ts`、`packages/server/src/daemon.ts`、`packages/protocol/src/types.ts` 与 `packages/web/src/App.tsx` 中补齐看板**重命名**与**删除**。
- **导出一致性与命名清理**：同步 `packages/web/src/utils/export-board.ts` 的 PNG 图片导出逻辑与 `BoardNodeCard.tsx`（自适应 Studio `contain` + 独立底部标题栏），并清理遗留旧名（如 `'Con Board 讲义'`、`'con-breath-demo'`）。
- **通用格式导入导出**：支持导出标准 `SVG` 与 `.syncspace.json` 工程文件，并支持导入 `.syncspace.json` 恢复画板。
- **稳定性与安全加固**：收紧本地服务 CORS Origin 白名单（仅放行本机来源与 MCP App 沙箱），并为 Web 前端添加全局 React `ErrorBoundary`。

**验收标准**：
- 看板列表可直接新建、重命名、切换与删除并持久化。
- 导出 PNG 与画板预览完全一致；支持 `SVG` 与 `.syncspace.json` 往返导出/导入。
- 外部网页无法跨域调用本地写接口；单卡片渲染异常不会导致整页白屏。

---

## Phase 2：视觉自检闭环（[#2](https://github.com/A-AsukA-A/SyncSpace/issues/2)）

**目标**：复用现有 `board_peek` / `captureBoardRoi` 能力，在 AI 完成多元素复杂排版后自动“回看一眼”渲染画面，发现并修正肉眼可见的排版问题。

- **回合后自动截屏**：在包含多元素/复杂布局的 AI 回合结束后，按画板内容外接框截取紧凑缩略图。
- **多模态视觉评审**：将缩略图与精简语义状态发回多模态模型，识别文本/表格溢出、裁切、重叠或意外大块留白。
- **有界增量修复**：仅执行一轮紧凑 SyncDSL 局部修正（`m` / `s` / `layout` / `rm`），严格跳过人类软锁元素（`LOCKED_BY_HUMAN`）。
- **开关与遥测控制**：在 `SettingsPopover.tsx` 提供自检开关，每回合严格上限 1 次自检，并在遥测面板展示额外耗时与 Token。

**验收标准**：
- 开启自检后能够自动修复常见排版拥挤或裁切问题，且不破坏用户已锁定的内容。
- 每回合最多触发 1 次自检，可随时在设置中关闭。

---

## Phase 3：交互式微组件（[#3](https://github.com/A-AsukA-A/SyncSpace/issues/3)）

**目标**：超越静态流程图与固定 SVG，把 SyncSpace「名师板书 + 空间思考」的优势延伸到可交互演示组件。

- **协议与 SyncDSL 原语**：在 `packages/protocol`（`types.ts`、`parser.ts`、`serializer.ts`、`prompt.ts`）中定义 `WidgetElement` 与紧凑 `widget` 原语。
- **安全声明式运行时**：在 `BoardNodeCard.tsx` 内渲染结构化声明式组件（不执行任意非安全脚本），优先支持：
  - 带参数滑块的数学/物理函数与几何演示图（如学习率、波形、梯度变化）
  - 支持排序与筛选的对比数据表
  - 可前后步进的状态机/算法步骤推演器
- **持久化与导出兜底**：在 `BoardState` 中持久化组件定义与交互参数状态；PNG / Markdown 导出时输出清晰静态视图，并兼容人类软锁与撤销/重做。

**验收标准**：
- AI 可用简洁 SyncDSL 生成可拖动参数、可筛选排序或可步进的画板组件。
- 刷新页面后状态保持完整，导出 PNG / Markdown 时具备清晰的静态降级呈现。

---

## 协同与需求追踪

新增功能提案、缺陷或阶段拆解统一记录在 [GitHub Issues](https://github.com/A-AsukA-A/SyncSpace/issues)，并按 `phase-1` / `phase-2` / `phase-3` 标签归档推进。
