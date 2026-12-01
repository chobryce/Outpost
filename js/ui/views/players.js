// Player search (#/players?q=…). Any part of a name, capitals ignored, near-misses included.
import { api } from '../../net.js';
import { h, mount, icon, avatar, flag, nameTag, toast } from '../dom.js';
import { SPEEDS, SPEED_LABEL } from '../../shared/constants.js';

function best(u) {
  let top = null;
  for (const s of SPEEDS) {
    const r = u.ratings?.[s];
    if (r && (!top || r.r > top.r)) top = { s, r: r.r, n: r.n, p: r.p ?? r.n < 10 };
  }
  return top;
}

export function playersView(app, params, query) {
  let timer = null;
  let seq = 0;
  let input;
  let list;
  return {
    mount() {
      app.idleBoard();
      input = h('input', {
        type: 'search', placeholder: 'Search players', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Search players',
        value: query?.get('q') || '',
        onInput: () => { clearTimeout(timer); timer = setTimeout(() => this.search(), 180); },
        onKeydown: (e) => {
          if (e.key === 'Enter') { const first = list.querySelector('a.player-row'); if (first) location.hash = first.getAttribute('href'); }
        },
      });
      list = h('div.list', { 'aria-live': 'polite' });
      mount(app.panel,
        h('div.section', {},
          h('h2.panel-title', { text: 'Players' }),
          h('div.search-box', {}, icon('search', 18), input),
          h('p.small.muted', { style: { marginTop: '8px' }, text: 'Type any part of a name. Capitals don\'t matter, and close spellings count too.' })),
        h('div.section', {}, list));
      app.layout();
      input.focus();
      this.search();
    },
    unmount() { clearTimeout(timer); app.stopIdle(); },
    async search() {
      const q = input.value.trim();
      history.replaceState(null, '', q ? `#/players?q=${encodeURIComponent(q)}` : '#/players');
      if (!q) { mount(list, h('p.empty', { text: 'Start typing a name.' })); return; }
      const mine = ++seq;
      let res;
      try { res = await api(`api/players?q=${encodeURIComponent(q)}`); } catch (e) { toast(e.message, { kind: 'error' }); return; }
      if (mine !== seq) return; // a newer search already answered
      if (!res.users.length) { mount(list, h('p.empty', { text: `No players match “${q}”.` })); return; }
      mount(list, res.users.map((u) => {
        const b = best(u);
        return h('a.player-row', { href: `#/@/${encodeURIComponent(u.username)}` },
          avatar(u, 36),
          h('div.grow', {},
            h('div.row', { style: { gap: '6px' } }, u.online ? h('i.dot-online', { title: 'Online' }) : null, nameTag(u, { link: false }), u.country ? flag(u.country) : null),
            u.displayName || u.banned ? h('div.small.muted', { text: [u.displayName, u.banned ? 'Banned' : ''].filter(Boolean).join(' · ') }) : null),
          b ? h('div.player-rating', {}, h('b', { text: `${b.r}${b.p ? '?' : ''}` }), h('span.small.muted', { text: SPEED_LABEL[b.s] })) : null);
      }));
    },
  };
}
