// Шишка v2: объединённый локальный сервер (только для разработки).
// Запуск: node server.cjs
//
//   /v2/  → shishka-v2 (эта версия)
//   /     → shishka-web (v1), если соседняя папка существует
// Автономно (ZIP без соседа shishka-web): v2 доступна и на /, и на /v2/.
// Оба адреса имеют ОДИН origin → localStorage и IndexedDB общие с v1.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const V2_ROOT = __dirname;
const V1_ROOT = path.join(__dirname, '..', 'shishka-web');
const HAS_V1 = fs.existsSync(path.join(V1_ROOT, 'index.html'));
const PORT = process.env.PORT ? Number(process.env.PORT) : 8137;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

function sendFile(res, root, urlPath) {
  const filePath = path.normalize(path.join(root, urlPath));
  if (!filePath.startsWith(root + path.sep)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Не найдено: ' + urlPath);
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath.startsWith('/v2/')) {
    let rel = urlPath.slice(4);
    if (rel === '') rel = 'index.html';
    sendFile(res, V2_ROOT, rel);
    return;
  }
  if (urlPath === '/') urlPath = '/index.html';
  sendFile(res, HAS_V1 ? V1_ROOT : V2_ROOT, urlPath);
});

server.listen(PORT, () => {
  console.log('Шишка v2:  http://localhost:' + PORT + '/v2/');
  if (HAS_V1) console.log('Шишка v1:  http://localhost:' + PORT + '/');
  else console.log('Шишка v2 (автономно): http://localhost:' + PORT + '/');
});
