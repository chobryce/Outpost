// Real-time hub: connections, presence, matchmaking pools, challenges, live games, chat.
import { GameCore, describeResult, buildPgn, other } from '../public/js/shared/game-core.js';
import { parseTc, tcId, speedOf, QUICK_PAIRS, LIMITS, SPEEDS } from '../public/js/shared/constants.js';
import { get, all, run, tx } from './db.js';
import { shortId, cleanText, safeJson } from './util.js';
import { getUserById, getUserByUsername, userCard, isBlockedEither, areFriends, friendIds, isMuted, PERMANENT } from './users.js';
import { config } from './config.js';

const DIRECT_CHALLENGE_TTL = 2 * 60_000;
const LINK_CHALLENGE_TTL = 30 * 60_000;
const ENDED_GAME_TTL = 10 * 60_000;

const abandonMs = (core) => (core.timed && core.initial < 10 * 60_000 ? 30_000 : 60_000);

function eloDelta(ra, rb, score, games) {
  const k = games < 20 ? 40 : ra >= 2400 ? 10 : 20;
  const expected = 1 / (1 + 10 ** ((rb - ra) / 400));
  return Math.round(k * (score - expected));
}

function fmtLeft(ms) {
  const m = Math.ceil(ms / 60_000);
  if (m < 60) return `${m} more minute${m === 1 ? '' : 's'}`;
  const hrs = Math.round(m / 60);
  if (hrs < 48) return `${hrs} more hour${hrs === 1 ? '' : 's'}`;
  const d = Math.round(hrs / 24);
  return `${d} more days`;
}

export class Hub {
  constructor() {
    this.conns = new Map(); // userId -> Set<Conn>
    this.games = new Map(); // gameId -> live game
    this.userGame = new Map(); // userId -> gameId of their unfinished game
    this.seeks = new Map(); // userId -> seek
    this.challenges = new Map(); // id -> challenge
    this.offlineTimers = new Map(); // userId -> timeout (grace period on reload)
    this.restore();
    this.sweeper = setInterval(() => this.sweep(), 2000);
    this.sweeper.unref?.();
    this.onlineTicker = setInterval(() => this.broadcastOnline(), 10_000);
    this.onlineTicker.unref?.();
  }

  // ---- connections & presence --------------------------------------------------------------

  isOnline(userId) { return (this.conns.get(userId)?.size || 0) > 0; }
  playing(userId) { return this.userGame.get(userId) || null; }
  stats() { return { online: this.conns.size, games: [...this.games.values()].filter((g) => !g.core.over).length }; }

  toUser(userId, msg) {
    const set = this.conns.get(userId);
    if (set) for (const c of set) c.send(msg);
  }

  connect(conn) {
    let set = this.conns.get(conn.userId);
    const first = !set || set.size === 0;
    if (!set) { set = new Set(); this.conns.set(conn.userId, set); }
    set.add(conn);
    clearTimeout(this.offlineTimers.get(conn.userId));
    this.offlineTimers.delete(conn.userId);
    if (first) this.presenceChanged(conn.userId, true);

    const gid = this.userGame.get(conn.userId);
    const g = gid && this.games.get(gid);
    if (g) {
      const color = this.colorOf(g, conn.userId);
      if (color && g.absentSince[color]) {
        g.absentSince[color] = null;
        this.toGame(g, { t: 'presence', gameId: g.id, color, present: true });
      }
    }
    const me = getUserById(conn.userId);
    conn.send({
      t: 'hello',
      me: userCard(me),
      ...this.stats(),
      game: gid || null,
      seek: this.seekView(this.seeks.get(conn.userId)),
      challenges: [...this.challenges.values()].filter((c) => c.from === conn.userId || c.to === conn.userId).map((c) => this.challengeView(c)),
    });
  }

  disconnect(conn) {
    for (const gid of conn.games) this.games.get(gid)?.subs.delete(conn);
    const set = this.conns.get(conn.userId);
    if (!set) return;
    set.delete(conn);
    if (set.size) return;
    // Short grace period so a page reload doesn't drop your seek or flag you as gone.
    const uid = conn.userId;
    this.offlineTimers.set(uid, setTimeout(() => {
      this.offlineTimers.delete(uid);
      if (this.isOnline(uid)) return;
      this.conns.delete(uid);
      this.presenceChanged(uid, false);
      if (this.seeks.delete(uid)) { /* nobody to tell */ }
      for (const c of [...this.challenges.values()]) {
        if (c.kind === 'direct' && (c.from === uid || c.to === uid)) this.removeChallenge(c, 'offline');
      }
      const gid = this.userGame.get(uid);
      const g = gid && this.games.get(gid);
      if (g && !g.core.over) {
        const color = this.colorOf(g, uid);
        g.absentSince[color] = Date.now();
        this.toGame(g, { t: 'presence', gameId: g.id, color, present: false, claimIn: g.core.ply >= 2 ? abandonMs(g.core) : null });
      }
    }, 4000));
  }

  presenceChanged(userId, online) {
    const u = getUserById(userId);
    if (!u) return;
    for (const fid of friendIds(userId)) this.toUser(fid, { t: 'presence', username: u.username, online });
  }

  broadcastOnline() {
    const msg = { t: 'online', ...this.stats() };
    for (const set of this.conns.values()) for (const c of set) c.send(msg);
  }

  /**
   * Remove a user from everything live (used for bans): resign or abort their game, drop their
   * seek and challenges, tell their tabs why, then close the sockets.
   */
  kick(userId, notice) {
    const gid = this.userGame.get(userId);
    const g = gid && this.games.get(gid);
    if (g && !g.core.over) {
      const color = this.colorOf(g, userId);
      if (g.core.canAbort()) g.core.abort();
      else g.core.resign(color, Date.now());
      this.endGame(g);
    }
    this.seeks.delete(userId);
    for (const c of [...this.challenges.values()]) if (c.from === userId || c.to === userId) this.removeChallenge(c, 'cancelled');
    const set = this.conns.get(userId);
    for (const c of [...(set || [])]) { c.send(notice); c.close?.(4010, 'Banned'); }
  }

  // ---- message dispatch --------------------------------------------------------------------

  handle(conn, msg) {
    const fn = HANDLERS[msg?.t];
    if (!fn) return conn.send({ t: 'error', message: 'Unknown message.' });
    try {
      fn.call(this, conn, msg);
    } catch (e) {
      console.error('[hub]', msg?.t, e);
      conn.send({ t: 'error', message: 'Something went wrong.' });
    }
  }

  // ---- matchmaking ------------------------------------------------------------------------

  seekView(s) { return s ? { tc: s.tcId, rated: s.rated, since: s.since } : null; }

  seek(conn, msg) {
    if (!QUICK_PAIRS.includes(msg.tc)) return conn.send({ t: 'error', message: 'Unknown time control.' });
    if (this.userGame.has(conn.userId)) return conn.send({ t: 'error', message: 'Finish your current game first.', game: this.userGame.get(conn.userId) });
    const tc = parseTc(msg.tc);
    const me = getUserById(conn.userId);
    const s = { userId: conn.userId, tc, tcId: msg.tc, rated: msg.rated !== false, rating: me.ratings[speedOf(tc)].r, since: Date.now() };
    this.seeks.set(conn.userId, s);
    this.toUser(conn.userId, { t: 'seek', seek: this.seekView(s) });
    this.tryMatch(conn.userId);
  }

  unseek(conn) {
    if (this.seeks.delete(conn.userId)) this.toUser(conn.userId, { t: 'seek', seek: null });
  }

  /** Rating window widens the longer you wait; after 20 s anyone in the same pool is fine. */
  range(s) {
    const waited = (Date.now() - s.since) / 1000;
    return waited > 20 ? Infinity : 150 + waited * 30;
  }

  tryMatch(userId) {
    const s = this.seeks.get(userId);
    if (!s) return;
    let best = null;
    let bestDiff = Infinity;
    for (const o of this.seeks.values()) {
      if (o.userId === userId || o.tcId !== s.tcId || o.rated !== s.rated) continue;
      if (isBlockedEither(userId, o.userId)) continue;
      const diff = Math.abs(o.rating - s.rating);
      if (diff <= Math.max(this.range(s), this.range(o)) && diff < bestDiff) { best = o; bestDiff = diff; }
    }
    if (!best) return;
    this.seeks.delete(s.userId);
    this.seeks.delete(best.userId);
    const [white, black] = Math.random() < 0.5 ? [s.userId, best.userId] : [best.userId, s.userId];
    this.createGame({ white, black, tc: s.tc, rated: s.rated });
  }

  // ---- challenges -------------------------------------------------------------------------

  challengeView(c) {
    return {
      id: c.id,
      kind: c.kind,
      from: userCard(getUserById(c.from)),
      to: c.to ? userCard(getUserById(c.to)) : null,
      tc: c.tcId,
      color: c.color,
      rated: c.rated,
      created: c.created,
      expiresAt: c.created + (c.kind === 'link' ? LINK_CHALLENGE_TTL : DIRECT_CHALLENGE_TTL),
      url: c.kind === 'link' ? `${config.publicUrl}/#/join/${c.id}` : undefined,
    };
  }

  parseChallengeOpts(conn, msg) {
    const tc = parseTc(msg.tc);
    if (!tc) { conn.send({ t: 'error', message: 'Pick a valid time control.' }); return null; }
    const color = ['white', 'black', 'random'].includes(msg.color) ? msg.color : 'random';
    const mine = [...this.challenges.values()].filter((c) => c.from === conn.userId);
    if (mine.length >= 5) { conn.send({ t: 'error', message: 'You have too many open challenges.' }); return null; }
    return { tc, tcId: tcId(tc), color, rated: Boolean(msg.rated) && tc.initial != null };
  }

  challenge(conn, msg) {
    const target = getUserByUsername(String(msg.to || '').trim());
    if (!target) return conn.send({ t: 'error', message: 'No player with that username.' });
    if (target.id === conn.userId) return conn.send({ t: 'error', message: "You can't challenge yourself." });
    if (isBlockedEither(conn.userId, target.id)) return conn.send({ t: 'error', message: "You can't challenge this player." });
    const pref = target.settings.gameplay.challenges;
    if (pref === 'nobody') return conn.send({ t: 'error', message: `${target.username} isn't accepting challenges.` });
    if (pref === 'friends' && !areFriends(conn.userId, target.id)) return conn.send({ t: 'error', message: `${target.username} only accepts challenges from friends.` });
    if (!this.isOnline(target.id)) return conn.send({ t: 'error', message: `${target.username} is offline. Send them an invite link instead.` });
    const opts = this.parseChallengeOpts(conn, msg);
    if (!opts) return;
    const c = { id: shortId(10), kind: 'direct', from: conn.userId, to: target.id, created: Date.now(), ...opts };
    this.challenges.set(c.id, c);
    const view = this.challengeView(c);
    this.toUser(target.id, { t: 'challenge', c: view });
    this.toUser(conn.userId, { t: 'challenge', c: view });
  }

  challengeLink(conn, msg) {
    const opts = this.parseChallengeOpts(conn, msg);
    if (!opts) return;
    const c = { id: shortId(10), kind: 'link', from: conn.userId, to: null, created: Date.now(), ...opts };
    this.challenges.set(c.id, c);
    this.toUser(conn.userId, { t: 'challenge', c: this.challengeView(c) });
  }

  challengeInfo(conn, msg) {
    const c = this.challenges.get(String(msg.id || ''));
    conn.send({ t: 'challengeInfo', id: msg.id, c: c ? this.challengeView(c) : null });
  }

  removeChallenge(c, reason) {
    if (!this.challenges.delete(c.id)) return;
    const msg = { t: 'challengeGone', id: c.id, reason };
    this.toUser(c.from, msg);
    if (c.to) this.toUser(c.to, msg);
  }

  acceptChallenge(conn, msg) {
    const c = this.challenges.get(String(msg.id || ''));
    if (!c) return conn.send({ t: 'error', message: 'That challenge is no longer available.' });
    if (c.kind === 'direct' && c.to !== conn.userId) return conn.send({ t: 'error', message: 'That challenge is not for you.' });
    if (c.from === conn.userId) return conn.send({ t: 'error', message: 'This is your own challenge — send the link to a friend.' });
    if (isBlockedEither(c.from, conn.userId)) return conn.send({ t: 'error', message: 'Not possible with this player.' });
    if (this.userGame.has(conn.userId)) return conn.send({ t: 'error', message: 'Finish your current game first.', game: this.userGame.get(conn.userId) });
    if (this.userGame.has(c.from)) return conn.send({ t: 'error', message: 'Your opponent is in another game right now.' });
    this.removeChallenge(c, 'accepted');
    const fromIsWhite = c.color === 'white' ? true : c.color === 'black' ? false : Math.random() < 0.5;
    this.createGame({
      white: fromIsWhite ? c.from : conn.userId,
      black: fromIsWhite ? conn.userId : c.from,
      tc: c.tc,
      rated: c.rated,
    });
  }

  declineChallenge(conn, msg) {
    const c = this.challenges.get(String(msg.id || ''));
    if (c && c.to === conn.userId) this.removeChallenge(c, 'declined');
  }

  cancelChallenge(conn, msg) {
    const c = this.challenges.get(String(msg.id || ''));
    if (c && c.from === conn.userId) this.removeChallenge(c, 'cancelled');
  }

  // ---- games ------------------------------------------------------------------------------

  colorOf(g, userId) { return g.white === userId ? 'w' : g.black === userId ? 'b' : null; }

  createGame({ white, black, tc, rated, rematchOf = null }) {
    let id;
    do id = shortId(8); while (this.games.has(id) || get('SELECT 1 FROM games WHERE id = ?', id));
    const now = Date.now();
    const core = new GameCore(tc, now);
    const speed = core.speed;
    const W = getUserById(white);
    const B = getUserById(black);
    const ratings = SPEEDS.includes(speed) ? { w: W.ratings[speed].r, b: B.ratings[speed].r } : { w: null, b: null };
    const g = {
      id, core, white, black, rated: rated && SPEEDS.includes(speed), createdAt: now,
      ratings, diffs: null, drawOffer: null, lastOfferPly: { w: -99, b: -99 },
      rematch: null, rematchGameId: null, rematchOf, chat: [], chatRate: new Map(),
      absentSince: { w: null, b: null }, subs: new Set(), timer: null, endedAt: null,
    };
    run(
      `INSERT INTO games (id, white_id, black_id, initial, increment, rated, speed, status, white_ms, black_ms, white_rating, black_rating, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'started', ?, ?, ?, ?, ?)`,
      id, white, black, tc.initial, tc.increment, g.rated ? 1 : 0, speed, tc.initial, tc.initial, ratings.w, ratings.b, now,
    );
    this.games.set(id, g);
    for (const uid of [white, black]) {
      this.userGame.set(uid, id);
      if (this.seeks.delete(uid)) this.toUser(uid, { t: 'seek', seek: null });
      for (const c of [...this.challenges.values()]) if (c.from === uid && c.kind === 'direct') this.removeChallenge(c, 'started');
      if (!this.isOnline(uid)) g.absentSince[this.colorOf(g, uid)] = now;
    }
    this.scheduleTimer(g);
    for (const uid of [white, black]) this.toUser(uid, { t: 'gameStart', gameId: id });
    return g;
  }

  scheduleTimer(g) {
    clearTimeout(g.timer);
    if (g.core.over) return;
    const deadline = g.core.firstMoveDeadline() ?? g.core.flagAt();
    if (deadline == null) return;
    g.timer = setTimeout(() => {
      if (g.core.checkTime(Date.now())) this.endGame(g);
      else this.scheduleTimer(g);
    }, Math.max(0, deadline - Date.now()) + 5);
  }

  toGame(g, msg, playersOnly = false) {
    for (const c of g.subs) if (!playersOnly || c.userId === g.white || c.userId === g.black) c.send(msg);
  }

  names(g) {
    return { w: getUserById(g.white)?.username || 'deleted', b: getUserById(g.black)?.username || 'deleted' };
  }

  pgnFor(g) {
    const n = this.names(g);
    return buildPgn({
      site: `${config.publicUrl}/#/game/${g.id}`, date: g.createdAt, white: n.w, black: n.b,
      whiteElo: g.ratings.w, blackElo: g.ratings.b, whiteRatingDiff: g.diffs?.w, blackRatingDiff: g.diffs?.b,
      tc: g.core.tc, rated: g.rated, result: g.core.result, sans: g.core.sans, clockLog: g.core.clockLog,
      termination: g.core.termination, terminationText: describeResult(g.core.termination, g.core.winner, n),
    });
  }

  state(g, viewerId) {
    const now = Date.now();
    const core = g.core;
    const you = this.colorOf(g, viewerId);
    const fm = core.firstMoveDeadline();
    const absent = {};
    for (const c of ['w', 'b']) {
      if (!g.absentSince[c] || core.over) continue;
      const gone = now - g.absentSince[c];
      absent[c] = { claimIn: core.ply >= 2 ? Math.max(0, abandonMs(core) - gone) : null };
    }
    return {
      t: 'game',
      id: g.id,
      live: true,
      white: { ...userCard(getUserById(g.white)), rating: g.ratings.w },
      black: { ...userCard(getUserById(g.black)), rating: g.ratings.b },
      tc: core.tc, tcId: core.tcId, speed: core.speed, rated: g.rated,
      status: core.status, result: core.result, winner: core.winner, termination: core.termination,
      text: describeResult(core.termination, core.winner, this.names(g)),
      moves: core.moves, sans: core.sans, clockLog: core.clockLog,
      clocks: core.clocksSnapshot(now), clockRunning: core.clockRunning(),
      firstMoveIn: fm ? Math.max(0, fm - now) : null,
      drawOffer: g.drawOffer, rematch: g.rematch, rematchGameId: g.rematchGameId,
      chat: you ? g.chat : [],
      you, absent, diffs: g.diffs, createdAt: g.createdAt,
      pgn: core.over ? this.pgnFor(g) : null,
    };
  }

  /** Read-only state for a finished game that is no longer in memory. */
  stateFromRow(row, viewerId) {
    const tc = { initial: row.initial, increment: row.increment };
    const core = GameCore.restore(tc, row.moves ? row.moves.split(' ') : [], null, row.created_at);
    core.clockLog = safeJson(row.clock_log, []);
    core.status = row.status;
    core.winner = row.winner;
    core.termination = row.termination;
    if (core.timed) core.clock = { w: row.white_ms ?? 0, b: row.black_ms ?? 0 };
    const g = {
      id: row.id, core, white: row.white_id, black: row.black_id, rated: Boolean(row.rated), createdAt: row.created_at,
      ratings: { w: row.white_rating, b: row.black_rating },
      diffs: row.white_diff != null ? { w: row.white_diff, b: row.black_diff } : null,
      drawOffer: null, rematch: null, rematchGameId: null, chat: [], absentSince: { w: null, b: null },
    };
    return { ...this.state(g, viewerId), live: false, chat: [] };
  }

  join(conn, msg) {
    const id = String(msg.gameId || '');
    const g = this.games.get(id);
    if (g) {
      g.subs.add(conn);
      conn.games.add(id);
      return conn.send(this.state(g, conn.userId));
    }
    const row = get('SELECT * FROM games WHERE id = ?', id);
    if (!row) return conn.send({ t: 'error', message: 'Game not found.', code: 'notFound', gameId: id });
    conn.send(this.stateFromRow(row, conn.userId));
  }

  leave(conn, msg) {
    const id = String(msg.gameId || '');
    this.games.get(id)?.subs.delete(conn);
    conn.games.delete(id);
  }

  persist(g) {
    const c = g.core;
    run(
      'UPDATE games SET moves = ?, clock_log = ?, white_ms = ?, black_ms = ? WHERE id = ?',
      c.moves.join(' '), JSON.stringify(c.clockLog), c.timed ? c.clock.w : null, c.timed ? c.clock.b : null, g.id,
    );
  }

  playerGame(conn, msg) {
    const g = this.games.get(String(msg.gameId || ''));
    if (!g) { conn.send({ t: 'error', message: 'Game not found.' }); return [null, null]; }
    const color = this.colorOf(g, conn.userId);
    if (!color) { conn.send({ t: 'error', message: "You're not playing in this game." }); return [null, null]; }
    return [g, color];
  }

  move(conn, msg) {
    const [g, color] = this.playerGame(conn, msg);
    if (!g) return;
    const core = g.core;
    if (core.over) return conn.send({ t: 'error', message: 'The game is over.', code: 'over', gameId: g.id });
    if (typeof msg.ply === 'number' && msg.ply !== core.ply) return conn.send({ t: 'error', code: 'stale', gameId: g.id, message: 'Out of sync — reloading the position.' });
    if (core.turn !== color) return conn.send({ t: 'error', code: 'turn', gameId: g.id, message: 'Not your turn.' });
    const r = core.tryMove(msg.uci, Date.now());
    if (!r.ok) {
      if (core.over) return this.endGame(g);
      return conn.send({ t: 'error', code: 'illegal', gameId: g.id, message: r.error });
    }
    if (g.drawOffer && g.drawOffer !== color) {
      g.drawOffer = null; // moving declines a pending offer
      this.toGame(g, { t: 'draw', gameId: g.id, offer: null, declined: true });
    }
    this.toGame(g, {
      t: 'move', gameId: g.id, uci: core.moves[core.ply - 1], san: r.move.san, ply: core.ply, by: color,
      clocks: core.clocksSnapshot(), clockRunning: core.clockRunning(), firstMoveIn: core.firstMoveDeadline() ? FIRST_MOVE_LEFT(core) : null,
    });
    this.persist(g);
    if (core.over) this.endGame(g);
    else this.scheduleTimer(g);
  }

  resign(conn, msg) {
    const [g, color] = this.playerGame(conn, msg);
    if (!g || g.core.over) return;
    if (g.core.canAbort()) g.core.abort();
    else g.core.resign(color, Date.now());
    this.endGame(g);
  }

  abort(conn, msg) {
    const [g] = this.playerGame(conn, msg);
    if (!g || !g.core.canAbort()) return;
    g.core.abort();
    this.endGame(g);
  }

  draw(conn, msg) {
    const [g, color] = this.playerGame(conn, msg);
    if (!g || g.core.over) return;
    const action = msg.action;
    if (action === 'offer' || action === 'accept') {
      if (g.drawOffer === other(color)) {
        g.core.drawByAgreement(Date.now());
        return this.endGame(g);
      }
      if (action === 'accept') return;
      if (g.core.ply < 2) return conn.send({ t: 'error', message: 'Make a move first (or abort).' });
      if (g.drawOffer === color) return;
      if (g.core.ply - g.lastOfferPly[color] < 6) return conn.send({ t: 'error', message: 'You offered a draw recently — wait a few moves.' });
      g.drawOffer = color;
      g.lastOfferPly[color] = g.core.ply;
      this.toGame(g, { t: 'draw', gameId: g.id, offer: color });
    } else if (action === 'decline' && g.drawOffer === other(color)) {
      g.drawOffer = null;
      this.toGame(g, { t: 'draw', gameId: g.id, offer: null, declined: true });
    }
  }

  claim(conn, msg) {
    const [g, color] = this.playerGame(conn, msg);
    if (!g || g.core.over || g.core.ply < 2) return;
    const opp = other(color);
    const since = g.absentSince[opp];
    if (!since || Date.now() - since < abandonMs(g.core)) return conn.send({ t: 'error', message: 'Your opponent may still come back — wait a little longer.' });
    if (msg.kind === 'draw') g.core.claimDrawOnAbandon(Date.now());
    else g.core.abandon(opp, Date.now());
    this.endGame(g);
  }

  rematch(conn, msg) {
    const [g, color] = this.playerGame(conn, msg);
    if (!g || !g.core.over || g.rematchGameId) return;
    if (msg.action === 'decline') {
      if (g.rematch === other(color)) { g.rematch = null; this.toGame(g, { t: 'rematch', gameId: g.id, offer: null, declined: true }); }
      return;
    }
    if (g.rematch === other(color)) {
      if (this.userGame.has(g.white) || this.userGame.has(g.black)) return conn.send({ t: 'error', message: 'One of you is already in another game.' });
      const ng = this.createGame({ white: g.black, black: g.white, tc: g.core.tc, rated: g.rated, rematchOf: g.id });
      g.rematch = null;
      g.rematchGameId = ng.id;
      this.toGame(g, { t: 'rematch', gameId: g.id, offer: null, newGameId: ng.id });
      return;
    }
    if (g.rematch === color) return;
    g.rematch = color;
    this.toGame(g, { t: 'rematch', gameId: g.id, offer: color });
  }

  chat(conn, msg) {
    const [g, color] = this.playerGame(conn, msg);
    if (!g) return;
    const text = cleanText(msg.text, LIMITS.chat).replace(/\n+/g, ' ');
    if (!text) return;
    const now = Date.now();
    const me = getUserById(conn.userId);
    if (isMuted(me, now)) {
      const left = me.muted_until >= PERMANENT ? 'permanently' : `for ${fmtLeft(me.muted_until - now)}`;
      return conn.send({ t: 'error', code: 'muted', message: `You're muted ${left}${me.mute_reason ? ` (${me.mute_reason})` : ''}.` });
    }
    const r = g.chatRate.get(conn.userId) || { last: 0, window: now, n: 0 };
    if (now - r.window > 30_000) { r.window = now; r.n = 0; }
    if (now - r.last < 600 || r.n >= 12) return conn.send({ t: 'error', message: 'Slow down a little.' });
    r.last = now;
    r.n++;
    g.chatRate.set(conn.userId, r);
    const card = userCard(me);
    const line = { c: color, u: card.username, ranks: card.ranks, title: card.title, text, ts: now };
    g.chat.push(line);
    if (g.chat.length > 200) g.chat.shift();
    this.toGame(g, { t: 'chat', gameId: g.id, line }, true);
  }

  endGame(g) {
    clearTimeout(g.timer);
    if (g.endedAt) return;
    const core = g.core;
    g.endedAt = Date.now();
    g.drawOffer = null;
    if (core.status === 'ended') {
      tx(() => {
        const W = getUserById(g.white);
        const B = getUserById(g.black);
        if (!W || !B) return;
        const score = core.winner === 'w' ? 1 : core.winner === 'b' ? 0 : 0.5;
        if (g.rated) {
          const sp = core.speed;
          const rw = W.ratings[sp];
          const rb = B.ratings[sp];
          const dw = eloDelta(rw.r, rb.r, score, rw.n);
          const db = eloDelta(rb.r, rw.r, 1 - score, rb.n);
          W.ratings[sp] = { r: Math.max(100, rw.r + dw), n: rw.n + 1 };
          B.ratings[sp] = { r: Math.max(100, rb.r + db), n: rb.n + 1 };
          run('UPDATE users SET ratings = ? WHERE id = ?', JSON.stringify(W.ratings), W.id);
          run('UPDATE users SET ratings = ? WHERE id = ?', JSON.stringify(B.ratings), B.id);
          g.diffs = { w: dw, b: db };
        }
        const bump = (u, s) => {
          const st = { ...u.stats };
          st[s === 1 ? 'w' : s === 0 ? 'l' : 'd']++;
          run('UPDATE users SET stats = ? WHERE id = ?', JSON.stringify(st), u.id);
        };
        bump(W, score);
        bump(B, 1 - score);
      });
    }
    run(
      `UPDATE games SET status = ?, result = ?, winner = ?, termination = ?, moves = ?, clock_log = ?, white_ms = ?, black_ms = ?,
       white_diff = ?, black_diff = ?, ended_at = ? WHERE id = ?`,
      core.status, core.result, core.winner, core.termination, core.moves.join(' '), JSON.stringify(core.clockLog),
      core.timed ? core.clock.w : null, core.timed ? core.clock.b : null, g.diffs?.w ?? null, g.diffs?.b ?? null, g.endedAt, g.id,
    );
    for (const uid of [g.white, g.black]) if (this.userGame.get(uid) === g.id) this.userGame.delete(uid);
    const msg = {
      t: 'end', gameId: g.id, status: core.status, result: core.result, winner: core.winner, termination: core.termination,
      text: describeResult(core.termination, core.winner, this.names(g)), diffs: g.diffs, clocks: core.clocksSnapshot(),
      pgn: this.pgnFor(g),
    };
    this.toGame(g, msg);
    // Players who navigated away still learn the result.
    for (const uid of [g.white, g.black]) {
      for (const c of this.conns.get(uid) || []) if (!g.subs.has(c)) c.send({ ...msg, elsewhere: true });
    }
  }

  // ---- maintenance ------------------------------------------------------------------------

  sweep() {
    const now = Date.now();
    for (const s of [...this.seeks.values()].sort((a, b) => a.since - b.since)) this.tryMatch(s.userId);
    for (const c of [...this.challenges.values()]) {
      const ttl = c.kind === 'link' ? LINK_CHALLENGE_TTL : DIRECT_CHALLENGE_TTL;
      if (now - c.created > ttl) this.removeChallenge(c, 'expired');
    }
    for (const g of [...this.games.values()]) {
      if (g.endedAt && now - g.endedAt > ENDED_GAME_TTL) {
        for (const c of g.subs) c.games.delete(g.id);
        this.games.delete(g.id);
      }
    }
  }

  /** Resume unfinished games after a restart. Downtime is not charged to either clock. */
  restore() {
    for (const row of all("SELECT * FROM games WHERE status = 'started'")) {
      const tc = { initial: row.initial, increment: row.increment };
      const now = Date.now();
      const core = GameCore.restore(tc, row.moves ? row.moves.split(' ') : [], row.initial == null ? null : { w: row.white_ms, b: row.black_ms }, now);
      core.clockLog = safeJson(row.clock_log, []);
      const g = {
        id: row.id, core, white: row.white_id, black: row.black_id, rated: Boolean(row.rated), createdAt: row.created_at,
        ratings: { w: row.white_rating, b: row.black_rating }, diffs: null, drawOffer: null, lastOfferPly: { w: -99, b: -99 },
        rematch: null, rematchGameId: null, rematchOf: null, chat: [], chatRate: new Map(),
        absentSince: { w: now, b: now }, subs: new Set(), timer: null, endedAt: null,
      };
      if (!getUserById(g.white) || !getUserById(g.black)) { core.abort(); }
      this.games.set(g.id, g);
      if (core.over) { this.endGame(g); continue; }
      this.userGame.set(g.white, g.id);
      this.userGame.set(g.black, g.id);
      this.scheduleTimer(g);
    }
    if (this.games.size) console.log(`[hub] resumed ${this.games.size} unfinished game(s)`);
  }
}

const FIRST_MOVE_LEFT = (core) => Math.max(0, core.firstMoveDeadline() - Date.now());

const HANDLERS = {
  ping(conn, msg) { conn.send({ t: 'pong', ts: msg.ts }); },
  seek(conn, msg) { this.seek(conn, msg); },
  unseek(conn) { this.unseek(conn); },
  challenge(conn, msg) { this.challenge(conn, msg); },
  challengeLink(conn, msg) { this.challengeLink(conn, msg); },
  challengeInfo(conn, msg) { this.challengeInfo(conn, msg); },
  acceptChallenge(conn, msg) { this.acceptChallenge(conn, msg); },
  declineChallenge(conn, msg) { this.declineChallenge(conn, msg); },
  cancelChallenge(conn, msg) { this.cancelChallenge(conn, msg); },
  join(conn, msg) { this.join(conn, msg); },
  leave(conn, msg) { this.leave(conn, msg); },
  move(conn, msg) { this.move(conn, msg); },
  resign(conn, msg) { this.resign(conn, msg); },
  abort(conn, msg) { this.abort(conn, msg); },
  draw(conn, msg) { this.draw(conn, msg); },
  claim(conn, msg) { this.claim(conn, msg); },
  rematch(conn, msg) { this.rematch(conn, msg); },
  chat(conn, msg) { this.chat(conn, msg); },
};
