import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { sessionFromHeaders } from './auth/index.js';

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (origin === config.origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

export function attachWebSocket(server, hub) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const reject = (code, text) => { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    if (new URL(req.url, 'http://x').pathname !== '/ws') return reject(404, 'Not Found');
    if (!originAllowed(req)) return reject(403, 'Forbidden'); // blocks cross-site WebSocket hijacking
    const a = sessionFromHeaders(req.headers);
    if (!a || !a.session.mfa_ok) return reject(401, 'Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, a.user.id));
  });

  function onConnection(ws, userId) {
    const conn = {
      userId,
      games: new Set(),
      bucket: { n: 0, reset: Date.now() + 10_000 },
      send(msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); },
      close(code, reason) { ws.close(code, reason); },
    };
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const now = Date.now();
      if (now > conn.bucket.reset) conn.bucket = { n: 0, reset: now + 10_000 };
      if (++conn.bucket.n > 80) return ws.close(4008, 'Too many messages');
      let msg;
      try { msg = JSON.parse(data.toString('utf8')); } catch { return; }
      if (msg && typeof msg === 'object' && typeof msg.t === 'string') hub.handle(conn, msg);
    });
    ws.on('close', () => hub.disconnect(conn));
    ws.on('error', () => {});
    hub.connect(conn);
  }

  // Heartbeat: drop dead sockets and keep proxies from idling us out.
  const hb = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 25_000);
  hb.unref();
  return wss;
}
