import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { writeDashboard } from '../src/output.js';
import { gameDataScript } from '../src/serialize.js';

test('build separates stable shell assets from changing game data', async () => {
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
    assert.ok(html.indexOf('assets/game-data.js') < html.lastIndexOf('dashboard-'));
    const manifest = JSON.parse(first.get('manifest.webmanifest')!.bytes.toString());
    assert.equal(manifest.display, 'standalone');
    for (const icon of manifest.icons) assert.ok(first.has(icon.src.replace('./', '')));
    await writeDashboard([{ id: '1', title: 'Second </script> 🎮', stores: [] }], directory);
    const second = await snapshot();
    assert.deepEqual([...second.keys()], [...first.keys()]);
    for (const [name, file] of first) {
      if (name === 'assets/game-data.js') {
        assert.notDeepEqual(second.get(name)!.bytes, file.bytes);
        assert.ok(!second.get(name)!.bytes.toString().includes('</script>'));
      } else {
        assert.deepEqual(second.get(name)!, file);
      }
    }
    assert.ok(gameDataScript({ title: '\u2028' }).includes('\\u2028'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('worker refreshes game data online and keeps the last copy offline', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shelf-worker-'));
  try {
    await writeDashboard([], directory);
    const worker = await readFile(join(directory, 'sw.js'), 'utf8');
    const handlers: Record<string, (event: any) => void> = {};
    const stored = new Map<string, Response>();
    let online = true;
    let data = 'first';
    const cache = {
      async put(url: string, response: Response) { stored.set(url, response); },
      async match(url: string) { return stored.get(url)?.clone(); },
    };
    runInNewContext(worker, {
      URL, Request, Response,
      self: {
        registration: { scope: 'https://shelf.example/' },
        addEventListener(name: string, handler: (event: any) => void) { handlers[name] = handler; },
      },
      caches: { async open() { return cache; } },
      async fetch() {
        if (!online) throw new Error('Offline');
        return new Response(data);
      },
    });
    async function readData() {
      let response: Promise<Response> | undefined;
      handlers.fetch({
        request: new Request('https://shelf.example/assets/game-data.js'),
        respondWith(value: Promise<Response>) { response = value; },
      });
      assert.ok(response);
      return (await response).text();
    }
    assert.equal(await readData(), 'first');
    online = false;
    assert.equal(await readData(), 'first');
    online = true;
    data = 'updated';
    assert.equal(await readData(), 'updated');
    online = false;
    assert.equal(await readData(), 'updated');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
