import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

type CacheEntry = { savedAt: number; value: unknown };
export interface HttpOptions {
  directory: string;
  offline?: boolean;
  refresh?: boolean;
  fetcher?: typeof fetch;
  spacingMs?: number;
  detailsSpacingMs?: number;
  warn?: (message: string) => void;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export class CachedHttp {
  private queues = new Map<string, Promise<void>>();
  private next = new Map<string, number>();
  private pending = new Map<string, Promise<unknown>>();
  private options: HttpOptions;
  constructor(options: HttpOptions) { this.options = options; }

  private async schedule(url: string): Promise<void> {
    const parsed = new URL(url);
    const host = parsed.hostname;
    const previous = this.queues.get(host) ?? Promise.resolve();
    const turn = previous.then(async () => {
      await sleep(Math.max(0, (this.next.get(host) ?? 0) - Date.now()));
      const spacing = parsed.pathname.includes('/api/appdetails')
        ? (this.options.detailsSpacingMs ?? 2100) : (this.options.spacingMs ?? 1100);
      this.next.set(host, Date.now() + spacing);
    });
    this.queues.set(host, turn.catch(() => {}));
    await turn;
  }

  get<T>(url: string, ttl: number, transform: (raw: unknown) => T = raw => raw as T): Promise<T | undefined> {
    const existing = this.pending.get(url);
    if (existing) return existing as Promise<T | undefined>;
    const task = this.load(url, ttl, transform).finally(() => this.pending.delete(url));
    this.pending.set(url, task);
    return task;
  }

  private async load<T>(url: string, ttl: number, transform: (raw: unknown) => T): Promise<T | undefined> {
    const hash = createHash('sha256').update(url).digest('hex');
    const path = join(this.options.directory, hash + '.json');
    let cached: CacheEntry | undefined;
    try { cached = JSON.parse(await readFile(path, 'utf8')) as CacheEntry; } catch { /* cache miss */ }
    if (this.options.offline || (!this.options.refresh && cached && Date.now() - cached.savedAt < ttl)) {
      return cached?.value as T | undefined;
    }
    const fetcher = this.options.fetcher ?? fetch;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.schedule(url);
        const response = await fetcher(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
        if (response.status === 404) {
          await mkdir(this.options.directory, { recursive: true });
          const temporary = path + '.tmp';
          await writeFile(temporary, JSON.stringify({ savedAt: Date.now(), value: null }));
          await rename(temporary, path);
          return undefined;
        }
        if (response.status === 429 || response.status >= 500) {
          if (attempt < 2) {
            const retry = Number(response.headers.get('retry-after'));
            await sleep(Math.min(60000, retry > 0 ? retry * 1000 : 1500 * 2 ** attempt));
            continue;
          }
        }
        if (!response.ok && response.status < 500 && response.status !== 429) {
          this.options.warn?.(`${new URL(url).hostname}: HTTP ${response.status}`);
          return cached?.value as T | undefined;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const value = transform(await response.json());
        await mkdir(this.options.directory, { recursive: true });
        const temporary = path + '.tmp';
        await writeFile(temporary, JSON.stringify({ savedAt: Date.now(), value }));
        await rename(temporary, path);
        return value;
      } catch (error) {
        if (attempt < 2) { await sleep(500 * 2 ** attempt); continue; }
        this.options.warn?.(`${new URL(url).hostname}: ${String(error)}`);
      }
    }
    return cached?.value as T | undefined;
  }
}
