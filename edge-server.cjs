const http = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { handlePlan } = require('./ai-service.cjs');

const host = '127.0.0.1';
const port = Number(process.env.JIEPAI_PORT || 17641);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('JIEPAI_PORT 端口无效');
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ...['style', 'tree', 'roles', 'planner'].map(name => ['/' + name + '.css', [name + '.css', 'text/css']]),
  ...['data', 'tree', 'roles', 'dates', 'app', 'planner'].map(name => ['/' + name + '.js', [name + '.js', 'text/javascript']])
]);

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");

  const authority = host + ':' + req.socket.localPort;
  if (req.headers.host !== authority) {
    res.writeHead(400).end();
    return;
  }

  if (req.url === '/api/plan') return handlePlan(req, res, 'http://' + authority);

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  const path = req.url.split('?')[0];
  if (path === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end(req.method === 'HEAD' ? undefined : 'jiepai-edge-workspace');
    return;
  }

  const asset = assets.get(path);
  if (!asset) {
    res.writeHead(404).end();
    return;
  }

  const [filename, mime] = asset;
  try {
    const body = await readFile(join(__dirname, 'dist', filename));
    res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8', 'Content-Length': body.length })
      .end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end('无法读取节拍工作台文件。请检查 dist 文件夹。');
  }
});

if (require.main === module) server.listen(port, host);
module.exports = server;
