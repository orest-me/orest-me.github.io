import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
function option(name, fallback) {
  const inline = args.find(arg => arg.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback;
}
const host = option('host', '127.0.0.1');
const port = Number(option('port', '7100'));
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
const root = fileURLToPath(new URL('./dist/', import.meta.url));
const types = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2', '.xml': 'application/xml; charset=utf-8', '.zip': 'application/zip'
};

createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    let path = resolve(root, '.' + decodeURIComponent(url.pathname));
    if (path !== root.slice(0, -1) && !path.startsWith(root.endsWith(sep) ? root : root + sep)) {
      response.writeHead(403).end('Forbidden');
      return;
    }
    let info = await stat(path);
    if (info.isDirectory()) {
      if (!url.pathname.endsWith('/')) {
        response.writeHead(308, {Location:url.pathname + '/' + url.search}).end();
        return;
      }
      path = resolve(path, 'index.html');
      info = await stat(path);
    }
    if (!info.isFile()) throw Error('Not a file');
    response.writeHead(200, {
      'Content-Type':types[extname(path)] || 'application/octet-stream',
      'Content-Length':info.size,
      'Cache-Control':'no-cache'
    });
    response.end(await readFile(path));
  } catch {
    response.writeHead(404, {'Content-Type':'text/plain; charset=utf-8'}).end('Not found');
  }
}).listen(port, host, () => console.log(`Open Source Life: http://${host}:${port}/`));
