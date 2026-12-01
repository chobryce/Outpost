import { h, mount, button, toggle, segmented, toast, modal, avatar, flag, icon, copyText, timeAgo, field, select, nameTag } from '../dom.js';
import { api } from '../../net.js';
import { QUICK_PAIRS, parseTc, tcLabel, speedOf, SPEED_LABEL, SKILL_LEVELS } from '../../shared/constants.js';
import { PRESETS, presetById } from '../../shared/themes.js';
import { fullSiteUrl } from './login.js';

const MINUTES = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 45, 60, 90, 120, 180];
const INCREMENTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 45, 60];

/** Time-control picker used by the friend/challenge flows. Returns { el, value() }. */
export function tcPicker(initial = '10+0') {
  let mode = QUICK_PAIRS.includes(initial) || initial === 'unlimited' ? initial : 'custom';
  let mi = MINUTES.indexOf(10);
  let ii = 0;
  const out = h('span.tabular', { style: { fontWeight: '700' } });
  const minR = h('input', { type: 'range', min: '0', max: String(MINUTES.length - 1), value: String(mi), 'aria-label': 'Minutes per side' });
  const incR = h('input', { type: 'range', min: '0', max: String(INCREMENTS.length - 1), value: String(ii), 'aria-label': 'Increment in seconds' });
  const custom = h('div.stack', {},
    h('div.row.between', {}, h('span.small.muted', { text: 'Minutes per side' }), h('span.small.tabular.min-v')),
    minR,
    h('div.row.between', {}, h('span.small.muted', { text: 'Increment (seconds per move)' }), h('span.small.tabular.inc-v')),
    incR,
  );
  const sync = () => {
    const tc = value();
    out.textContent = tc === 'unlimited' ? 'No clock' : `${tcLabel(parseTc(tc))} ${SPEED_LABEL[speedOf(parseTc(tc))]}`;
    custom.style.display = mode === 'custom' ? '' : 'none';
    custom.querySelector('.min-v').textContent = `${tcLabel({ initial: MINUTES[mi] * 60000, increment: 0 }).split('+')[0]} min`;
    custom.querySelector('.inc-v').textContent = `${INCREMENTS[ii]} s`;
  };
  minR.addEventListener('input', () => { mi = +minR.value; sync(); });
  incR.addEventListener('input', () => { ii = +incR.value; sync(); });
  const options = [...QUICK_PAIRS.map((t) => [t, `${tcLabel(parseTc(t))}  ${SPEED_LABEL[speedOf(parseTc(t))]}`]), ['custom', 'Custom…'], ['unlimited', 'Unlimited (no clock)']];
  const sel = select(options, mode, (v) => { mode = v; sync(); });
  function value() {
    if (mode === 'custom') return `${MINUTES[mi]}+${INCREMENTS[ii]}`;
    return mode;
  }
  const el = h('div.stack', {}, field('Time control', sel), custom, h('div.small.muted', {}, 'Selected: ', out));
  sync();
  return { el, value };
}

/** Modal to challenge a specific player. */
export function challengeDialog(app, username) {
  const tcp = tcPicker('10+0');
  let color = 'random';
  let rated = false;
  modal({
    title: `Challenge ${username}`,
    body: h('div.stack', {},
      tcp.el,
      field('You play', segmented([['white', 'White'], ['random', 'Random'], ['black', 'Black']], color, (v) => { color = v; }, { name: 'chcolor' })),
      toggle(rated, (v) => { rated = v; }, 'Rated', 'Unlimited games are always casual.'),
    ),
    actions: [['Cancel'], ['Send challenge', () => {
      app.socket.send({ t: 'challenge', to: username, tc: tcp.value(), color, rated });
      toast(`Challenge sent to ${username}.`);
    }, 'primary']],
  });
}

function speedName(tc) { return SPEED_LABEL[speedOf(parseTc(tc))]; }

export function lobbyView(app, params) {
  let rated = true;
  let seekTimer = null;
  let friends = [];
  const els = {};

  const startPractice = (tc = '10+0') => {
    const id = app.local.create(tc);
    location.hash = `#/game/${id}`;
  };

  function quickSection() {
    els.grid = h('div.grid-tc');
    for (const tc of QUICK_PAIRS) {
      const tile = h('button.tc', { type: 'button', dataset: { tc }, onClick: () => clickTc(tc), 'aria-label': `${tcLabel(parseTc(tc))} ${speedName(tc)}` },
        h('span.tc-time', { text: tcLabel(parseTc(tc)) }), h('span.tc-label', { text: speedName(tc) }));
      els.grid.append(tile);
    }
    els.seekBar = h('div');
    return h('div.section', {},
      h('h2.panel-title', { text: app.preview ? 'Practice board' : 'Play someone now' }),
      h('p.lede', { text: app.preview ? 'Pick a clock and play both sides on this device.' : 'Pick a time control and we pair you with the next player who wants the same.' }),
      els.grid,
      app.preview ? null : h('div', { style: { marginTop: '10px' } }, toggle(rated, (v) => { rated = v; if (app.seek) app.socket.send({ t: 'seek', tc: app.seek.tc, rated }); }, 'Rated', 'Rated games move your rating. Casual games don’t.')),
      els.seekBar,
    );
  }

  function clickTc(tc) {
    if (app.preview) return startPractice(tc);
    if (app.activeGame) { location.hash = `#/game/${app.activeGame}`; return; }
    if (app.seek?.tc === tc) app.socket.send({ t: 'unseek' });
    else app.socket.send({ t: 'seek', tc, rated });
  }

  function renderSeek(seek) {
    clearInterval(seekTimer);
    for (const t of els.grid?.children || []) t.classList.toggle('seeking', seek?.tc === t.dataset.tc);
    if (!els.seekBar) return;
    if (!seek) { els.seekBar.replaceChildren(); return; }
    const time = h('span.tabular');
    const tick = () => { const s = Math.floor((Date.now() - seek.since) / 1000); time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    tick();
    seekTimer = setInterval(tick, 1000);
    mount(els.seekBar, h('div.seek-bar', {}, h('span.spinner'), h('span', { style: { flex: 1 } }, `Looking for a ${seek.rated ? 'rated' : 'casual'} ${tcLabel(parseTc(seek.tc))} opponent… `, time), button('Cancel', () => app.socket.send({ t: 'unseek' }), { kind: 'ghost' })));
  }

  function friendSection() {
    const tcp = tcPicker('10+0');
    let color = 'random';
    let fRated = false;
    els.challenges = h('div');
    const nameInput = h('input', { type: 'text', placeholder: 'Username', autocomplete: 'off', list: 'friend-names', 'aria-label': 'Username to challenge' });
    const datalist = h('datalist', { id: 'friend-names' });
    let searchT;
    nameInput.addEventListener('input', () => {
      clearTimeout(searchT);
      const q = nameInput.value.trim();
      if (q.length < 2) return;
      searchT = setTimeout(async () => {
        try {
          const r = await api(`api/search?q=${encodeURIComponent(q)}`);
          mount(datalist, r.users.map((u) => h('option', { value: u.username })));
        } catch { /* ignore */ }
      }, 200);
    });
    const sendChallenge = () => {
      const to = nameInput.value.trim();
      if (!to) { nameInput.focus(); return; }
      app.socket.send({ t: 'challenge', to, tc: tcp.value(), color, rated: fRated });
    };
    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChallenge(); });
    return h('div.section', {},
      h('h2.panel-title', { text: 'Play a friend' }),
      h('p.lede', { text: 'Send an invite link, or challenge someone who is online.' }),
      h('div.stack', {},
        tcp.el,
        field('You play', segmented([['white', 'White'], ['random', 'Random'], ['black', 'Black']], color, (v) => { color = v; }, { name: 'fcolor' })),
        toggle(fRated, (v) => { fRated = v; }, 'Rated'),
        button('Create invite link', () => app.socket.send({ t: 'challengeLink', tc: tcp.value(), color, rated: fRated }), { kind: 'primary', iconName: 'link' }),
        h('div.row', {}, nameInput, datalist, button('Challenge', sendChallenge)),
      ),
      els.challenges,
    );
  }

  function renderChallenges() {
    if (!els.challenges) return;
    const mine = [...app.challenges.values()];
    const cards = mine.map((c) => {
      const outgoing = c.from.username === app.me.username;
      const tc = `${tcLabel(parseTc(c.tc))} ${c.rated ? 'rated' : 'casual'}`;
      if (c.kind === 'link') {
        const input = h('input', { type: 'text', readonly: true, value: c.url, 'aria-label': 'Invite link' });
        input.addEventListener('focus', () => input.select());
        return h('div.challenge-card', {},
          h('div.row.between', {}, h('strong', { text: `Invite link, ${tc}` }), h('span.small.muted', { text: `you play ${c.color}` })),
          h('div.link-box', {}, input, button('', async () => { if (await copyText(c.url)) toast('Link copied. Send it to your friend.'); }, { iconName: 'copy', title: 'Copy link', kind: 'primary' })),
          h('div.row.between', {}, h('span.small.muted', { text: 'Waiting for your friend to open it. Links last 30 minutes.' }), button('Cancel', () => app.socket.send({ t: 'cancelChallenge', id: c.id }), { kind: 'ghost' })),
        );
      }
      if (outgoing) {
        return h('div.challenge-card', {},
          h('div.row', {}, avatar(c.to, 28), h('span', { style: { flex: 1 } }, `Waiting for ${c.to.username} to accept (${tc})`), button('Cancel', () => app.socket.send({ t: 'cancelChallenge', id: c.id }), { kind: 'ghost' })));
      }
      return h('div.challenge-card', {},
        h('div.row', {}, avatar(c.from, 28), h('span', { style: { flex: 1 } }, nameTag(c.from), ` challenges you, ${tc}`)),
        h('div.row', {}, button('Decline', () => app.socket.send({ t: 'declineChallenge', id: c.id })), button('Accept', () => app.socket.send({ t: 'acceptChallenge', id: c.id }), { kind: 'primary' })));
    });
    mount(els.challenges, cards.length ? h('div', { style: { marginTop: '14px' } }, cards) : null);
  }

  function friendsOnlineSection() {
    els.friends = h('div.list');
    return h('div.section', {}, h('h3.section-title', {}, h('span', { text: 'Friends' }), h('a.small', { href: '#/friends', text: 'Manage' })), els.friends);
  }

  async function loadFriends() {
    try {
      const r = await api('api/friends');
      friends = r.friends;
      renderFriends();
    } catch { /* ignore */ }
  }

  function renderFriends() {
    if (!els.friends) return;
    if (!friends.length) { mount(els.friends, h('p.empty', { text: 'No friends yet. Add people from their profile or the Friends page.' })); return; }
    mount(els.friends, friends.slice(0, 8).map((f) => h('div.list-row', {},
      avatar(f, 34),
      h('div.grow', {}, h('div.name', {}, f.online ? h('i.dot-online', { title: 'Online' }) : null, nameTag(f), f.country ? h('span', { text: flag(f.country) }) : null),
        h('div.meta', { text: f.playing ? 'Playing now' : f.online ? 'Online' : `Last seen ${timeAgo(f.lastSeen)}` })),
      f.playing ? button('Watch', () => { location.hash = `#/game/${f.playing}`; }, { kind: 'ghost', iconName: 'eye' })
        : f.online ? button('Challenge', () => challengeDialog(app, f.username)) : null,
    )));
  }

  function practiceSection() {
    return h('div.section', {},
      h('h3.section-title', { text: 'Practice board' }),
      h('p.small.muted', { text: 'Play both sides on this device. Nothing is rated or saved.', style: { margin: '0 0 10px' } }),
      button('Open practice board', () => startPractice('10+0'), { iconName: 'play' }));
  }

  return {
    mount() {
      app.idleBoard();
      const active = app.activeGame && !app.preview
        ? h('div.section', {}, h('a.active-game', { href: `#/game/${app.activeGame}` }, icon('play'), h('span', { text: 'You have a game in progress. Return to it.' })))
        : null;
      mount(app.panel,
        active,
        levelSection(app, () => this.mount()),
        quickSection(),
        app.preview ? h('div.section', {}, h('h3.section-title', { text: 'Online play' }),
          h('p.small.muted', { text: 'Matchmaking, friends, chat and profiles are on the full site. This preview is the practice board and the board editor.', style: { margin: fullSiteUrl() ? '0 0 10px' : 0 } }),
          fullSiteUrl() ? h('a.btn.btn-primary.btn-block', { href: fullSiteUrl(), text: 'Open the full site' }) : null) : friendSection(),
        app.preview ? null : friendsOnlineSection(),
        app.preview ? null : practiceSection(),
      );
      renderSeek(app.seek);
      renderChallenges();
      if (!app.preview) loadFriends();
      if (params.welcome) welcome(app);
    },
    unmount() { clearInterval(seekTimer); },
    onSeek: renderSeek,
    onChallenges: renderChallenges,
    onHello() { renderSeek(app.seek); renderChallenges(); },
    onPresence(m) {
      const f = friends.find((x) => x.username === m.username);
      if (f) { f.online = m.online; renderFriends(); }
    },
  };
}

export function joinView(app, params) {
  let c = null;
  return {
    mount() {
      app.idleBoard();
      mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: 'Game invite' }), h('p.lede', { text: 'Checking the invite…' })));
      app.socket?.send({ t: 'challengeInfo', id: params.id });
      this.off = app.socket?.on('challengeInfo', (m) => {
        if (m.id !== params.id) return;
        c = m.c;
        this.render();
      });
    },
    render() {
      if (!c) {
        mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: 'This invite has expired' }), h('p.lede', { text: 'Invite links last 30 minutes, and close once someone accepts. Ask your friend for a new one.' }), button('Back to the lobby', () => { location.hash = '#/'; }, { kind: 'primary' })));
        return;
      }
      const mine = c.from.username === app.me.username;
      const youPlay = c.color === 'random' ? 'a random colour' : c.color === 'white' ? 'Black' : 'White';
      mount(app.panel, h('div.section', {},
        h('h2.panel-title', { text: mine ? 'Your invite link' : `${c.from.username} invites you to play` }),
        h('div.preview-card', { style: { margin: '12px 0' } }, avatar(c.from, 44), h('div', {}, h('div', { style: { fontWeight: 680 } }, nameTag(c.from, { link: false })), h('div.small.muted', { text: `${tcLabel(parseTc(c.tc))} ${c.rated ? 'rated' : 'casual'}, you play ${youPlay}` }))),
        mine ? h('p.lede', { text: 'Send this page’s address to a friend. The game starts when they accept.' })
          : h('div.row', {}, button('Not now', () => { location.hash = '#/'; }), button('Accept and play', () => app.socket.send({ t: 'acceptChallenge', id: c.id }), { kind: 'primary' })),
      ));
    },
    unmount() { this.off?.(); },
  };
}

/** "What's your level?": sets the starting rating for every speed, once, before any rated game. */
function levelPicker(app, onPicked) {
  let pick = null;
  const opts = h('div.level-grid', {}, SKILL_LEVELS.map((lv) => h('button.level', {
    type: 'button',
    onClick: (e) => { pick = lv.id; for (const b of opts.children) b.classList.toggle('active', b === e.currentTarget); onPicked?.(pick); },
  }, h('b', { text: lv.label }), h('span.small.muted', { text: lv.blurb }), h('span.level-r', { text: String(lv.rating) }))));
  return { el: opts, value: () => pick };
}

async function saveLevel(app, level) {
  const r = await api('api/me/level', { method: 'POST', body: { level } });
  app.me = r.user;
}

function levelSection(app, rerender) {
  if (!app.me?.canPickLevel || app.preview) return null;
  const picker = levelPicker(app, async (level) => {
    try { await saveLevel(app, level); toast('Starting rating set. Your first games will adjust it quickly.'); rerender(); } catch (e) { toast(e.message, { kind: 'error' }); }
  });
  return h('div.section', {},
    h('h2.panel-title', { text: "What's your level?" }),
    h('p.lede', { text: 'Sets your starting rating. Your first rated games move it a lot (often 100 to 200 points a game), so it finds your real level within a few games.' }),
    picker.el);
}

function welcome(app) {
  const name = h('input', { type: 'text', value: app.me.username, maxlength: '20', autocomplete: 'off', 'aria-label': 'Username' });
  let themeId = app.me.settings.themeId;
  const picks = ['clouds-ocean', 'cherry-granite', 'tournament', 'classic-green', 'midnight-glass', 'marble-hall'];
  const grid = h('div.theme-grid');
  const draw = () => mount(grid, picks.map((id) => {
    const p = presetById(id);
    return h(`button.preset${id === themeId ? '.active' : ''}`, { type: 'button', onClick: () => { themeId = id; draw(); app.stage.setTheme(p.theme); } },
      swatch(p.theme), h('span.preset-name', { text: p.name }));
  }));
  draw();
  const level = levelPicker(app);
  modal({
    title: `Welcome to ${app.config.siteName}`,
    wide: true,
    dismissable: false,
    body: h('div.stack', {},
      h('p', { text: 'Pick your username and a board. You can change both, import your chess.com profile and fine-tune everything in Settings.' }),
      field('Username', name),
      app.me.canPickLevel ? h('div.field', {}, h('span.field-label', { text: 'Your level (sets your starting rating)' }), level.el) : null,
      h('div.field', {}, h('span.field-label', { text: 'Board' }), grid),
    ),
    actions: [['Save and play', async () => {
      try {
        if (name.value.trim() !== app.me.username) {
          const r = await api('api/me/profile', { method: 'POST', body: { username: name.value.trim() } });
          app.me = r.user;
        }
        if (app.me.canPickLevel && level.value()) await saveLevel(app, level.value());
        const p = presetById(themeId);
        await app.saveSettings({ theme: p.theme, themeId, welcomed: true });
        app.renderTopbar();
        history.replaceState(null, '', '#/');
      } catch (e) {
        toast(e.message, { kind: 'error' });
        return false;
      }
      return true;
    }, 'primary']],
  });
}

export function swatch(theme) {
  const b = theme.board;
  const sq = (s) => (s.kind === 'image' ? '#888888' : s.color);
  return h('span.preset-swatch', {},
    h('i', { style: { background: sq(b.light) } }), h('i', { style: { background: sq(b.dark) } }),
    h('i', { style: { background: sq(b.light) } }), h('i', { style: { background: sq(b.dark) } }),
    h('span.pcs', {}, h('b', { style: { background: theme.pieces.white.color } }), h('b', { style: { background: theme.pieces.black.color } })),
  );
}
