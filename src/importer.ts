import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Overrides, SourceEntry, Store } from './types.js';

const formats: Record<string, { store: Store; list: string }> = {
  'legendary_library.json': { store: 'epic', list: 'library' },
  'gog_library.json': { store: 'gog', list: 'games' },
  'nile_library.json': { store: 'nile', list: 'library' },
};

export function safeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch { return undefined; }
}

export function parseLibrary(filename: string, data: unknown): SourceEntry[] {
  const format = formats[filename];
  if (!format) throw new Error(`Unsupported library file ${filename}`);
  const list = (data as Record<string, unknown> | null)?.[format.list];
  if (!Array.isArray(list)) throw new Error(`${filename} must contain a ${format.list} array`);
  const seen = new Set<string>();
  return list.map((item: unknown, index) => {
    const row = item as Record<string, unknown> | null;
    if (!row || typeof row.title !== 'string' || !row.title.trim() ||
      typeof row.app_name !== 'string' || !row.app_name.trim()) {
      throw new Error(`${filename} entry ${index + 1} needs title and app_name`);
    }
    const id = row.app_name.trim();
    const key = `${format.store}:${id}`;
    if (seen.has(key)) throw new Error(`Duplicate store identifier ${key}`);
    seen.add(key);
    const extra = row.extra as Record<string, unknown> | undefined;
    return { key, store: format.store, id, title: row.title.trim(),
      url: safeUrl(row.store_url) ?? safeUrl(extra?.storeUrl) };
  });
}

export async function readLibraries(directory: string): Promise<SourceEntry[]> {
  const files = new Set(await readdir(directory));
  const names = Object.keys(formats).sort().flatMap(name => {
    const example = name.replace(/\.json$/, '.example.json');
    if (files.has(name)) return [{ name, file: name }];
    if (files.has(example)) return [{ name, file: example }];
    return [];
  });
  if (!names.length) throw new Error(`No supported library exports in ${directory}`);
  const lists = await Promise.all(names.map(async ({ name, file }) => {
    const content = await readFile(join(directory, file), 'utf8');
    let data: unknown;
    try { data = JSON.parse(content); }
    catch { throw new Error(`Invalid JSON in ${file}`); }
    return parseLibrary(name, data);
  }));
  return lists.flat();
}

export async function readOverrides(path: string): Promise<Overrides> {
  let content: string;
  try { content = await readFile(path, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const data: unknown = JSON.parse(content);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid overrides object');
  for (const [key, value] of Object.entries(data)) {
    if (!/^(epic|gog|nile):.+/.test(key) || !value || typeof value !== 'object' ||
      (value.steamAppId !== undefined && (!Number.isSafeInteger(value.steamAppId) || value.steamAppId <= 0)) ||
      (value.groupId !== undefined && (typeof value.groupId !== 'string' || !value.groupId.trim())) ||
      (value.metadata !== undefined && (!value.metadata || typeof value.metadata !== 'object' || Array.isArray(value.metadata)))) {
      throw new Error(`Invalid override for ${key}`);
    }
  }
  return data as Overrides;
}
