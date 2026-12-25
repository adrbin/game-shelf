import { createServer, type RequestListener } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, resolve } from 'node:path';

const args = process.argv.slice(2);
const argument = (name: string) => {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
  return value;
};
const host = argument('--host') ?? '127.0.0.1';
const port = Number(argument('--port') ?? process.env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
const cert = argument('--https-cert');
const key = argument('--https-key');
if (Boolean(cert) !== Boolean(key)) throw new Error('Provide both --https-cert and --https-key');

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};
const handler: RequestListener = async (request, response) => {
  if (!['GET', 'HEAD'].includes(request.method ?? '')) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const path = new URL(request.url ?? '/', 'http://localhost').pathname;
  const file = path === '/' ? 'index.html' : path.slice(1);
  if (!['index.html', 'manifest.webmanifest', 'sw.js'].includes(file) &&
      !/^assets\/[a-zA-Z0-9_-]+\.(css|js|png)$/.test(file)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(resolve('dist', file));
    response.writeHead(200, {
      'Content-Type': mime[extname(file)],
      'Cache-Control': /^assets\/(?:dashboard-[a-f0-9]{16}\.(?:css|js)|game-data-[a-f0-9]{16}\.js)$/.test(file)
        ? 'public, max-age=31536000, immutable' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(file === 'index.html' ? 503 : 404, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end(request.method === 'HEAD' ? undefined : 'Dashboard file not found. Run pnpm build first.');
  }
};

const server = cert && key
  ? createHttpsServer({ cert: await readFile(cert), key: await readFile(key) }, handler)
  : createServer(handler);
const protocol = cert ? 'https' : 'http';
server.listen(port, host, () => {
  console.log(`Game Shelf listening at ${protocol}://${host}:${port}`);
  if (host === '0.0.0.0') {
    for (const list of Object.values(networkInterfaces())) {
      for (const address of list ?? []) if (address.family === 'IPv4' && !address.internal)
        console.log(`  Network access ${protocol}://${address.address}:${port}`);
    }
  }
});
