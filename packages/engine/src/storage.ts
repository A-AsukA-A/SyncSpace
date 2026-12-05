import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import type {
  BoardOp,
  BoardState,
  BoardSummary,
  HistoryCard,
  ProviderConfig,
} from '@syncspace/protocol';

export interface OpLogEntry {
  ts: number;
  author: 'human' | 'ai';
  batchId?: string;
  ops?: BoardOp[];
  note?: string;
}

export class BoardStore {
  readonly rootDir: string;
  readonly boardsDir: string;

  constructor(customDir?: string) {
    this.rootDir = customDir ?? path.join(os.homedir(), '.syncspace');
    this.boardsDir = path.join(this.rootDir, 'boards');
  }

  async ensureInit(): Promise<void> {
    await fs.mkdir(this.boardsDir, { recursive: true });
  }

  boardDir(boardId: string): string {
    const safeId = boardId.replace(/[^A-Za-z0-9_-]/g, '_');
    return path.join(this.boardsDir, safeId);
  }

  blobsDir(boardId: string): string {
    return path.join(this.boardDir(boardId), 'blobs');
  }

  async saveConfig(config: ProviderConfig): Promise<void> {
    await this.ensureInit();
    await fs.writeFile(
      path.join(this.rootDir, 'config.json'),
      JSON.stringify(config, null, 2),
      'utf8'
    );
  }

  async loadConfig(): Promise<Partial<ProviderConfig>> {
    try {
      const raw = await fs.readFile(path.join(this.rootDir, 'config.json'), 'utf8');
      return JSON.parse(raw) as Partial<ProviderConfig>;
    } catch {
      return {};
    }
  }

  async saveBoardState(state: BoardState): Promise<void> {
    const dir = this.boardDir(state.id);
    await fs.mkdir(path.join(dir, 'blobs'), { recursive: true });

    const manifest = {
      id: state.id,
      title: state.title,
      version: state.version,
      createdAt: state.createdAt,
      updatedAt: state.updatedAt,
      elementCount: state.order.length,
    };

    // Strip ephemeral dataUrl copies if blobHash is already persisted to keep state.json tiny
    const cleanState: BoardState = {
      ...state,
      pointers: [],
      locks: {},
    };

    await Promise.all([
      fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8'),
      fs.writeFile(path.join(dir, 'state.json'), JSON.stringify(cleanState, null, 2), 'utf8'),
    ]);
  }

  async loadBoardState(boardId: string): Promise<BoardState | null> {
    try {
      const raw = await fs.readFile(path.join(this.boardDir(boardId), 'state.json'), 'utf8');
      const parsed = JSON.parse(raw) as BoardState;
      parsed.pointers = [];
      parsed.locks = {};
      return parsed;
    } catch {
      return null;
    }
  }

  async appendOpLog(boardId: string, entry: OpLogEntry): Promise<void> {
    const dir = this.boardDir(boardId);
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(path.join(dir, 'ops.jsonl'), `${JSON.stringify(entry)}\n`, 'utf8');
  }

  async appendHistoryCard(boardId: string, card: HistoryCard): Promise<void> {
    const dir = this.boardDir(boardId);
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(path.join(dir, 'history.jsonl'), `${JSON.stringify(card)}\n`, 'utf8');
  }

  async loadHistory(boardId: string): Promise<HistoryCard[]> {
    try {
      const raw = await fs.readFile(path.join(this.boardDir(boardId), 'history.jsonl'), 'utf8');
      const cards: HistoryCard[] = [];
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue;
        try {
          cards.push(JSON.parse(line) as HistoryCard);
        } catch {
          // ignore corrupted trailing line
        }
      }
      return cards.reverse(); // newest first
    } catch {
      return [];
    }
  }

  /**
   * Content-addressed deduplicated blob storage for raster tiles, pasted screenshots, and thumbnails.
   */
  async putBlob(boardId: string, data: Buffer, ext = 'webp'): Promise<string> {
    const hash = crypto.createHash('sha256').update(data).digest('hex').slice(0, 24);
    const dir = this.blobsDir(boardId);
    await fs.mkdir(dir, { recursive: true });
    const filename = `${hash}.${ext}`;
    const fullPath = path.join(dir, filename);
    try {
      await fs.access(fullPath);
    } catch {
      await fs.writeFile(fullPath, data);
    }
    return filename;
  }

  async putDataUrlBlob(boardId: string, dataUrl: string): Promise<string> {
    const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) {
      return this.putBlob(boardId, Buffer.from(dataUrl, 'utf8'), 'bin');
    }
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1].replace(/[^a-z0-9]/gi, '');
    const buf = Buffer.from(match[2], 'base64');
    return this.putBlob(boardId, buf, ext || 'png');
  }

  async getBlobPath(boardId: string, blobName: string): Promise<string | null> {
    const safeName = path.basename(blobName);
    const fullPath = path.join(this.blobsDir(boardId), safeName);
    try {
      await fs.access(fullPath);
      return fullPath;
    } catch {
      return null;
    }
  }

  async listBoards(): Promise<BoardSummary[]> {
    await this.ensureInit();
    const entries = await fs.readdir(this.boardsDir, { withFileTypes: true });
    const summaries: BoardSummary[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        const raw = await fs.readFile(
          path.join(this.boardsDir, entry.name, 'manifest.json'),
          'utf8'
        );
        const m = JSON.parse(raw) as {
          id: string;
          title: string;
          elementCount?: number;
          updatedAt?: number;
        };
        const history = await this.loadHistory(m.id);
        summaries.push({
          id: m.id,
          title: m.title,
          elementCount: m.elementCount ?? 0,
          historyCount: history.length,
          updatedAt: m.updatedAt ?? 0,
        });
      } catch {
        // skip incomplete folders
      }
    }

    return summaries.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * Renames an existing board by updating both state.json and manifest.json.
   */
  async renameBoard(boardId: string, title: string): Promise<boolean> {
    const cleanTitle = title.trim().slice(0, 80);
    if (!cleanTitle) return false;
    const state = await this.loadBoardState(boardId);
    if (!state) return false;
    state.title = cleanTitle;
    state.updatedAt = Date.now();
    await this.saveBoardState(state);
    return true;
  }

  /**
   * Deletes an existing board directory from disk.
   */
  async deleteBoard(boardId: string): Promise<boolean> {
    const dir = this.boardDir(boardId);
    const resolvedDir = path.resolve(dir);
    const resolvedRoot = path.resolve(this.boardsDir);
    if (!resolvedDir.startsWith(resolvedRoot + path.sep)) {
      return false;
    }
    try {
      await fs.access(dir);
    } catch {
      return false;
    }
    await fs.rm(dir, { recursive: true, force: true });
    return true;
  }
}
