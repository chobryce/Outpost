// Offline practice games: speaks the same message protocol as the server, using the shared GameCore.
// Used for "Practice board" (pass-and-play) and for the serverless preview build.
import { GameCore, describeResult, buildPgn, other } from '../shared/game-core.js';
import { parseTc, tcId, speedOf } from '../shared/constants.js';

export class LocalHub {
  constructor(getMe) {
    this.getMe = getMe;
    this.handlers = new Map();
    this.games = new Map();
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return () => this.handlers.get(type)?.delete(fn);
  }

  emit(msg) {
    queueMicrotask(() => { for (const fn of [...(this.handlers.get(msg.t) || [])]) fn(msg); });
  }

  isLocal(id) { return this.games.has(id); }

  create(tcStr = '10+0') {
    const id = `local-${Math.random().toString(36).slice(2, 8)}`;
    const tc = parseTc(tcStr) || parseTc('10+0');
    const g = { id, core: new GameCore(tc), chat: [], createdAt: Date.now(), timer: null };
    this.games.set(id, g);
    this.schedule(g);
    return id;
  }

  schedule(g) {
    clearTimeout(g.timer);
    if (g.core.over) return;
    const dl = g.core.flagAt();
    if (dl == null) return;
    g.timer = setTimeout(() => { if (g.core.checkTime(Date.now())) this.end(g); else this.schedule(g); }, Math.max(0, dl - Date.now()) + 5);
  }

  names() { const n = this.getMe()?.username || 'You'; return { w: `${n} (White)`, b: `${n} (Black)` }; }

  card(color) {
    const me = this.getMe() || { username: 'You' };
    return { username: me.username, displayName: color === 'w' ? 'White' : 'Black', avatar: me.avatar || '', country: me.country || '', rating: null, ratings: {} };
  }

  state(g) {
    const core = g.core;
    const now = Date.now();
    return {
      t: 'game', id: g.id, live: true, local: true,
      white: this.card('w'), black: this.card('b'),
      tc: core.tc, tcId: core.tcId, speed: speedOf(core.tc), rated: false,
      status: core.status, result: core.result, winner: core.winner, termination: core.termination,
      text: describeResult(core.termination, core.winner, { w: 'White', b: 'Black' }),
      moves: core.moves, sans: core.sans, clockLog: core.clockLog,
      clocks: core.clocksSnapshot(now), clockRunning: core.clockRunning(), firstMoveIn: null,
      drawOffer: null, rematch: null, chat: g.chat, you: 'both', absent: {}, diffs: null, createdAt: g.createdAt,
      pgn: core.over ? this.pgn(g) : null,
    };
  }

  pgn(g) {
    const n = this.names();
    return buildPgn({
      site: 'Outpost practice board', date: g.createdAt, white: n.w, black: n.b, tc: g.core.tc, rated: false,
      result: g.core.result, sans: g.core.sans, clockLog: g.core.clockLog, termination: g.core.termination,
      terminationText: describeResult(g.core.termination, g.core.winner, { w: 'White', b: 'Black' }),
    });
  }

  end(g) {
    clearTimeout(g.timer);
    const c = g.core;
    this.emit({ t: 'end', gameId: g.id, status: c.status, result: c.result, winner: c.winner, termination: c.termination, text: describeResult(c.termination, c.winner, { w: 'White', b: 'Black' }), diffs: null, clocks: c.clocksSnapshot(), pgn: this.pgn(g) });
  }

  send(msg) {
    const g = this.games.get(msg.gameId);
    if (!g) return;
    const core = g.core;
    switch (msg.t) {
      case 'join': this.emit(this.state(g)); break;
      case 'move': {
        if (msg.ply !== core.ply) { this.emit({ t: 'error', code: 'stale', gameId: g.id, message: 'Out of sync.' }); break; }
        const color = core.turn;
        const r = core.tryMove(msg.uci, Date.now());
        if (!r.ok) { if (core.over) this.end(g); else this.emit({ t: 'error', code: 'illegal', gameId: g.id, message: r.error }); break; }
        this.emit({ t: 'move', gameId: g.id, uci: core.moves[core.ply - 1], san: r.move.san, ply: core.ply, by: color, clocks: core.clocksSnapshot(), clockRunning: core.clockRunning() });
        if (core.over) this.end(g); else this.schedule(g);
        break;
      }
      case 'resign': if (!core.over) { if (core.canAbort()) core.abort(); else core.resign(core.turn, Date.now()); this.end(g); } break;
      case 'abort': if (core.canAbort()) { core.abort(); this.end(g); } break;
      case 'draw': if (!core.over && core.ply >= 2 && msg.action === 'offer') { core.drawByAgreement(Date.now()); this.end(g); } break;
      case 'rematch': {
        const id = this.create(core.tcId);
        this.emit({ t: 'rematch', gameId: g.id, offer: null, newGameId: id });
        this.emit({ t: 'gameStart', gameId: id });
        break;
      }
      case 'chat': {
        const line = { c: core.turn, u: this.getMe()?.username || 'You', text: String(msg.text || '').slice(0, 240), ts: Date.now() };
        g.chat.push(line);
        this.emit({ t: 'chat', gameId: g.id, line });
        break;
      }
      default: break;
    }
  }
}

export { other };
