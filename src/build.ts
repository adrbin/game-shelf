import { resolve } from 'node:path';
import { CachedHttp } from './http.js';
import { readLibraries, readOverrides } from './importer.js';
import { groupEntries } from './normalize.js';
import { enrichGroup } from './providers.js';
import { writeDashboard } from './output.js';
import type { Game } from './types.js';

async function main() {
  const offline = process.argv.includes('--offline');
  const refresh = process.argv.includes('--refresh');
  const entries = await readLibraries(resolve('libraries'));
  const overrides = await readOverrides(resolve('overrides.json'));
  const groups = groupEntries(entries, overrides);
  const http = new CachedHttp({ directory: resolve('.cache/metadata'), offline, refresh,
    warn: message => console.warn('Metadata warning:', message) });
  const games: Game[] = new Array(groups.length);
  let cursor = 0;
  let completed = 0;
  console.log(`Processing ${entries.length} source entries as ${groups.length} games${offline ? ' (offline)' : ''}.`);
  async function worker() {
    while (cursor < groups.length) {
      const index = cursor++;
      games[index] = await enrichGroup(groups[index], http, overrides);
      completed++;
      if (completed % 25 === 0 || completed === groups.length) console.log(`Processed ${completed}/${groups.length}`);
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  if (process.argv.includes('--cache-only')) return;
  await writeDashboard(games);
  console.log(`Generated dist/index.html with ${games.length} games, ${games.filter(g => g.reviews).length} with Steam reviews.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
