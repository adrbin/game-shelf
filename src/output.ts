import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { gameDataScript } from './serialize.js';
import type { Game } from './types.js';

const hash = (content: string | Buffer) => createHash('sha256').update(content).digest('hex').slice(0, 16);

async function writeChanged(path: string, content: string | Buffer) {
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
  const existing = await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (existing?.equals(bytes)) return;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
}

export async function writeDashboard(games: Game[], output = 'dist') {
  const client = await build({ entryPoints: ['src/ui.ts'], bundle: true, write: false,
    format: 'iife', target: ['safari15.4', 'es2022'], minify: true });
  const css = await readFile('src/dashboard.css');
  const js = client.outputFiles[0].contents;
  const cssName = `assets/dashboard-${hash(css)}.css`;
  const jsName = `assets/dashboard-${hash(Buffer.from(js))}.js`;
  const gameData = gameDataScript(games);
  const dataName = `assets/game-data-${hash(gameData)}.js`;
  let shell = (await readFile('src/shell.html', 'utf8'))
    .replace('<!-- STYLES -->', `<link rel="stylesheet" href="./${cssName}">`)
    .replace('<!-- GAME DATA -->', `<script defer src="./${dataName}"></script>`)
    .replace('<!-- SCRIPT -->', `<script defer src="./${jsName}"></script>`);
  const manifest = JSON.stringify({
    id: './', name: 'Game Shelf', short_name: 'Game Shelf', start_url: './', scope: './',
    display: 'standalone', background_color: '#10141e', theme_color: '#10141e',
    icons: [192, 512].map(size => ({ src: `./assets/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
  }, null, 2) + '\n';
  const icons = ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png'];
  const files = new Map<string, string | Buffer>([
    ['index.html', shell], [cssName, css], [jsName, Buffer.from(js)], [dataName, gameData], ['manifest.webmanifest', manifest],
  ]);
  for (const icon of icons) files.set(`assets/${icon}`, await readFile(`src/pwa/${icon}`));
  const template = await readFile('src/sw.template.js', 'utf8');
  const version = hash(Buffer.concat([Buffer.from(template), ...[...files].flatMap(([name, value]) =>
    [Buffer.from(name + '\\0'), Buffer.from(value)])]));
  shell = shell.replace('<!-- WORKER VERSION -->', `<meta name="game-shelf-worker" content="${version}">`);
  files.set('index.html', shell);
  const worker = template.replace('__SHELL_VERSION__', JSON.stringify(version))
    .replace('__SHELL_FILES__', JSON.stringify([...files.keys()]));
  // Publish dependencies before the entry page and worker.
  await writeChanged(join(output, cssName), css);
  await writeChanged(join(output, jsName), Buffer.from(js));
  for (const icon of icons) await writeChanged(join(output, 'assets', icon), files.get(`assets/${icon}`)!);
  await writeChanged(join(output, dataName), gameData);
  await writeChanged(join(output, 'manifest.webmanifest'), manifest);
  await writeChanged(join(output, 'index.html'), shell);
  await writeChanged(join(output, 'sw.js'), worker);
  for (const name of await readdir(join(output, 'assets'))) {
    if (/^dashboard-[a-f0-9]{16}\.(css|js)$/.test(name) && `assets/${name}` !== cssName && `assets/${name}` !== jsName)
      await unlink(join(output, 'assets', name));
    if ((name === 'game-data.js' || /^game-data-[a-f0-9]{16}\.js$/.test(name)) && `assets/${name}` !== dataName)
      await unlink(join(output, 'assets', name));
  }
}
