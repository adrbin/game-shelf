import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { writeDashboard } from '../src/output.js';
import { gameDataScript } from '../src/serialize.js';

test('build hashes game data independently and updates its references', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shelf-output-'));
  async function snapshot() {
    const names = ['index.html', 'manifest.webmanifest', 'sw.js',
      ...(await readdir(join(directory, 'assets'))).map(name => 'assets/' + name)];
    return new Map(await Promise.all(names.map(async name => [name, {
      bytes: await readFile(join(directory, name)), time: (await stat(join(directory, name))).mtimeMs,
    }] as const)));
  }
  try {
    await writeDashboard([{ id: '1', title: 'First', stores: [] }], directory);
    const first = await snapshot();
    const html = first.get('index.html')!.bytes.toString();
    for (const [name, file] of first) {
      const match = name.match(/^assets\/dashboard-([a-f0-9]{16})\.(css|js)$/);
      if (!match) continue;
      assert.equal(createHash('sha256').update(file.bytes).digest('hex').slice(0, 16), match[1]);
      assert.ok(html.includes(name));
    }
    const dataName = [...first.keys()].find(name => /^assets\/game-data-[a-f0-9]{16}\.js$/.test(name))!;
    assert.ok(dataName);
    assert.equal(createHash('sha256').update(first.get(dataName)!.bytes).digest('hex').slice(0, 16), dataName.match(/[a-f0-9]{16}/)![0]);
    assert.ok(html.indexOf(dataName) < html.lastIndexOf('dashboard-'));
    assert.ok(first.get('sw.js')!.bytes.toString().includes(dataName));
    const workerVersion = /name="game-shelf-worker" content="([a-f0-9]{16})"/.exec(html)?.[1];
    assert.ok(workerVersion);
    assert.ok(first.get('sw.js')!.bytes.toString().includes(workerVersion));
    const manifest = JSON.parse(first.get('manifest.webmanifest')!.bytes.toString());
    assert.equal(manifest.display, 'standalone');
    for (const icon of manifest.icons) assert.ok(first.has(icon.src.replace('./', '')));
    await writeDashboard([{ id: '1', title: 'Second </script> 🎮', stores: [] }], directory);
    const second = await snapshot();
    const nextData = [...second.keys()].find(name => /^assets\/game-data-[a-f0-9]{16}\.js$/.test(name))!;
    assert.notEqual(nextData, dataName);
    assert.equal(second.has(dataName), false);
    assert.ok(second.get('index.html')!.bytes.toString().includes(nextData));
    assert.ok(second.get('sw.js')!.bytes.toString().includes(nextData));
    assert.ok(!second.get('index.html')!.bytes.toString().includes(`content="${workerVersion}"`));
    assert.ok(!second.get(nextData)!.bytes.toString().includes('</script>'));
    for (const [name, file] of first) {
      if (![dataName, 'index.html', 'sw.js'].includes(name)) {
        assert.deepEqual(second.get(name)!, file);
      }
    }
    assert.ok(gameDataScript({ title: '\u2028' }).includes('\\u2028'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('worker serves cached assets and checks the network for navigation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shelf-worker-'));
  try {
    await writeDashboard([], directory);
    const worker = await readFile(join(directory, 'sw.js'), 'utf8');
    const dataName = (await readdir(join(directory, 'assets'))).find(name => /^game-data-[a-f0-9]{16}\.js$/.test(name))!;
    const dataUrl = 'https://shelf.example/assets/' + dataName;
    const handlers: Record<string, (event: any) => void> = {};
    const stored = new Map<string, Response>();
    let online = false;
    const cache = {
      async addAll(requests: Request[]) {
        for (const request of requests) stored.set(request.url, new Response('cached ' + request.url));
      },
      async match(url: string) { return stored.get(url)?.clone(); },
    };
    runInNewContext(worker, {
      URL, Request, Response,
      self: {
        registration: { scope: 'https://shelf.example/' },
        addEventListener(name: string, handler: (event: any) => void) { handlers[name] = handler; },
        async skipWaiting() {},
      },
      caches: { async open() { return cache; } },
      async fetch() {
        if (!online) throw new Error('Offline');
        return new Response('fresh page');
      },
    });
    let installed: Promise<void> | undefined;
    handlers.install({ waitUntil(value: Promise<void>) { installed = value; } });
    await installed;
    async function readData() {
      let response: Promise<Response> | undefined;
      handlers.fetch({
        request: new Request(dataUrl),
        respondWith(value: Promise<Response>) { response = value; },
      });
      assert.ok(response);
      return (await response).text();
    }
    assert.equal(await readData(), 'cached ' + dataUrl);
    async function navigate() {
      let response: Promise<Response> | undefined;
      handlers.fetch({
        request: { method: 'GET', mode: 'navigate', url: 'https://shelf.example/' },
        respondWith(value: Promise<Response>) { response = value; },
      });
      assert.ok(response);
      return (await response).text();
    }
    assert.equal(await navigate(), 'cached https://shelf.example/index.html');
    online = true;
    assert.equal(await navigate(), 'fresh page');
    online = false;
    assert.equal(await navigate(), 'cached https://shelf.example/index.html');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
