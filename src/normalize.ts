import type { Overrides, SourceEntry } from './types.js';

export function normalizeTitle(title: string): string {
  return title.normalize('NFKC').toLocaleLowerCase('en-US')
    .replace(/[®™©]/g, '').replace(/['’‘]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

export interface GameGroup {
  id: string;
  title: string;
  entries: SourceEntry[];
  ambiguousTitle?: boolean;
}

export function groupEntries(entries: SourceEntry[], overrides: Overrides): GameGroup[] {
  const buckets = new Map<string, SourceEntry[]>();
  for (const entry of entries) {
    const explicit = overrides[entry.key]?.groupId;
    const key = explicit ? `override:${explicit}` : `title:${normalizeTitle(entry.title)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), entry]);
  }
  const groups: GameGroup[] = [];
  for (const [key, bucket] of buckets) {
    const uniqueStores = new Set(bucket.map(entry => entry.store)).size === bucket.length;
    // Identically named editions within one store cannot be merged safely.
    const partitions = key.startsWith('override:') || uniqueStores ? [bucket] : bucket.map(entry => [entry]);
    for (const part of partitions) {
      const sorted = [...part].sort((a, b) => a.key.localeCompare(b.key));
      groups.push({ id: sorted[0].key, title: sorted[0].title, entries: sorted,
        ambiguousTitle: !uniqueStores && !key.startsWith('override:') });
    }
  }
  return groups.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}
