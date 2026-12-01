// HTTP + WebSocket client.

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function api(path, { method = 'GET', body, raw, type } = {}) {
  const headers = {};
  let payload;
  if (raw) { payload = raw; headers['Content-Type'] = type || raw.type || 'application/octet-stream'; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection.");
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status}).`);
  return data;
}

/** Auto-reconnecting socket with a tiny event bus. */
export class Socket {
  constructor() {
    this.handlers = new Map();
    this.queue = [];
    this.retry = 0;
    this.closedByUs = false;
    this.connected = false;
  }

  connect() {
    this.closedByUs = false;
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.connected = true;
      for (const m of this.queue.splice(0)) ws.send(JSON.stringify(m));
      this.emit('open', {});
      this.pingTimer = setInterval(() => this.send({ t: 'ping', ts: Date.now() }), 20_000);
    };
    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      this.emit(msg.t, msg);
      this.emit('*', msg);
    };
    ws.onclose = (e) => {
      clearInterval(this.pingTimer);
      const was = this.connected;
      this.connected = false;
      if (was) this.emit('close', { code: e.code });
      if (this.closedByUs) return;
      if (e.code === 4008) this.emit('error', { message: 'Disconnected for sending too many messages.' });
      const delay = Math.min(10_000, 500 * 2 ** this.retry++) + Math.random() * 300;
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    };
  }

  close() {
    this.closedByUs = true;
    clearTimeout(this.reconnectTimer);
    this.ws?.close();
  }

  send(msg) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
    else this.queue.push(msg);
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return () => this.handlers.get(type)?.delete(fn);
  }

  emit(type, msg) {
    for (const fn of [...(this.handlers.get(type) || [])]) {
      try { fn(msg); } catch (e) { console.error(e); }
    }
  }
}
