import { Chess } from 'chess.js';
import { h, mount, button, icon, avatar, flag, toast, modal, copyText, download, fmtClock, confirmDialog, toggle, nameTag } from '../dom.js';
import { modDialog, muteAppealDialog, fmtUntil, reportDialog } from '../mod.js';
import { sound } from '../../game/sound.js';
import { tcLabel, SPEED_LABEL, QUICK_CHAT, QUICK_PAIRS } from '../../shared/constants.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const other = (c) => (c === 'w' ? 'b' : 'w');
const GLYPH = { w: { q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' }, b: { q: '♛', r: '♜', b: '♝', n: '♞', p: '♟︎' } };
const VALUE = { q: 9, r: 5, b: 3, n: 3, p: 1 };
const START_COUNT = { q: 1, r: 2, b: 2, n: 2, p: 8 };

function kingSquare(chess, color) {
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}

/** What each side has captured, and the material balance, for a position. */
function materialOf(chess) {
  const cnt = { w: {}, b: {} };
  for (const row of chess.board()) for (const p of row) if (p && p.type !== 'k') cnt[p.color][p.type] = (cnt[p.color][p.type] || 0) + 1;
  const captured = { w: [], b: [] }; // captured[c] = pieces c has taken
  let score = 0;
  for (const t of ['q', 'r', 'b', 'n', 'p']) {
    for (const c of ['w', 'b']) {
      const lost = Math.max(0, START_COUNT[t] - (cnt[c][t] || 0));
      for (let i = 0; i < lost; i++) captured[other(c)].push(t);
    }
    score += ((cnt.w[t] || 0) - (cnt.b[t] || 0)) * VALUE[t];
  }
  return { captured, score };
}

export function gameView(app, params) {
  const gameId = params.id;
  const net = app.transportFor(gameId);
  const gp = () => app.settings.gameplay;
  let st = null;
  let chess = new Chess();
  let history = [];
  let viewPly = null;
  let you = null;
  let premove = null;
  let clocks = null;
  let firstMove = null;
  let offs = [];
  let tick = null;
  let lowWarned = false;
  let mutedOpp = false;
  let chatOn = gp().chat;
  let absent = {};
  let promo = null;
  let endShown = false;
  let lost = false;
  const els = {};

  const isPlayer = () => you === 'w' || you === 'b' || you === 'both';
  const live = () => st && st.status === 'started';
  const orientation = () => (you === 'b' ? 'b' : 'w');
  const plyNow = () => (viewPly == null ? history.length : viewPly);

  function resync() { net.send({ t: 'join', gameId }); }

  // ---- state ----------------------------------------------------------------------------------

  function onGame(s) {
    if (s.id !== gameId) return;
    const first = !st;
    st = s;
    you = s.you;
    chess = new Chess();
    history = [];
    for (const uci of s.moves) {
      try { history.push(chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })); } catch { break; }
    }
    viewPly = null;
    setClocks(s.clocks, s.clockRunning);
    firstMove = s.firstMoveIn != null ? { until: performance.now() + s.firstMoveIn } : null;
    absent = {};
    for (const [c, a] of Object.entries(s.absent || {})) absent[c] = { claimAt: a.claimIn == null ? null : performance.now() + a.claimIn };
    if (first) {
      app.stage.setIdle(false);
      app.stage.setOrientation(orientation(), { animate: true });
      app.stage.setCameraMode(gp().camera, { animate: true });
    }
    showPly(history.length);
    renderAll();
    if (!live() && s.status !== 'started' && first && s.live && isPlayer() && st.pgn) { /* finished game opened later: no modal */ }
  }

  function setClocks(c, running) {
    clocks = c ? { w: c.w, b: c.b, at: performance.now(), running: running && live() ? chess.turn() : null } : null;
  }

  function clockValue(color) {
    if (!clocks) return null;
    let v = clocks[color];
    if (clocks.running === color) v -= performance.now() - clocks.at;
    return Math.max(0, v);
  }

  function checkSq(c = chess) { return c.inCheck() ? kingSquare(c, c.turn()) : null; }

  function showPly(ply) {
    const c = ply === 0 ? new Chess(START) : new Chess(history[ply - 1].after);
    const lm = ply > 0 ? [history[ply - 1].from, history[ply - 1].to] : null;
    app.stage.setPosition(c.board(), { turn: c.turn(), check: checkSq(c), lastMove: lm });
    app.stage.setPremove(viewPly == null ? premove : null);
  }

  function goTo(ply) {
    ply = Math.max(0, Math.min(history.length, ply));
    const cur = plyNow();
    if (ply === cur) return;
    viewPly = ply === history.length ? null : ply;
    if (ply === cur + 1) {
      const m = history[ply - 1];
      const c = new Chess(m.after);
      app.stage.playMove(m, { after: { turn: c.turn(), check: checkSq(c) } });
      app.stage.setCheck(checkSq(c));
      moveSound(m, c);
    } else {
      showPly(ply);
    }
    updateInteraction();
    renderMoves();
    renderPlates();
  }

  function updateInteraction() {
    if (!st || !live() || viewPly != null || !isPlayer()) { app.stage.setInteraction({ enabled: false }); return; }
    const dests = new Map();
    for (const m of chess.moves({ verbose: true })) {
      if (!dests.has(m.from)) dests.set(m.from, []);
      dests.get(m.from).push(m.to);
    }
    app.stage.setInteraction({
      enabled: true,
      color: you === 'both' ? 'both' : you,
      turn: chess.turn(),
      dests,
      premove: you !== 'both' && gp().premove,
    });
  }

  function moveSound(m, after = chess) {
    if (after.inCheck()) sound.play('check');
    else if (m.flags.includes('k') || m.flags.includes('q')) sound.play('castle');
    else if (m.captured) sound.play('capture');
    else sound.play('move');
  }

  // ---- making moves ---------------------------------------------------------------------------

  async function onUserMove(from, to, { premove: isPre, dragged }) {
    if (!live()) return;
    if (isPre) {
      const piece = chess.get(from);
      let promotion;
      if (piece?.type === 'p' && (to[1] === '8' || to[1] === '1')) {
        promotion = gp().autoQueen === 'never' ? await pickPromotion(piece.color) : 'q';
        if (!promotion) return;
      }
      premove = { from, to, promotion };
      app.stage.setPremove(premove);
      sound.play('premove');
      return;
    }
    const legal = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
    if (!legal.length) { app.stage.snapBack(from); return; }
    let promotion;
    if (legal[0].promotion) {
      promotion = gp().autoQueen === 'always' ? 'q' : await pickPromotion(chess.turn());
      if (!promotion) { app.stage.snapBack(from); showPly(history.length); updateInteraction(); return; }
    }
    makeMove(from, to, promotion, dragged);
  }

  function makeMove(from, to, promotion, dragged = false) {
    let m;
    try { m = chess.move({ from, to, promotion }); } catch { app.stage.snapBack(from); return; }
    history.push(m);
    app.stage.playMove(m, { instant: dragged, after: { turn: chess.turn(), check: checkSq() } });
    app.stage.setCheck(checkSq());
    moveSound(m);
    if (clocks && clocks.running === m.color) {
      const now = performance.now();
      clocks[m.color] = Math.max(0, clocks[m.color] - (now - clocks.at)) + (st.tc.increment || 0);
      clocks.at = now;
      clocks.running = other(m.color);
    }
    firstMove = null;
    net.send({ t: 'move', gameId, uci: from + to + (promotion || ''), ply: history.length - 1 });
    afterMoveRender();
  }

  function onMove(msg) {
    if (msg.gameId !== gameId || !st) return;
    if (msg.ply <= history.length) {
      const hm = history[msg.ply - 1];
      if (!hm || hm.from + hm.to + (hm.promotion || '') !== msg.uci) return resync();
      if (msg.ply === history.length) setClocks(msg.clocks, msg.clockRunning);
      firstMove = msg.firstMoveIn != null ? { until: performance.now() + msg.firstMoveIn } : null;
      renderPlates();
      return;
    }
    if (msg.ply !== history.length + 1) return resync();
    let m;
    try { m = chess.move({ from: msg.uci.slice(0, 2), to: msg.uci.slice(2, 4), promotion: msg.uci[4] }); } catch { return resync(); }
    history.push(m);
    setClocks(msg.clocks, msg.clockRunning);
    firstMove = msg.firstMoveIn != null ? { until: performance.now() + msg.firstMoveIn } : null;
    if (st.drawOffer && st.drawOffer === msg.by) { /* keep */ } else if (st.drawOffer === you) { /* our offer stays until they answer */ }
    if (viewPly == null) {
      app.stage.playMove(m, { after: { turn: chess.turn(), check: checkSq() } });
      app.stage.setCheck(checkSq());
      if (msg.by !== you || you === 'both') moveSound(m);
    }
    if (premove && you !== 'both' && chess.turn() === you && viewPly == null) {
      const pm = premove;
      premove = null;
      app.stage.setPremove(null);
      const ok = chess.moves({ square: pm.from, verbose: true }).find((x) => x.to === pm.to);
      if (ok) { makeMove(pm.from, pm.to, ok.promotion ? pm.promotion || 'q' : undefined); return; }
    }
    afterMoveRender();
  }

  function afterMoveRender() {
    renderMoves();
    renderPlates();
    renderActions();
    updateInteraction();
  }

  function cancelPremove() {
    if (!premove) return;
    premove = null;
    app.stage.setPremove(null);
  }

  function pickPromotion(color) {
    return new Promise((resolve) => {
      promo?.remove();
      const done = (v) => { promo?.remove(); promo = null; document.removeEventListener('keydown', onKey, true); resolve(v); };
      const onKey = (e) => { if (e.key === 'Escape') done(null); };
      document.addEventListener('keydown', onKey, true);
      const card = h('div.promo-card', { role: 'dialog', 'aria-label': 'Promote to' },
        ['q', 'r', 'b', 'n'].map((t) => h('button', { type: 'button', 'aria-label': { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }[t], onClick: () => done(t), text: GLYPH[color][t].replace('︎', '') })));
      promo = h('div.promo', { onClick: (e) => { if (e.target === promo) done(null); } }, card);
      app.stageUi.append(promo);
      card.querySelector('button').focus();
    });
  }

  // ---- server events --------------------------------------------------------------------------

  function onEnd(msg) {
    if (msg.gameId !== gameId || !st) return;
    Object.assign(st, { status: msg.status, result: msg.result, winner: msg.winner, termination: msg.termination, text: msg.text, diffs: msg.diffs, pgn: msg.pgn, drawOffer: null });
    setClocks(msg.clocks, false);
    firstMove = null;
    absent = {};
    cancelPremove();
    updateInteraction();
    renderAll();
    sound.play('end');
    if (!endShown) { endShown = true; setTimeout(showEndModal, 450); }
  }

  function onDraw(msg) {
    if (msg.gameId !== gameId || !st) return;
    const prev = st.drawOffer;
    st.drawOffer = msg.offer;
    if (msg.offer && msg.offer !== you) { sysLine('Your opponent offers a draw.'); sound.play('notify'); }
    else if (msg.offer === you) sysLine('Draw offer sent.');
    else if (msg.declined && prev) sysLine(prev === you ? 'Your draw offer was declined.' : 'Draw offer declined.');
    renderActions();
  }

  function onRematch(msg) {
    if (msg.gameId !== gameId || !st) return;
    st.rematch = msg.offer;
    if (msg.offer && msg.offer !== you) { sysLine('Your opponent wants a rematch.'); sound.play('notify'); }
    if (msg.declined) sysLine('Rematch declined.');
    if (msg.newGameId) st.rematchGameId = msg.newGameId;
    renderActions();
    if (document.querySelector('.end-modal')) refreshEndModal?.();
  }

  function onChat(msg) {
    if (msg.gameId !== gameId || !st) return;
    st.chat.push(msg.line);
    if (!(mutedOpp && msg.line.c !== you) && chatOn) renderChat();
  }

  function onPresence(msg) {
    if (msg.gameId !== gameId || !st || msg.color === you) return;
    if (msg.present) { delete absent[msg.color]; sysLine('Your opponent is back.'); }
    else { absent[msg.color] = { claimAt: msg.claimIn == null ? null : performance.now() + msg.claimIn }; sysLine('Your opponent left the game.'); }
    renderActions();
  }

  // ---- rendering ------------------------------------------------------------------------------

  function plate(color, pos) {
    const p = color === 'w' ? st.white : st.black;
    const el = h(`div.plate.${pos}`, { dataset: { color } },
      avatar(p, 40),
      h('div.plate-who', {},
        h('div.plate-name', {},
          st.local ? h('span', { text: color === 'w' ? 'White' : 'Black' }) : nameTag(p, { maxRanks: 1 }),
          p.country ? h('span', { text: flag(p.country) }) : null,
          p.rating ? h('span.muted.tabular', { style: { fontWeight: 500 }, text: String(p.rating) }) : null),
        h('div.plate-sub', {}, h('span.captured'), h('span.adv')),
      ),
      h('div.clock', { text: clocks ? fmtClock(clockValue(color)) : '∞', 'aria-label': `${color === 'w' ? 'White' : 'Black'} clock` }),
    );
    return el;
  }

  function renderPlates() {
    if (!st) return;
    const bottom = orientation();
    const top = other(bottom);
    if (!els.plateTop || els.plateTop.dataset.color !== top) {
      els.plateTop?.remove(); els.plateBottom?.remove();
      els.plateTop = plate(top, 'top');
      els.plateBottom = plate(bottom, 'bottom');
      app.stageUi.append(els.plateTop, els.plateBottom);
    }
    const c = plyNow() === 0 ? new Chess(START) : new Chess(history[plyNow() - 1].after);
    const mat = materialOf(c);
    for (const el of [els.plateTop, els.plateBottom]) {
      const col = el.dataset.color;
      el.querySelector('.captured').textContent = mat.captured[col].map((t) => GLYPH[other(col)][t]).join('');
      const adv = col === 'w' ? mat.score : -mat.score;
      el.querySelector('.adv').textContent = adv > 0 ? `+${adv}` : '';
      el.classList.toggle('to-move', live() && chess.turn() === col);
    }
    updateClocks();
  }

  function updateClocks() {
    if (!st || !els.plateTop) return;
    for (const el of [els.plateTop, els.plateBottom]) {
      const col = el.dataset.color;
      const ck = el.querySelector('.clock');
      const v = clockValue(col);
      ck.textContent = clocks ? fmtClock(v) : '∞';
      ck.classList.toggle('running', Boolean(clocks?.running === col));
      ck.classList.toggle('low', v != null && v < 10_000);
      if (col === you && clocks?.running === col && v < 10_000 && !lowWarned) { lowWarned = true; sound.play('lowtime'); }
    }
    if (firstMove && live()) {
      const left = Math.max(0, Math.ceil((firstMove.until - performance.now()) / 1000));
      const who = chess.turn() === you ? 'You have' : you === 'both' ? `${chess.turn() === 'w' ? 'White' : 'Black'} has` : 'Your opponent has';
      if (!els.first) { els.first = h('div.first-move'); app.stageUi.append(els.first); }
      els.first.textContent = `${who} ${left} s to make the first move`;
    } else if (els.first) { els.first.remove(); els.first = null; }
    for (const [col, a] of Object.entries(absent)) {
      if (a.claimAt && performance.now() >= a.claimAt && !a.ready) { a.ready = true; renderActions(); }
    }
  }

  function renderMoves() {
    if (!els.moves) return;
    const cur = plyNow();
    const frag = [];
    if (!history.length) frag.push(h('div.moves-empty', { text: you === 'w' || you === 'both' ? 'Your move. White goes first.' : 'Waiting for White’s first move.' }));
    for (let i = 0; i < history.length; i += 2) {
      frag.push(h('div.move-num', { text: `${i / 2 + 1}.` }));
      for (const j of [i, i + 1]) {
        if (j >= history.length) { frag.push(h('span')); continue; }
        frag.push(h(`button.mv${cur === j + 1 ? '.current' : ''}`, { type: 'button', onClick: () => goTo(j + 1), text: history[j].san }));
      }
    }
    mount(els.moves, frag);
    const curEl = els.moves.querySelector('.current');
    if (curEl && viewPly == null) els.moves.scrollTop = els.moves.scrollHeight;
    else curEl?.scrollIntoView({ block: 'nearest' });
  }

  function renderActions() {
    if (!els.actions || !st) return;
    const parts = [];
    const opp = you === 'w' || you === 'b' ? other(you) : null;
    if (live() && opp && absent[opp]) {
      const a = absent[opp];
      const ready = a.claimAt != null && performance.now() >= a.claimAt;
      parts.push(h('div.banner', {}, h('span.grow', { text: ready ? 'Your opponent left. Claim the win or call it a draw.' : 'Your opponent left. If they don’t return soon you can claim the win.' }),
        ready ? button('Draw', () => net.send({ t: 'claim', gameId, kind: 'draw' })) : null,
        ready ? button('Claim win', () => net.send({ t: 'claim', gameId, kind: 'win' }), { kind: 'primary' }) : null));
    }
    if (live() && st.drawOffer && opp && st.drawOffer === opp) {
      parts.push(h('div.banner', {}, h('span.grow', { text: 'Your opponent offers a draw.' }),
        button('Decline', () => net.send({ t: 'draw', gameId, action: 'decline' })),
        button('Accept', () => net.send({ t: 'draw', gameId, action: 'accept' }), { kind: 'primary' })));
    }
    if (!live() && st.rematch && opp && st.rematch === opp && !st.rematchGameId) {
      parts.push(h('div.banner', {}, h('span.grow', { text: 'Your opponent wants a rematch.' }),
        button('Decline', () => net.send({ t: 'rematch', gameId, action: 'decline' })),
        button('Play again', () => net.send({ t: 'rematch', gameId }), { kind: 'primary' })));
    }
    const row = h('div.game-actions');
    if (live() && isPlayer()) {
      if (history.length < 2 && you !== 'both') row.append(button('Abort', () => net.send({ t: 'abort', gameId }), { iconName: 'x' }));
      else {
        row.append(button(st.drawOffer === you ? 'Draw offered' : 'Offer draw', async () => {
          if (you === 'both' && !(await confirmDialog('Agree a draw?', 'This ends the practice game as a draw.', 'Draw'))) return;
          net.send({ t: 'draw', gameId, action: 'offer' });
        }, { iconName: 'draw', disabled: st.drawOffer === you }));
        row.append(button('Resign', async () => {
          if (gp().confirmResign && !(await confirmDialog('Resign this game?', you === 'both' ? `${chess.turn() === 'w' ? 'White' : 'Black'} resigns.` : 'Your opponent wins.', 'Resign', 'danger'))) return;
          net.send({ t: 'resign', gameId });
        }, { iconName: 'resign', kind: 'danger' }));
      }
    } else if (!live() && st.status && isPlayer() && st.live !== false) {
      row.append(button(st.rematch === you ? 'Rematch offered' : 'Rematch', () => net.send({ t: 'rematch', gameId }), { kind: 'primary', iconName: 'refresh', disabled: st.rematch === you || Boolean(st.rematchGameId) }));
      if (!st.local && QUICK_PAIRS.includes(st.tcId)) row.append(button('New opponent', () => { app.socket.send({ t: 'seek', tc: st.tcId, rated: st.rated }); location.hash = '#/'; }));
    }
    if (!live() && st.pgn && st.status !== 'aborted') {
      row.append(button('PGN', () => showEndModal(true), { iconName: 'copy', title: 'Copy the PGN for analysis' }));
    }
    mount(els.actions, parts, row);
  }

  function sysLine(text) {
    st?.chat.push({ system: true, text, ts: Date.now() });
    renderChat();
  }

  function renderChat() {
    if (!els.chatLog) return;
    const lines = st.chat.filter((l) => l.system || !(mutedOpp && l.c !== you));
    mount(els.chatLog, lines.length ? lines.map((l) => (l.system
      ? h('div.chat-line.system', { text: l.text })
      : h('div.chat-line', {}, h('span', { style: { color: l.c === you ? 'var(--muted)' : 'var(--accent)' } }, nameTag({ username: l.u, ranks: l.ranks, title: l.title }, { link: false })), h('span', { text: l.text }))))
      : h('div.chat-line.system', { text: 'Say hello. Keep it friendly.' }));
    els.chatLog.scrollTop = els.chatLog.scrollHeight;
  }

  function chatSection() {
    if (!isPlayer() || st.local) return null;
    if (!chatOn) {
      return h('div.section', {}, toggle(false, (v) => { chatOn = v; renderAll(); }, 'Chat is off', 'Turn it on for this game. Your default is in Settings.'),
        h('div.row', { style: { justifyContent: 'flex-end', marginTop: '6px' } }, button('Report opponent', () => reportDialog((you === 'w' ? st.black : st.white).username, { gameId }), { kind: 'ghost', iconName: 'warn' })));
    }
    els.chatLog = h('div.chat-log', { 'aria-live': 'polite' });
    const muted = app.me?.mutedUntil > Date.now();
    const input = h('input', { type: 'text', maxlength: '240', placeholder: muted ? `You're muted ${fmtUntil(app.me.mutedUntil, app.me.mutedUntil > 2e14)}` : 'Message', 'aria-label': 'Chat message', autocomplete: 'off', disabled: muted });
    const send = (text) => {
      const t = (text ?? input.value).trim();
      if (!t) return;
      net.send({ t: 'chat', gameId, text: t });
      if (text == null) input.value = '';
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    const sec = h('div.section.grow', {},
      h('h3.section-title', {}, h('span', { text: 'Chat' }), h('span.row', { style: { gap: '4px' } },
        app.me?.modLevel >= 1 ? button('', () => modDialog(app, (you === 'w' ? st.black : st.white).username), { kind: 'ghost', iconName: 'shield', title: 'Moderate your opponent' }) : null,
        button('', () => reportDialog((you === 'w' ? st.black : st.white).username, { gameId }), { kind: 'ghost', iconName: 'warn', title: 'Report your opponent' }),
        button(mutedOpp ? 'Unmute' : 'Mute', () => { mutedOpp = !mutedOpp; renderAll(); }, { kind: 'ghost', title: mutedOpp ? 'Show their messages again' : 'Hide their messages in this game' }),
        button('Hide', () => { chatOn = false; renderAll(); }, { kind: 'ghost' }))),
      h('div.chat', {}, els.chatLog,
        muted ? h('div.row.between', {}, h('span.small.muted', { text: "You can't chat right now." }), button('Appeal', () => muteAppealDialog(), { kind: 'ghost' })) : null,
        muted ? null : h('div.chips', {}, QUICK_CHAT.map((q) => h('button.chip', { type: 'button', onClick: () => send(q), text: q }))),
        muted ? null : h('div.chat-form', {}, input, button('', () => send(), { iconName: 'send', title: 'Send', kind: 'primary' }))),
    );
    return sec;
  }

  function renderAll() {
    if (!st) return;
    const speed = SPEED_LABEL[st.speed] || '';
    els.moves = h('div.moves', { role: 'list', 'aria-label': 'Moves' });
    els.actions = h('div', { style: { marginTop: '12px' } });
    const nav = h('div.nav-buttons', {},
      button('', () => goTo(0), { iconName: 'first', title: 'First move' }),
      button('', () => goTo(plyNow() - 1), { iconName: 'prev', title: 'Previous move' }),
      button('', () => goTo(plyNow() + 1), { iconName: 'next', title: 'Next move' }),
      button('', () => goTo(history.length), { iconName: 'last', title: 'Latest move' }),
    );
    const header = h('div.section', {},
      h('div.game-head', {},
        h('div', {},
          h('div.tc-big', { text: st.tc.initial == null ? 'No clock' : tcLabel(st.tc) }),
          h('div.small.muted', { text: st.local ? 'Practice board, both sides' : `${st.rated ? 'Rated' : 'Casual'} ${speed.toLowerCase()}${you ? '' : ', spectating'}` })),
        h('div.row', { style: { gap: '6px' } },
          button('', () => { app.stage.setOrientation(other(app.stage.orientation)); }, { iconName: 'flip', title: 'Flip board (F)' }),
          button('', () => { const m = app.stage.cameraMode === 'top' ? '3d' : 'top'; app.stage.setCameraMode(m); }, { iconName: 'cube', title: 'Switch between the 3D and 2D board (V)' }),
        )),
      !live() && st.text ? h('div.banner', { style: { margin: '12px 0 0' } }, h('strong.grow', { text: resultTitle() }), h('span.small', { text: st.text })) : null,
      els.disconnected = h('div.small.muted', { style: { display: 'none', marginTop: '8px' }, text: 'Connection lost. Reconnecting…' }),
    );
    mount(app.panel,
      header,
      h('div.section', {}, els.moves, nav, els.actions),
      chatSection(),
    );
    renderMoves();
    renderActions();
    renderPlates();
    if (els.chatLog) renderChat();
    updateInteraction();
    app.layout();
  }

  function resultTitle() {
    if (st.status === 'aborted') return 'Game aborted';
    if (!st.winner) return 'Draw';
    if (you === 'w' || you === 'b') return st.winner === you ? 'You won' : 'You lost';
    return st.winner === 'w' ? 'White won' : 'Black won';
  }

  let refreshEndModal = null;
  function showEndModal(pgnOnly = false) {
    if (!st) return;
    const pgn = st.pgn || '';
    const myDiff = st.diffs && (you === 'w' || you === 'b') ? st.diffs[you] : null;
    const myRating = you === 'w' ? st.white.rating : you === 'b' ? st.black.rating : null;
    const area = h('textarea.pgn-box', { readonly: true, 'aria-label': 'PGN', spellcheck: 'false' });
    area.value = pgn;
    const ext = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', text });
    const body = h('div.stack', {},
      pgnOnly ? null : h('div', {},
        h('p.result-head', { text: resultTitle() }),
        h('p.result-sub', { text: st.text }),
        myDiff != null ? h('p.result-sub', {}, `Your ${SPEED_LABEL[st.speed]?.toLowerCase()} rating: ${myRating + myDiff} `, h(`span.rating-change.${myDiff >= 0 ? 'up' : 'down'}`, { text: `(${myDiff >= 0 ? '+' : ''}${myDiff})` })) : null),
      st.status === 'aborted' || !pgn ? null : h('div.stack', {},
        h('div.pgn-help', {},
          h('strong', { style: { color: 'var(--ink)' }, text: 'Want a computer review? ' }),
          `${app.config.siteName} doesn't run engines, so copy this PGN and paste it into either site:`,
          h('ol', {},
            h('li', {}, 'Chess.com: open ', ext('https://www.chess.com/analysis', 'chess.com/analysis'), ', choose Load PGN, paste.'),
            h('li', {}, 'Lichess: open ', ext('https://lichess.org/paste', 'lichess.org/paste'), ', paste, then tick Request a computer analysis.'))),
        area,
        h('div.row', {},
          button('Copy PGN', async () => { if (await copyText(pgn)) toast('PGN copied. Paste it into chess.com or Lichess.'); else area.select(); }, { kind: 'primary', iconName: 'copy' }),
          app.preview ? null : button('Download .pgn', () => download(`${(app.config.siteName || 'outpost').toLowerCase()}-${gameId}.pgn`, pgn, 'application/x-chess-pgn'), { iconName: 'download' }))),
    );
    const actions = [['Close']];
    if (!pgnOnly && isPlayer() && st.live !== false) {
      actions.unshift([st.rematch === you ? 'Rematch offered' : 'Rematch', () => { net.send({ t: 'rematch', gameId }); return false; }]);
    }
    const m = modal({ title: pgnOnly ? 'PGN for analysis' : null, body, actions, wide: true, className: 'end-modal' });
    refreshEndModal = () => {
      const b = [...m.card.querySelectorAll('.modal-actions .btn')].find((x) => /Rematch/.test(x.textContent));
      if (b && st.rematch === you) { b.querySelector('span').textContent = 'Rematch offered'; b.disabled = true; }
    };
  }

  function onKey(e) {
    if (e.target.closest('input, textarea, select')) return;
    if (e.key === 'ArrowLeft') { goTo(plyNow() - 1); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { goTo(plyNow() + 1); e.preventDefault(); }
    else if (e.key === 'Home') goTo(0);
    else if (e.key === 'End') goTo(history.length);
    else if (e.key === 'f' || e.key === 'F') app.stage.setOrientation(other(app.stage.orientation));
    else if (e.key === 'v' || e.key === 'V') app.stage.setCameraMode(app.stage.cameraMode === 'top' ? '3d' : 'top');
  }

  return {
    gameId,
    mount() {
      app.stopIdle();
      app.stage.setInteraction({ enabled: false });
      app.stage.setLastMove(null);
      mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: 'Loading game…' })));
      if (!net) { mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: 'Game not available' }), button('Back to the lobby', () => { location.hash = '#/'; }, { kind: 'primary' }))); return; }
      offs = [
        net.on('game', onGame), net.on('move', onMove), net.on('end', onEnd), net.on('draw', onDraw),
        net.on('rematch', onRematch), net.on('chat', onChat), net.on('presence', onPresence),
      ];
      net.send({ t: 'join', gameId });
      tick = setInterval(updateClocks, 100);
    },
    unmount() {
      for (const off of offs) off?.();
      clearInterval(tick);
      promo?.remove();
      app.stage.setInteraction({ enabled: false });
      app.stage.setPremove(null);
      app.stage.setCheck(null);
      if (net === app.socket) net?.send({ t: 'leave', gameId });
    },
    onUserMove,
    cancelPremove,
    onKey,
    onSocketError(m) {
      if (m.gameId !== gameId) return false;
      if (m.code === 'notFound') {
        mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: 'Game not found' }), h('p.lede', { text: 'It may have been aborted before it started.' }), button('Back to the lobby', () => { location.hash = '#/'; }, { kind: 'primary' })));
        return true;
      }
      if (['stale', 'illegal', 'turn', 'over'].includes(m.code)) { resync(); return true; }
      return false;
    },
    onMeChanged() { renderAll(); },
    onDisconnect() { if (els.disconnected) els.disconnected.style.display = ''; },
    onReconnect() { if (els.disconnected) els.disconnected.style.display = 'none'; },
  };
}
