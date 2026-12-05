# SyncSpace

> 告别回合制聊天框——面向所有 AI 的实时、低 Token、全兼容空间协同看板（支持矢量图、LaTeX 公式、教学步骤卡、原生位图笔刷、可滚动 Markdown 讲义区、中途插话热转向与 AI 自主语义历史）。

## 核心特性

- **实时 SyncDSL 流式构图**：AI 输出按行与子行 token 毫秒级落笔到画板，支持定制 SVG 图示、LaTeX 数学公式、步骤卡、架构节点、连线与自动碰撞避让。
- **双工空间协同与中途插话**：AI 正在绘制时按 `Space` / `⌘K` 随时注入新想法（热转向不推倒重来）；用户选中或双击编辑的元素自动加人类软锁，防止被 AI 覆盖。
- **本地几何感知 + 按需视觉 ROI**：手绘圈选、箭头与下划线在本地零 Token 解析；涂鸦或粘贴图片时按需截取局部 ROI 供多模态模型查看。
- **多模型与本地零 Key 协同**：支持 Antigravity 本地持久化引擎、Google Gemini、OpenAI 兼容接口（DeepSeek / Qwen / OpenRouter / vLLM）、Anthropic Claude、本地 Ollama 与离线呼吸演示模式。
- **实拍图优选与 Studio 展示框**：支持 `wiki:` / `https://` 在线图片自动检索、缓存与 Wikipedia 产品实拍图优选，并根据图片比例自适应全铺或 Studio 展示框。
- **通用 MCP App & 原生 macOS 桌面端**：内置符合 SEP-1865 标准的单文件 MCP App（`ui://syncspace/app.html`），以及零第三方依赖的原生 Swift/WebKit `SyncSpace.app`。
- **交互式微组件（Interactive Widgets）**：支持参数滑块函数曲线图（零 `eval` 安全求值）、可筛选排序数据表与分步算法推演器，支持状态持久化与静态导出兜底。
- **视觉自检闭环（Screenshot-in-the-Loop）**：可在设置中开启复杂排版后的自动截屏评审，每回合最多执行 1 轮有界局部微调并严格尊重人类软锁。
- **多看板管理与开放格式导入导出**：支持看板新建/重命名/切换/删除，支持导出 Markdown 讲义、高清 PNG、标准 SVG 及 `.syncspace.json` 工程文件往返导入；内置本机 Origin/CORS 白名单与组件级 `ErrorBoundary`。

## 仓库结构

```text
packages/
  protocol/     # @syncspace/protocol — SyncDSL 流式解析、语义序列化与系统提示词
  engine/       # @syncspace/engine — 空间布局/避让引擎、本地几何感知、持久化存储
  ai-runtime/   # @syncspace/ai-runtime — 多模型流式适配器与中途热转向控制器
  mcp-server/   # @syncspace/mcp-server — 通用 MCP Server 与单文件 MCP App 桥接
  web/          # @syncspace/web — React 19 + Vite 纯白空间画板与 MCP App UI
  server/       # @syncspace/server — HTTP/WS 守护进程、图片代理与 CLI/插件安装器
  macos-app/    # 原生 macOS AppKit + WKWebView 桌面/菜单栏伴侣应用
```

## 快速启动

```bash
git clone https://github.com/A-AsukA-A/SyncSpace.git
cd SyncSpace
npm install
npm run build
npm start
```

打开浏览器访问 `http://127.0.0.1:4321`：
- **免 Key 即刻体验**：默认提供离线演示模式，无需配置 API Key 即可体验流式矢量构图、原生位图笔刷、Markdown 解释区、圈选追问与历史快照。
- **接入 Google Gemini / OpenAI / Claude / Ollama**：点击右上角设置按钮配置，或启动前设置环境变量（如 `export GEMINI_API_KEY=...`）。

### 运行测试

```bash
npm test
```

## 原生 macOS 客户端（SyncSpace.app）

```bash
bash packages/macos-app/build.sh
open packages/macos-app/dist/SyncSpace.app
# 或通过 CLI 启动：
npm run app
```

## 作为通用 MCP 插件接入任意 AI

一键安装本地插件（默认安装 Antigravity 插件至 `~/.gemini/config/plugins/syncspace`，也支持 `--claude` / `--cursor` / `--all`）：

```bash
npm run install:plugin
# 或全局/npx 调用：
npx syncspace install --all
```

或在任意支持 MCP 的客户端（Claude Desktop / Antigravity / Cursor / Windsurf / Gemini CLI）配置中添加：

```json
{
  "mcpServers": {
    "syncspace": {
      "command": "node",
      "args": ["<path-to-SyncSpace>/packages/server/dist/cli.js", "mcp"]
    }
  }
}
```

暴露的通用工具：
- `open_board`：在侧边栏或全屏工作区打开/聚焦 SyncSpace 实时画板（MCP App 入口）
- `board_ops`：极简低 Token 批量/流式 SyncDSL 画板操作（矢量、公式、步骤卡、位图笔刷、讲义区、历史归档）
- `board_read`：极低 Token 读取当前画板空间语义状态
- `board_peek`：按需截取画板局部 ROI 视觉图（供多模态模型查看贴图与手绘）
- `board_history`：查看、恢复或拖回 AI 沉淀的历史卡片
- `board_watch`：长监听用户在画板上的圈点、写字与中途插话

## 常用快捷键 & 环境变量

- `Space` / `⌘K`：呼出「中途插话」浮条（AI 绘制时输入可立即热转向）
- `双击空白处`：原地直接写字
- `⌘V`：直接粘贴截图/图片到画板
- `V` 选择拖动 · `C` 圈点批注 · `P` 矢量钢笔 · `B` 原生位图画笔 · `E` 橡皮 · `T` 文字
- `⌘Z` / `⌘⇧Z`：撤销 / 重做

可选环境变量：
- `SYNCSPACE_PORT`：服务端口（默认 `4321`）
- `SYNCSPACE_DIR`：画板持久化数据目录（默认 `~/.syncspace`）
- `SYNCSPACE_NODE`：显式指定 `node` 可执行文件路径
- `GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`：直连云端模型 API Key

## 演进路线图

Phase 1（画板基础体验补齐）、Phase 2（视觉自检闭环）与 Phase 3（交互式微组件）均已完成交付并验证，详情见 [ROADMAP.md](./ROADMAP.md) 与 [GitHub Issues](https://github.com/A-AsukA-A/SyncSpace/issues)。
