// Infrastructure demonstration only: no queue and no file processing.
import http from 'node:http';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const version = process.env.APP_VERSION || 'infrastructure-demo';

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(body);
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (req.method === 'GET' && pathname === '/api/health') {
    json(res, 200, {status: 'ok', version, topic: 'demo', pid: process.pid});
  } else if (pathname.startsWith('/api/jobs')) {
    // Do not buffer an uploaded body in the demonstration.
    req.resume();
    json(res, 501, {error: 'not_implemented', message: 'Это пример инфраструктуры. Очередь реализуется в курсовой.'});
  } else {
    json(res, 404, {error: 'not_found'});
  }
});
server.requestTimeout = 30_000;
server.headersTimeout = 10_000;
server.listen(port, host, () => console.log(JSON.stringify({time: new Date().toISOString(), event: 'api_started', host, port, pid: process.pid})));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    console.log(JSON.stringify({time: new Date().toISOString(), event: 'api_stopping', signal}));
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  });
}
