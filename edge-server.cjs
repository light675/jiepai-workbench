const http = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { handlePlan } = require('./ai-service.cjs');
const { createRuntime } = require('./agent/runtime.cjs');

const host = '127.0.0.1';
const port = Number(process.env.JIEPAI_PORT || 17641);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('JIEPAI_PORT 端口无效');
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/xterm.js',['xterm.js','text/javascript']],['/xterm.css',['xterm.css','text/css']],
  ['/role-terminal.js',['role-terminal.js','text/javascript']],['/role-terminal.css',['role-terminal.css','text/css']],
  ...['style', 'tree', 'roles', 'planner','collaboration','knowledge','engineering','hosting','nodes','automation','agent','global-team','studio-ui','project-studio'].map(name => ['/' + name + '.css', [name + '.css', 'text/css']]),
  ...['data','project-access','agent-client','agent-workflow','agent-demo','agent-roster','agent-team','agent-view','agent-local','agent-stream','agent-queue','agent-discussion','agent-meet','agent-collab','agent-knowledge','agent-handover','agent-engineering','agent-approval','agent-hosting','agent-capacity','agent-supervision','agent-cycles','agent-api-shapes','agent-nodes','agent-remote-tasks','agent-terminals','agent-planner','agent-rules','agent-notifications','agent-breakdown','agent-receipt','agent-space','project-studio','global-team','crew','studio-ui',
    'tree','roles','dates','app','planner'].map(name => ['/' + name + '.js', [name + '.js', 'text/javascript']])
]);

function createServer(options) {
const runtime = createRuntime(options);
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
  if (req.url.startsWith('/api/agent/')) return runtime.handle(req,res,'http://'+authority);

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
    const raw = await readFile(filename==='xterm.js'||filename==='xterm.css'?
      join(__dirname,'node_modules/@xterm/xterm',filename==='xterm.js'?'lib':'css',filename):join(__dirname,'dist',filename));
    const body = path==='/' ? runtime.html(raw) : raw;
    res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8', 'Content-Length': body.length })
      .end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end('无法读取节拍工作台文件。请检查 dist 文件夹。');
  }
});
server.on('listening',runtime.start);
server.on('upgrade',runtime.upgrade);
const close=server.close.bind(server);
server.close=function(callback){runtime.disconnect();return close(callback);};
server.on('close',runtime.close);
server.runtime=runtime;
return server;
}
const server=createServer();
server.createServer=createServer;
if (require.main === module) {
  server.listen(port, host,()=>{
    console.log('节拍已启动 http://'+host+':'+server.address().port+'/');
    const status=server.runtime.health();
    if(status.configured.enabled && !status.ready) console.error(status.code,status.reason);
  });
  const stop=()=>{server.close();server.closeIdleConnections();};
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
}
module.exports = server;
// Shared static whitelist only. The HTTPS hub owns its own listener and authorization.
module.exports.webAssets = new Map(assets);
