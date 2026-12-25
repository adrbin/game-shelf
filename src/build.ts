import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { CachedHttp } from './http.js';
import { readLibraries, readOverrides } from './importer.js';
import { groupEntries } from './normalize.js';
import { enrichGroup } from './providers.js';
import { inlineScript, scriptJson } from './serialize.js';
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
  const client = await build({ entryPoints: ['src/ui.ts'], bundle: true, write: false,
    format: 'iife', target: ['safari15.4', 'es2022'], minify: true });
  const css = await readFile('src/dashboard.css', 'utf8');
  const shell = await readFile('src/shell.html', 'utf8');
  const data = scriptJson(games);
  const script = inlineScript(client.outputFiles[0].text);
  const html = shell.replace('<!-- STYLES -->', () => `<style>${css}</style>`)
    .replace('<!-- DATA -->', () => `<script id="game-data" type="application/json">${data}</script>`)
    .replace('<!-- SCRIPT -->', () => `<script>${script}</script>`);
  await mkdir('dist', { recursive: true });
  await writeFile('dist/index.html', html);
  console.log(`Generated dist/index.html with ${games.length} games, ${games.filter(g => g.reviews).length} with Steam reviews.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
