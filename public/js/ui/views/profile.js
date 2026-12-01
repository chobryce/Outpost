import { h, mount, button, avatar, flag, countryName, timeAgo, toast, copyText, icon, confirmDialog, nameTag, fmtJoined } from '../dom.js';
import { modDialog, liftDialog, reportDialog, ownerShield } from '../mod.js';
import { api } from '../../net.js';
import { SPEEDS, SPEED_LABEL, tcLabel } from '../../shared/constants.js';
import { challengeDialog } from './lobby.js';

const PROVIDER_URL = {
  lichess: (h) => `https://lichess.org/@/${encodeURIComponent(h)}`,
  chesscom: (h) => `https://www.chess.com/member/${encodeURIComponent(h)}`,
};
const PROVIDER_NAME = { lichess: 'Lichess', chesscom: 'Chess.com', google: 'Google' };

function resultFor(g) {
  if (!g.winner) return 'd';
  return g.winner === g.you ? 'w' : 'l';
}

export function gameRow(g, { onPgn } = {}) {
  const me = g.you === 'w' ? g.white : g.black;
  const opp = g.you === 'w' ? g.black : g.white;
  const r = resultFor(g);
  const diff = me.diff;
  return h('div.list-row', {},
    h(`span.res.${r}`, { text: r.toUpperCase(), title: { w: 'Win', l: 'Loss', d: 'Draw' }[r] }),
    avatar(opp, 30),
    h('div.grow', {},
      h('div.name', {}, nameTag(opp), opp.rating ? h('span.muted.tabular', { style: { fontWeight: 500 }, text: String(opp.rating) }) : null),
      h('div.meta', {}, `${g.tc.initial == null ? 'No clock' : tcLabel(g.tc)} ${g.rated ? 'rated' : 'casual'}, ${Math.ceil(g.plies / 2)} moves, ${timeAgo(g.createdAt)}`,
        diff != null ? h(`span.rating-change.${diff >= 0 ? 'up' : 'down'}`, { text: `  ${diff >= 0 ? '+' : ''}${diff}` }) : null)),
    button('', () => { location.hash = `#/game/${g.id}`; }, { iconName: 'eye', title: 'Replay', kind: 'ghost' }),
    button('', () => onPgn?.(g), { iconName: 'copy', title: 'Copy PGN', kind: 'ghost' }),
  );
}

export async function copyPgn(id) {
  try {
    const res = await fetch(`api/games/${encodeURIComponent(id)}/pgn`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error();
    const text = await res.text();
    if (await copyText(text)) toast('PGN copied. Paste it into chess.com (Analysis, Load PGN) or lichess.org/paste.');
  } catch {
    toast("Couldn't copy that PGN.", { kind: 'error' });
  }
}

export function profileView(app, params) {
  let data = null;
  return {
    username: params.username,
    mount() {
      app.idleBoard();
      mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: params.username })));
      this.load();
    },
    async load() {
      if (app.preview) {
        data = { user: { ...app.me, online: true, lastSeen: Date.now(), linked: [] }, relation: null, games: [] };
        this.render();
        return;
      }
      try {
        data = await api(`api/users/${encodeURIComponent(params.username)}`);
        // Staff also load the moderation status, for the quick Unban / Unmute buttons.
        data.mod = null;
        const mine = app.me && data.user.username.toLowerCase() === app.me.username.toLowerCase();
        if (app.me?.modLevel >= 1 && !mine) data.mod = await api(`api/mod/users/${encodeURIComponent(data.user.username)}`).catch(() => null);
        this.render();
      } catch (e) {
        mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: 'Player not found' }), h('p.lede', { text: e.message })));
      }
    },
    render() {
      const u = data.user;
      const me = app.me && u.username.toLowerCase() === app.me.username.toLowerCase();
      const rel = data.relation;
      const actions = h('div.row.wrap', { style: { marginTop: '14px' } });
      if (me) actions.append(button('Edit profile', () => { location.hash = '#/settings/profile'; }, { iconName: 'edit' }));
      else if (rel && !rel.blocked && !rel.blockedBy) {
        if (u.online && !u.playing) actions.append(button('Challenge', () => challengeDialog(app, u.username), { kind: 'primary', iconName: 'play' }));
        if (u.playing) actions.append(button('Watch game', () => { location.hash = `#/game/${u.playing}`; }, { kind: 'primary', iconName: 'eye' }));
        if (rel.friends) actions.append(button('Friends', () => this.rel('DELETE', 'friends', `Remove ${u.username} from your friends?`), { iconName: 'check', title: 'Remove friend' }));
        else if (rel.requested) actions.append(button('Request sent', () => this.rel('DELETE', 'friends'), { title: 'Cancel request' }));
        else if (rel.incoming) actions.append(button('Accept friend request', () => this.rel('POST', 'friends'), { kind: 'primary', iconName: 'users' }));
        else actions.append(button('Add friend', () => this.rel('POST', 'friends'), { iconName: 'plus' }));
      }
      if (rel && !me) {
        actions.append(rel.blocked
          ? button('Unblock', () => this.rel('DELETE', 'blocks'), { kind: 'ghost' })
          : button('Block', () => this.rel('POST', 'blocks', `Block ${u.username}? They won't be able to challenge you or be paired with you.`), { kind: 'ghost', iconName: 'ban' }));
      }
      const staff = app.me?.modLevel || 0;
      const ownerProfile = (u.ranks || []).includes('owner');
      const mod = data.mod;
      if (me && staff >= 3) {
        actions.append(button('Edit rank, title and rating', () => modDialog(app, u.username, { onChange: () => this.load() }), { kind: 'ghost', iconName: 'shield' }));
      } else if (!me && staff >= 1 && mod && !mod.locked) {
        if (mod.banned && mod.can.unban) actions.append(button('Unban…', () => liftDialog(u.username, { kind: 'ban', onDone: () => this.load() }), { iconName: 'check' }));
        else if (mod.banned && mod.can.requestUnban && !mod.pendingRequest) actions.append(button('Ask to unban…', () => liftDialog(u.username, { kind: 'ban', request: true, onDone: () => this.load() }), { iconName: 'check' }));
        if (mod.muted && mod.can.mute) actions.append(button('Unmute…', () => liftDialog(u.username, { kind: 'mute', onDone: () => this.load() }), { iconName: 'sound' }));
        actions.append(button('Moderate', () => modDialog(app, u.username, { onChange: () => this.load() }), { kind: 'ghost', iconName: 'shield' }));
      }
      if (!me && app.me && !app.preview) actions.append(button('Report', () => reportDialog(u.username), { kind: 'ghost', iconName: 'warn' }));
      const metaBits = [
        u.country ? `${flag(u.country)} ${countryName(u.country)}` : null,
        u.location || null,
        `Joined ${fmtJoined(u.createdAt)}`,
        u.online ? (u.playing ? 'Playing now' : 'Online now') : `Last seen ${timeAgo(u.lastSeen)}`,
      ].filter(Boolean);
      const stats = u.stats || { w: 0, l: 0, d: 0 };
      const total = stats.w + stats.l + stats.d;
      mount(app.panel,
        h('div.section', {},
          h('div.profile-head', {},
            avatar(u, 84),
            h('div', { style: { minWidth: 0 } },
              h('h1.profile-name', {}, nameTag(u, { link: false })),
              u.displayName ? h('div', { style: { fontWeight: 560 }, text: u.displayName }) : null,
              h('div.profile-meta', {}, metaBits.map((b) => h('span', { text: b }))))),
          u.banned ? h('div.ban-banner', { role: 'status' }, icon('ban', 20), h('div', {},
            h('div', {}, h('b', { text: 'Banned:' }), ` ${u.banned.label}`),
            h('div.small', { text: u.banned.notice }))) : null,
          u.linked?.length ? h('div.row.wrap', { style: { marginTop: '12px', gap: '6px' } }, u.linked.map((l) => h('a.badge', { href: PROVIDER_URL[l.provider](l.handle), target: '_blank', rel: 'noopener noreferrer', title: 'Verified by signing in' }, icon('check', 13), `${PROVIDER_NAME[l.provider]}: ${l.handle}`))) : null,
          !me && staff >= 1 && ownerProfile ? ownerShield() : null,
          !me && mod?.muted && !u.banned ? h('div.small.muted', { style: { marginTop: '10px' }, text: `Muted ${mod.muted.permanent ? 'permanently' : `until ${new Date(mod.muted.until).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`}${mod.muted.reason ? `: ${mod.muted.reason}` : ''} (only staff see this)` }) : null,
          actions,
        ),
        u.bio ? h('div.section', {}, h('p.bio', { text: u.bio })) : null,
        app.preview ? null : h('div.section', {},
          h('h3.section-title', { text: 'Ratings' }),
          h('div.ratings', {}, SPEEDS.map((s) => {
            const r = u.ratings?.[s] || { r: 1500, n: 0 };
            const prov = r.p ?? r.n < 10;
            return h('div.rating-tile', { title: prov ? 'Provisional: not settled yet. The next few rated games move it a lot.' : null }, h('div.l', { text: SPEED_LABEL[s] }), h('div.v', { text: `${r.r}${prov ? '?' : ''}` }), h('div.n', { text: `${r.n} ${r.n === 1 ? 'game' : 'games'}` }));
          })),
          h('div.row.between', { style: { marginTop: '14px' } }, h('span.small.muted', { text: `${total} games` }), h('span.small.tabular', { text: `${stats.w} won, ${stats.l} lost, ${stats.d} drawn` })),
          total ? h('div.wld', { 'aria-hidden': 'true' },
            h('i', { style: { width: `${(stats.w / total) * 100}%`, background: 'var(--win)' } }),
            h('i', { style: { width: `${(stats.d / total) * 100}%`, background: 'var(--draw)' } }),
            h('i', { style: { width: `${(stats.l / total) * 100}%`, background: 'var(--loss)' } })) : null,
        ),
        app.preview ? h('div.section', {}, h('p.lede', { text: 'Profiles, ratings and game history live on the server. This preview keeps your look and board locally.' })) : h('div.section', {},
          h('h3.section-title', { text: 'Recent games' }),
          data.games.length ? h('div.list', {}, data.games.map((g) => gameRow(g, { onPgn: (x) => copyPgn(x.id) }))) : h('p.empty', { text: me ? 'Your finished games will show up here.' : 'No finished games yet.' }),
        ),
      );
      app.layout();
    },
    async rel(method, kind, confirmText) {
      if (confirmText && !(await confirmDialog('Are you sure?', confirmText, 'Yes'))) return;
      try {
        const r = await api(`api/${kind}/${encodeURIComponent(data.user.username)}`, { method });
        data.relation = r.relation;
        this.render();
      } catch (e) { toast(e.message, { kind: 'error' }); }
    },
  };
}

export function friendsView(app) {
  let data = null;
  const addInput = h('input', { type: 'text', placeholder: 'Username', autocomplete: 'off', 'aria-label': 'Username to add' });
  return {
    mount() {
      app.idleBoard();
      app.friendRequests = 0;
      app.renderTopbar();
      mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: 'Friends' })));
      this.load();
    },
    async load() {
      try { data = await api('api/friends'); this.render(); } catch (e) { toast(e.message, { kind: 'error' }); }
    },
    async act(method, kind, username) {
      try { await api(`api/${kind}/${encodeURIComponent(username)}`, { method }); await this.load(); } catch (e) { toast(e.message, { kind: 'error' }); }
    },
    render() {
      const row = (u, ...btns) => h('div.list-row', {}, avatar(u, 34),
        h('div.grow', {}, h('div.name', {}, u.online ? h('i.dot-online', { title: 'Online' }) : null, nameTag(u), u.country ? h('span', { text: flag(u.country) }) : null),
          h('div.meta', { text: u.playing ? 'Playing now' : u.online ? 'Online' : u.lastSeen ? `Last seen ${timeAgo(u.lastSeen)}` : '' })), ...btns);
      const add = async () => {
        const name = addInput.value.trim();
        if (!name) return;
        try {
          const r = await api(`api/friends/${encodeURIComponent(name)}`, { method: 'POST' });
          toast(r.state === 'friends' ? `You and ${name} are now friends.` : `Friend request sent to ${name}.`);
          addInput.value = '';
          this.load();
        } catch (e) { toast(e.message, { kind: 'error' }); }
      };
      addInput.onkeydown = (e) => { if (e.key === 'Enter') add(); };
      mount(app.panel,
        h('div.section', {}, h('h2.panel-title', { text: 'Friends' }), h('p.lede', { text: 'Friends see when you are online and can challenge you directly.' }),
          h('div.row', {}, addInput, button('Add friend', add, { kind: 'primary' }))),
        data.incoming.length ? h('div.section', {}, h('h3.section-title', { text: 'Requests' }), h('div.list', {}, data.incoming.map((u) => row(u,
          button('Decline', () => this.act('DELETE', 'friends', u.username), { kind: 'ghost' }),
          button('Accept', () => this.act('POST', 'friends', u.username), { kind: 'primary' }))))) : null,
        h('div.section', {}, h('h3.section-title', { text: `Your friends (${data.friends.length})` }),
          data.friends.length ? h('div.list', {}, data.friends.map((u) => row(u,
            u.playing ? button('Watch', () => { location.hash = `#/game/${u.playing}`; }, { kind: 'ghost', iconName: 'eye' })
              : u.online ? button('Challenge', () => challengeDialog(app, u.username)) : null)))
            : h('p.empty', { text: 'Add someone by username above, or from their profile.' })),
        data.outgoing.length ? h('div.section', {}, h('h3.section-title', { text: 'Sent requests' }), h('div.list', {}, data.outgoing.map((u) => row(u,
          button('Cancel', () => this.act('DELETE', 'friends', u.username), { kind: 'ghost' }))))) : null,
        data.blocked.length ? h('div.section', {}, h('h3.section-title', { text: 'Blocked' }), h('div.list', {}, data.blocked.map((u) => row(u,
          button('Unblock', () => this.act('DELETE', 'blocks', u.username), { kind: 'ghost' }))))) : null,
      );
      app.layout();
    },
    onPresence() { this.load(); },
  };
}
