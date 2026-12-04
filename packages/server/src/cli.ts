#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SyncSpaceDaemon } from './daemon.js';
import { runStdioMcpServer } from '@syncspace/mcp-server';
import { installLocalPlugins, resolveRepoPaths } from './install.js';

type CliMode = 'serve' | 'mcp' | 'install' | 'app' | 'help';

interface ParsedArgs {
  mode: CliMode;
  port: number;
  dataDir?: string;
  open: boolean;
  installTargets: {
    antigravity: boolean;
    claude: boolean;
    cursor: boolean;
    all: boolean;
  };
}

function parseArgs(argv: string[]): ParsedArgs {
  let mode: CliMode = 'serve';
  const first = argv[0];
  if (first === 'mcp' || first === 'install' || first === 'app') {
    mode = first;
  } else if (first === '--help' || first === '-h' || first === 'help') {
    mode = 'help';
  }

  let port = Number(process.env.SYNCSPACE_PORT || process.env.CON_BOARD_PORT) || 4321;
  let dataDir = process.env.SYNCSPACE_DIR || process.env.CON_BOARD_DIR;
  let open = false;
  const installTargets = {
    antigravity: false,
    claude: false,
    cursor: false,
    all: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1]) {
      port = Number(argv[++i]);
    } else if (arg.startsWith('--port=')) {
      port = Number(arg.slice('--port='.length));
    } else if (arg === '--dir' && argv[i + 1]) {
      dataDir = argv[++i];
    } else if (arg.startsWith('--dir=')) {
      dataDir = arg.slice('--dir='.length);
    } else if (arg === '--open' || arg === '-o') {
      open = true;
    } else if (arg === '--antigravity') {
      installTargets.antigravity = true;
    } else if (arg === '--claude') {
      installTargets.claude = true;
    } else if (arg === '--cursor') {
      installTargets.cursor = true;
    } else if (arg === '--all') {
      installTargets.all = true;
    } else if (arg === '--help' || arg === '-h') {
      mode = 'help';
    }
  }

  return { mode, port, dataDir, open, installTargets };
}

async function isDaemonAlive(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(700),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function openExternal(target: string, extraEnv?: Record<string, string>): void {
  const env = extraEnv ? { ...process.env, ...extraEnv } : process.env;
  if (process.platform === 'darwin') {
    const child = spawn('open', [target], { stdio: 'ignore', detached: true, env });
    child.unref();
  } else if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', target], { stdio: 'ignore', detached: true, env });
    child.unref();
  } else {
    const child = spawn('xdg-open', [target], { stdio: 'ignore', detached: true, env });
    child.unref();
  }
}

async function launchMacosApp(): Promise<boolean> {
  const { macosAppPath, repoRoot } = resolveRepoPaths();
  const binaryPath = path.join(macosAppPath, 'Contents', 'MacOS', 'SyncSpace');
  if (process.platform !== 'darwin' || !(await exists(binaryPath))) {
    return false;
  }
  const child = spawn('open', ['-a', macosAppPath], {
    stdio: 'ignore',
    detached: true,
    env: { ...process.env, SYNCSPACE_ROOT: repoRoot },
  });
  child.unref();
  return true;
}

function printHelp(): void {
  console.log(`
  ✦ SyncSpace — Real-time Spatial Canvas & Native MCP App

  Usage:
    syncspace [options]                     Start the local live canvas daemon
      --port <n> | --port=<n>               HTTP/WS port (default: 4321)
      --dir <path> | --dir=<path>           Persistent board data directory
      --open, -o                            Open native macOS app (if built) or browser

    syncspace mcp [--port <n>] [--dir <p>]  Start/attach daemon + stdio MCP App server
    syncspace install [targets]             Install local MCP plugin(s)
      --antigravity                         Install Antigravity plugin (~/.gemini/config/plugins/syncspace) [default]
      --claude                              Merge into Claude Desktop MCP config
      --cursor                              Merge into Cursor ~/.cursor/mcp.json
      --all                                 Install into Antigravity, Claude Desktop, and Cursor

    syncspace app                           Launch the native macOS SyncSpace.app
`);
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));

  if (parsed.mode === 'help') {
    printHelp();
    return;
  }

  if (parsed.mode === 'install') {
    const results = await installLocalPlugins(parsed.installTargets);
    console.log('\n  ✦ SyncSpace local plugin installer\n');
    for (const r of results) {
      console.log(`  ✓ [${r.target}] ${r.message}`);
      for (const f of r.filesWritten) {
        console.log(`      • ${f}`);
      }
    }
    console.log('');
    return;
  }

  if (parsed.mode === 'app') {
    const launched = await launchMacosApp();
    if (launched) {
      const { macosAppPath } = resolveRepoPaths();
      console.log(`  ✦ Launched native SyncSpace.app (${macosAppPath})`);
      return;
    }
    if (process.platform !== 'darwin') {
      console.error('  Native SyncSpace.app is macOS-only. Run `syncspace --open` to launch in your browser.');
      process.exitCode = 1;
      return;
    }
    console.error('  SyncSpace.app is not built yet. Build it first with:\n    bash packages/macos-app/build.sh');
    process.exitCode = 1;
    return;
  }

  const { port, dataDir } = parsed;

  if (parsed.mode === 'mcp') {
    const alive = await isDaemonAlive(port);
    if (!alive) {
      // Auto-spawn shared daemon in-process so Web UI + MCP App share the exact same live board!
      const daemon = new SyncSpaceDaemon({ port, dataDir, silent: true });
      try {
        const info = await daemon.start();
        console.error(`[SyncSpace] Live canvas ready at ${info.url}`);
      } catch {
        // Port may have raced with another instance; attach to it
      }
    }
    await runStdioMcpServer({ daemonUrl: `http://127.0.0.1:${port}` });
    return;
  }

  const daemon = new SyncSpaceDaemon({ port, dataDir });
  const info = await daemon.start();
  console.log(`\n  ✦ SyncSpace 本地画板服务已就绪 (${info.url})\n`);

  if (parsed.open) {
    const launchedApp = await launchMacosApp();
    if (!launchedApp) {
      openExternal(info.url);
    }
  }

  const shutdown = async () => {
    await daemon.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main();
