import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface InstallOptions {
  antigravity?: boolean;
  claude?: boolean;
  cursor?: boolean;
  all?: boolean;
  homeDir?: string;
}

export interface InstallTargetResult {
  target: 'antigravity' | 'claude' | 'cursor';
  installed: boolean;
  path: string;
  filesWritten: string[];
  message: string;
}

export interface PluginInstallStatus {
  repoRoot: string;
  cliPath: string;
  mcpAppBuilt: boolean;
  mcpAppPath: string;
  macosAppBuilt: boolean;
  macosAppPath: string;
  antigravity: { installed: boolean; path: string };
  claude: { installed: boolean; path: string };
  cursor: { installed: boolean; path: string };
}

export function resolveRepoPaths() {
  const repoRoot = path.resolve(__dirname, '../../..');
  return {
    repoRoot,
    cliDistPath: path.join(repoRoot, 'packages/server/dist/cli.js'),
    mcpAppHtmlPath: path.join(repoRoot, 'packages/web/dist-mcp/mcp-app.html'),
    macosAppPath: path.join(repoRoot, 'packages/macos-app/dist/SyncSpace.app'),
    nodeExecPath: process.execPath,
  };
}

export function getTargetPaths(homeDir = os.homedir()) {
  const antigravityDir = path.join(homeDir, '.gemini', 'config', 'plugins', 'syncspace');
  const claudeConfig =
    process.platform === 'darwin'
      ? path.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      : process.platform === 'win32'
      ? path.join(process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
      : path.join(homeDir, '.config', 'Claude', 'claude_desktop_config.json');
  const cursorConfig = path.join(homeDir, '.cursor', 'mcp.json');
  return { antigravityDir, claudeConfig, cursorConfig };
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function hasMcpEntry(configPath: string): Promise<boolean> {
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
    return Boolean(parsed?.mcpServers && 'syncspace' in parsed.mcpServers);
  } catch {
    return false;
  }
}

export async function getPluginInstallStatus(homeDir = os.homedir()): Promise<PluginInstallStatus> {
  const paths = resolveRepoPaths();
  const targets = getTargetPaths(homeDir);
  const [mcpAppBuilt, macosAppBuilt, agInstalled, claudeInstalled, cursorInstalled] = await Promise.all([
    fileExists(paths.mcpAppHtmlPath),
    fileExists(path.join(paths.macosAppPath, 'Contents', 'MacOS', 'SyncSpace')),
    fileExists(path.join(targets.antigravityDir, 'plugin.json')),
    hasMcpEntry(targets.claudeConfig),
    hasMcpEntry(targets.cursorConfig),
  ]);

  return {
    repoRoot: paths.repoRoot,
    cliPath: paths.cliDistPath,
    mcpAppBuilt,
    mcpAppPath: paths.mcpAppHtmlPath,
    macosAppBuilt,
    macosAppPath: paths.macosAppPath,
    antigravity: { installed: agInstalled, path: targets.antigravityDir },
    claude: { installed: claudeInstalled, path: targets.claudeConfig },
    cursor: { installed: cursorInstalled, path: targets.cursorConfig },
  };
}

function buildLogoSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128" fill="none">
  <defs>
    <filter id="softShadow" x="6" y="8" width="116" height="116" filterUnits="userSpaceOnUse">
      <feDropShadow dx="0" dy="2" stdDeviation="3.5" flood-color="#000000" flood-opacity="0.08"/>
    </filter>
  </defs>

  <!-- Pure white Apple squircle board -->
  <g filter="url(#softShadow)">
    <rect x="13" y="13" width="102" height="102" rx="24" fill="#FFFFFF"/>
    <rect x="13.5" y="13.5" width="101" height="101" rx="23.5" stroke="#1D1D1F" stroke-opacity="0.10" stroke-width="1"/>
  </g>

  <!-- Quiet micro-grid dots -->
  <g fill="#1D1D1F" fill-opacity="0.09">
    <circle cx="34" cy="34" r="1.25"/>
    <circle cx="54" cy="34" r="1.25"/>
    <circle cx="74" cy="34" r="1.25"/>
    <circle cx="94" cy="34" r="1.25"/>
    <circle cx="34" cy="54" r="1.25"/>
    <circle cx="54" cy="54" r="1.25"/>
    <circle cx="74" cy="54" r="1.25"/>
    <circle cx="94" cy="54" r="1.25"/>
    <circle cx="34" cy="74" r="1.25"/>
    <circle cx="54" cy="74" r="1.25"/>
    <circle cx="74" cy="74" r="1.25"/>
    <circle cx="94" cy="74" r="1.25"/>
    <circle cx="34" cy="94" r="1.25"/>
    <circle cx="54" cy="94" r="1.25"/>
    <circle cx="74" cy="94" r="1.25"/>
    <circle cx="94" cy="94" r="1.25"/>
  </g>

  <!-- Clean Apple System Blue connector -->
  <path d="M56 76 C64 76, 62 52, 70 52" stroke="#0071E3" stroke-width="2.4" stroke-linecap="round"/>

  <!-- Left neutral spatial card -->
  <rect x="26" y="64" width="30" height="24" rx="7" fill="#F5F5F7" stroke="#1D1D1F" stroke-opacity="0.18" stroke-width="1.5"/>
  <rect x="32" y="72.5" width="18" height="2.4" rx="1.2" fill="#1D1D1F" fill-opacity="0.72"/>
  <rect x="32" y="78" width="11" height="2.4" rx="1.2" fill="#6E6E73" fill-opacity="0.55"/>

  <!-- Right primary focal card -->
  <rect x="70" y="38" width="32" height="28" rx="8" fill="#FFFFFF" stroke="#0071E3" stroke-width="1.8"/>
  <rect x="76.5" y="47.5" width="19" height="2.6" rx="1.3" fill="#1D1D1F" fill-opacity="0.84"/>
  <rect x="76.5" y="53.5" width="12" height="2.4" rx="1.2" fill="#0071E3" fill-opacity="0.65"/>

  <!-- Minimal bottom-right focal ring -->
  <circle cx="86" cy="84" r="8.5" fill="#F4F8FD" stroke="#0071E3" stroke-width="1.6"/>
  <circle cx="86" cy="84" r="2.5" fill="#0071E3"/>
</svg>
`;
}

function buildSkillMarkdown(): string {
  return `---
name: syncspace
description: >-
  Collaborate with the user on a live, pure-white omnimodal spatial canvas (SyncSpace MCP App).
  Use whenever visual thinking beats linear chat: system architecture diagrams, trade-off comparisons,
  interactive mind maps, step-by-step explanations with a dedicated Markdown doc frame, live circling/pointing,
  or watching user sketches and mid-flight annotations.
---

# SyncSpace — Live Spatial Collaboration Canvas

Use \`syncspace\` when visual thinking beats linear chat — AND keep responses natural when drawing isn't needed.

## When to Reply Traditionally vs. When to Draw

- **Reply directly (no forced diagrams)**: For casual chat, recommendations (music, books, travel, food), writing/polishing, translation, straightforward Q&A, or code-only help, reply naturally in chat (or emit \`reply r1 <<< ... >>>\` via \`board_ops\` if collaborating inside the canvas). Never force 2×2 quadrants, decorative SVG charts, or rigid 3-step cards onto everyday prompts.
- **Draw organically when visuals genuinely help**: Use diagrams, spatial layouts, comparisons, or interactive sketches when topology, geometry, or multi-part structure communicates faster than prose. Choose only the primitives the topic needs instead of repeating one fixed template.

## Core Workflow

1. **Open the live canvas pane**: Call \`open_board\` (with \`{}\` or optional initial \`dsl\` / \`topic\`).
   - In Antigravity, \`open_board\` launches the interactive single-file MCP App in the side pane (\`aux_pane\`) or full-page sidebar (\`global\`).
2. **Respond immediately to \`[SyncSpace 实时协同]\` directives from the canvas**:
   - When the user types, circles, or interjects on the canvas, you receive a compact \`[SyncSpace 实时协同] [强度: ...]\` directive.
   - Apply incremental changes directly to the canvas with \`board_ops\` (never wipe existing valid content; preserve mid-flight context).
   - If the request does not benefit from drawing, emit \`reply r1 <<< ... >>>\` with clean Markdown prose rather than forcing a diagram.
   - Honor the requested strength:
     - **极速 / 轻量**: concise \`reply\` or 2–6 \`board_ops\` lines only, fastest turnaround.
     - **均衡**: natural \`reply\` for prose/Q&A/code, or clear grid-aligned nodes / tailored visual when spatial layout helps.
     - **深度**: thorough \`reply\` or comprehensive structured visual + \`frame ... kind=doc\` + milestone \`snap\`.
   - Keep your chat reply to at most **one short confirmation sentence** when responding to an active canvas directive — put the content onto the board!
3. **Draw and organize organically with Antigravity Studio visual craft**: Call \`board_ops\` with line-oriented **SyncDSL**.
   - **Match the medium to the topic**:
     - When explaining concepts, math, physics, or AI/ML visually: draw a bespoke **\`svg\`** illustration (\`svg fig1 "Title" @64,144 w=460 h=264 <<< ... >>>\`) with a \`#F8F9FC\` soft plot backdrop, faint gridlines, \`<linearGradient>\` valley shading, double-ring focal points, and white pill callout tags; pair with tonal **\`formula\`** plaques, open-paper **\`step\`** derivations, or **\`v=margin\`** notes as appropriate.
     - When designing engineering architectures: use 8px-aligned \`frame kind=group\` spatial islands, anchor one focal hub with \`fill=solid #ink\`, keep peers clean (\`#ink fill=soft\` / \`#slate fill=soft\`), and highlight the critical path with \`-> ... #blue\`.
   - **8px grid & 80/20 Neutral-First Palette**: Keep ~80% neutral (\`#ink\` \`#121317\` / \`#slate\` \`#F8F9FC\`), reserve \`#blue\` (\`#3279F9\`) for primary focus, \`#emerald\` (\`#188038\`) for optimal/target states, \`#amber\`/\`#red\` (\`#D93025\`) strictly for pitfalls/warnings. Never emit decorative background gradient/airbrush blobs unless explicitly sketching or showing a heatmap.
4. **Keep cards crisp; put long prose in Reply or Doc Frames**:
   - Use short labels on \`box\` / \`card\` / \`t\` nodes (no decorative emoji).
   - Use \`reply r1 <<< ... >>>\` for direct conversational/Markdown replies, or a scrollable \`frame ... kind=doc\` + \`doc <id> <<< ... >>>\` alongside a diagram.
5. **Stay in sync with the user**:
   - Call \`board_read\` for an ultra-compact semantic snapshot of current elements and human annotations.
   - Call \`board_peek\` when you need a cropped visual ROI screenshot (e.g. pasted images or freehand drawings).
   - Call \`board_watch\` when the user wants continuous real-time listening for circles, notes, or mid-flight thoughts.
   - Call \`board_history\` (or \`snap\` / \`arch\` in SyncDSL) to preserve milestones or pull archived ideas back.

## Quick SyncDSL Cheat Sheet

\`\`\`text
# Direct traditional Markdown reply (when no diagram is needed)
reply r1 <<<
Here is a clean, direct answer with **Markdown**, lists, or \`code\`:
- Point one
- Point two
>>>

# Master-teacher whiteboard: custom SVG figure + LaTeX formula + open-paper steps
t title "Gradient Descent Intuition" @64,48 #ink sz=l v=plain
svg fig1 "Loss Curve J(θ)" @64,144 w=460 h=240 #slate <<<
<svg viewBox="0 0 460 240" fill="none">
  <rect x="20" y="12" width="420" height="216" rx="14" fill="#F8F9FC"/>
  <path d="M 64 44 Q 230 280 396 44" stroke="#121317" stroke-width="2" stroke-linecap="round"/>
  <circle cx="136" cy="118" r="8" fill="#3279F9" fill-opacity="0.16"/>
  <circle cx="136" cy="118" r="4" fill="#3279F9"/>
</svg>
>>>
formula eq1 "\\theta_{t+1} = \\theta_t - \\eta \\nabla J(\\theta_t)" @64,408 #ink "Move downhill by step size η"
step s1 "01" "Negative Gradient" "Gradient $\\nabla J$ points uphill, so $-\\nabla J$ points steepest downhill." @552,144 w=312 #blue

# Engineering architecture: 8px-aligned nodes + layout symmetry
box api "API Gateway" @64,160 w=184 h=56 #ink
box cache "Redis Cache" @right:api+72 w=184 h=56 #blue
layout api,cache row gap=72
-> api cache "read-through" #slate

# Scrollable Markdown Doc Frame (with $inline$ and $$display$$ math)
frame f_doc "Lesson Handout" @912,48 w=464 h=680 kind=doc #slate
doc f_doc <<<
### Worked Example
- With $\\eta = 0.2$, step 1 reaches $\\theta_1 = 5.4$.
>>>

# Milestones & cleanup
snap "v1 Lesson Board" "Initial sketch, equation, and handout"
\`\`\`

## Guardrails

- Respect human-locked elements: \`board_ops\` automatically skips locked elements the user is editing.
- Prefer incremental edits (\`board_ops\`) over wiping the board; use \`arch <ids> "Title" "Summary" clear\` to tidy superseded sketches cleanly into History.
- Never dump large paragraphs into tiny boxes; keep the pure-white canvas airy, quiet, and scannable.
`;
}

function buildMcpWrapperScript(cliDistPath: string, nodeExecPath: string): string {
  const escapedCli = cliDistPath.replace(/"/g, '\\"');
  const escapedNode = nodeExecPath.replace(/"/g, '\\"');
  return `#!/usr/bin/env bash
set -euo pipefail

CLI_JS="${escapedCli}"
NODE_BIN="\${SYNCSPACE_NODE:-\${CON_BOARD_NODE:-}}"

if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  if [ -x "${escapedNode}" ]; then
    NODE_BIN="${escapedNode}"
  elif command -v node >/dev/null 2>&1; then
    NODE_BIN="$(command -v node)"
  elif [ -x "/opt/homebrew/bin/node" ]; then
    NODE_BIN="/opt/homebrew/bin/node"
  elif [ -x "/usr/local/bin/node" ]; then
    NODE_BIN="/usr/local/bin/node"
  else
    echo "[syncspace-mcp] Error: Node.js runtime not found. Set SYNCSPACE_NODE or install Node >= 20." >&2
    exit 1
  fi
fi

exec "$NODE_BIN" "$CLI_JS" mcp "$@"
`;
}

async function installAntigravityPlugin(homeDir: string): Promise<InstallTargetResult> {
  const { cliDistPath, nodeExecPath } = resolveRepoPaths();
  const { antigravityDir } = getTargetPaths(homeDir);

  const binDir = path.join(antigravityDir, 'bin');
  const assetsDir = path.join(antigravityDir, 'assets');
  const skillDir = path.join(antigravityDir, 'skills', 'syncspace');

  await Promise.all([
    fs.mkdir(binDir, { recursive: true }),
    fs.mkdir(assetsDir, { recursive: true }),
    fs.mkdir(skillDir, { recursive: true }),
  ]);

  const pluginJsonPath = path.join(antigravityDir, 'plugin.json');
  const mcpConfigPath = path.join(antigravityDir, 'mcp_config.json');
  const binPath = path.join(binDir, 'syncspace-mcp');
  const logoPath = path.join(assetsDir, 'logo.svg');
  const skillPath = path.join(skillDir, 'SKILL.md');

  // Strictly adheres to Antigravity plugin.json allowed fields
  const pluginManifest = {
    name: 'syncspace',
    displayName: 'SyncSpace',
    description:
      'Full-page live omnimodal spatial whiteboard for Antigravity — real-time streaming diagrams, annotations, native brushes, and instant model & thinking-depth switching.',
    version: '0.2.0',
    logo: 'assets/logo.svg',
    suggestedPrompts: [
      '打开 SyncSpace 实时画板，把高并发缓存架构画成清晰结构图',
      '在 SyncSpace 画板上对比三种学习方法，并保留右侧详细解释区',
      '打开画板并监听我的圈选与批注，随时响应我的中途插话',
    ],
  };

  const mcpConfig = {
    mcpServers: {
      syncspace: {
        command: 'bash',
        args: ['${PLUGIN_ROOT}/bin/syncspace-mcp', '--dir=${PLUGIN_DATA}'],
      },
    },
  };

  await Promise.all([
    fs.writeFile(pluginJsonPath, `${JSON.stringify(pluginManifest, null, 2)}\n`, 'utf8'),
    fs.writeFile(mcpConfigPath, `${JSON.stringify(mcpConfig, null, 2)}\n`, 'utf8'),
    fs.writeFile(binPath, buildMcpWrapperScript(cliDistPath, nodeExecPath), { encoding: 'utf8', mode: 0o755 }),
    fs.writeFile(logoPath, buildLogoSvg(), 'utf8'),
    fs.writeFile(skillPath, buildSkillMarkdown(), 'utf8'),
  ]);

  // Explicitly ensure executable mode even if file already existed with narrower perms
  await fs.chmod(binPath, 0o755);

  return {
    target: 'antigravity',
    installed: true,
    path: antigravityDir,
    filesWritten: [pluginJsonPath, mcpConfigPath, binPath, logoPath, skillPath],
    message: `Installed Antigravity local plugin to ${antigravityDir}`,
  };
}

async function mergeJsonMcpConfig(
  target: 'claude' | 'cursor',
  configPath: string
): Promise<InstallTargetResult> {
  const { cliDistPath, nodeExecPath } = resolveRepoPaths();
  await fs.mkdir(path.dirname(configPath), { recursive: true });

  let existing: Record<string, unknown> = {};
  if (await fileExists(configPath)) {
    const raw = (await fs.readFile(configPath, 'utf8')).trim();
    if (raw.length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        throw new Error(`Refusing to overwrite invalid JSON in ${configPath}: ${String(err)}`);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Refusing to overwrite non-object JSON in ${configPath}`);
      }
      existing = parsed as Record<string, unknown>;
    }
  }

  const prevServers =
    existing.mcpServers && typeof existing.mcpServers === 'object' && !Array.isArray(existing.mcpServers)
      ? (existing.mcpServers as Record<string, unknown>)
      : {};

  const next = {
    ...existing,
    mcpServers: {
      ...prevServers,
      syncspace: {
        command: nodeExecPath,
        args: [cliDistPath, 'mcp'],
      },
    },
  };

  await fs.writeFile(configPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');

  return {
    target,
    installed: true,
    path: configPath,
    filesWritten: [configPath],
    message: `Merged SyncSpace MCP server into ${configPath}`,
  };
}

export async function installLocalPlugins(opts: InstallOptions = {}): Promise<InstallTargetResult[]> {
  const homeDir = opts.homeDir || os.homedir();
  const targets = getTargetPaths(homeDir);

  const wantAll = Boolean(opts.all);
  const explicitAny = Boolean(opts.antigravity || opts.claude || opts.cursor || wantAll);

  // Default to installing the Antigravity local plugin if no target flags were specified
  const doAntigravity = wantAll || Boolean(opts.antigravity) || !explicitAny;
  const doClaude = wantAll || Boolean(opts.claude);
  const doCursor = wantAll || Boolean(opts.cursor);

  const results: InstallTargetResult[] = [];
  if (doAntigravity) {
    results.push(await installAntigravityPlugin(homeDir));
  }
  if (doClaude) {
    results.push(await mergeJsonMcpConfig('claude', targets.claudeConfig));
  }
  if (doCursor) {
    results.push(await mergeJsonMcpConfig('cursor', targets.cursorConfig));
  }
  return results;
}
