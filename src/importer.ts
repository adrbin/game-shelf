import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { GameMetadata, Overrides, SourceEntry, Store } from './types.js';
import { plainText } from './text.js';

const formats: Record<string, { store: Store; list: string }> = {
  'legendary_library.json': { store: 'epic', list: 'library' },
  'gog_library.json': { store: 'gog', list: 'games' },
  'nile_library.json': { store: 'nile', list: 'library' },
};

// Parse CSV records, including quoted commas, newlines and doubled quotes.
function csvRecords(content: string, filename: string): string[][] {
  const input = content.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let record: string[] = [], field = '', quoted = false, closedQuote = false;
  const finishField = () => { record.push(field); field = ''; closedQuote = false; };
  const finishRecord = () => { finishField(); records.push(record); record = []; };
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; closedQuote = true; }
      } else field += char;
    } else if (char === ',') finishField();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i++;
      finishRecord();
    } else if (char === '"' && !field && !closedQuote) quoted = true;
    else if (closedQuote && (char === ' ' || char === '\t')) continue;
    else if (closedQuote || char === '"') throw new Error(`${filename}: invalid CSV quoting in record ${records.length + 1}`);
    else field += char;
  }
  if (quoted) throw new Error(`${filename}: unterminated quoted field in record ${records.length + 1}`);
  if (field || closedQuote || record.length) finishRecord();
  return records;
}

export function parseSteamLibrary(content: string, filename = 'steam-library.csv'): SourceEntry[] {
  const [header, ...records] = csvRecords(content, filename);
  const columns = header?.map(value => value.trim()) ?? [];
  for (const required of ['Game', 'App ID']) {
    if (columns.filter(column => column === required).length !== 1) {
      throw new Error(`${filename} must contain exactly one "${required}" column`);
    }
  }
  const titleIndex = columns.indexOf('Game'), idIndex = columns.indexOf('App ID');
  const seen = new Set<string>();
  const entries: SourceEntry[] = [];
  for (const [index, row] of records.entries()) {
    if (row.length === 1 && !row[0].trim()) continue;
    const title = row[titleIndex]?.trim();
    const rawId = row[idIndex]?.trim() ?? '';
    const idNumber = Number(rawId);
    if (!title) throw new Error(`${filename} record ${index + 2} needs a Game`);
    if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(idNumber) || idNumber <= 0) {
      throw new Error(`${filename} record ${index + 2} needs a positive integer App ID`);
    }
    const id = String(idNumber), key = `steam:${id}`;
    if (seen.has(key)) throw new Error(`${filename}: duplicate store identifier ${key}`);
    seen.add(key);
    entries.push({ key, store: 'steam', id, title, url: `https://store.steampowered.com/app/${id}/` });
  }
  return entries;
}

export function safeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch { return undefined; }
}

// Keep only public-facing fields from launcher exports.
function exportMetadata(row: Record<string, unknown>, store: Store): GameMetadata | undefined {
  const extra = row.extra && typeof row.extra === 'object' ? row.extra as Record<string, unknown> : {};
  const about = extra.about && typeof extra.about === 'object' ? extra.about as Record<string, unknown> : {};
  const longDescription = plainText(about.description);
  const description = plainText(row.description) ?? plainText(about.shortDescription) ?? longDescription;
  const artwork = safeUrl(row.art_background) ?? safeUrl(row.art_cover) ?? safeUrl(row.art_square);
  const developer = plainText(row.developer);
  const publisher = plainText(row.publisher);
  const genres = Array.isArray(extra.genres) ? extra.genres.map(plainText).filter((v): v is string => !!v) : undefined;
  const date = typeof extra.releaseDate === 'string' ? /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(extra.releaseDate)?.[1] : undefined;
  const releaseDate = date && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date ? date : undefined;
  if (!description && !artwork && !developer && !publisher && !genres?.length && !releaseDate) return undefined;
  return { description, longDescription, artwork, developer, publisher, genres, releaseDate,
    releaseSource: releaseDate ? 'Library export' : undefined,
    metadataSource: store === 'epic' ? 'Epic Games library' : store === 'gog' ? 'GOG library' : 'Amazon Games library' };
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
    const metadata = exportMetadata(row, format.store);
    return { key, store: format.store, id, title: row.title.trim(),
      url: safeUrl(row.store_url) ?? safeUrl(extra?.storeUrl), ...(metadata ? { metadata } : {}) };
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
  const steamFile = files.has('steam-library.csv') ? 'steam-library.csv'
    : files.has('steam-library.example.csv') ? 'steam-library.example.csv' : undefined;
  if (!names.length && !steamFile) throw new Error(`No supported library exports in ${directory}`);
  const lists = await Promise.all(names.map(async ({ name, file }) => {
    const content = await readFile(join(directory, file), 'utf8');
    let data: unknown;
    try { data = JSON.parse(content); }
    catch { throw new Error(`Invalid JSON in ${file}`); }
    return parseLibrary(name, data);
  }));
  if (steamFile) lists.push(parseSteamLibrary(await readFile(join(directory, steamFile), 'utf8'), steamFile));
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
    if (!/^(epic|gog|nile|steam):.+/.test(key) || !value || typeof value !== 'object' ||
      (value.steamAppId !== undefined && (!Number.isSafeInteger(value.steamAppId) || value.steamAppId <= 0)) ||
      (value.groupId !== undefined && (typeof value.groupId !== 'string' || !value.groupId.trim())) ||
      (value.metadata !== undefined && (!value.metadata || typeof value.metadata !== 'object' || Array.isArray(value.metadata)))) {
      throw new Error(`Invalid override for ${key}`);
    }
  }
  return data as Overrides;
}
