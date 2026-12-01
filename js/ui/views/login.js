import { h, mount, button, toast, modal } from '../dom.js';
import { api } from '../../net.js';

const PROVIDERS = [
  ['google', 'Google', 'G'],
  ['lichess', 'Lichess', 'Li'],
  ['chesscom', 'Chess.com', 'C'],
];

/** The full site's address, when this is the static preview (set by the preview build). */
export const fullSiteUrl = () => document.querySelector('meta[name="outpost-full-site"]')?.content || '';

function previewSection() {
  const full = fullSiteUrl();
  return h('div.section', {},
    h('h2.panel-title', { text: 'This is the preview' }),
    h('p.lede', { text: full
      ? 'This copy of Outpost runs without its server: the practice board and the board editor work, but there is no sign-in. To sign in and play people, open the full site.'
      : 'This copy of Outpost runs without its server: the practice board and the board editor work, but there is no sign-in.' }),
    full ? h('a.btn.btn-primary.btn-block', { href: full, text: 'Open the full site' }) : null);
}

/** "Google or Lichess", "Google, Lichess or Chess.com": the sign-ins this server actually has. */
function providerList(prov) {
  const names = PROVIDERS.filter(([id]) => prov[id]).map(([, label]) => label);
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

/** The sign-in buttons (used by the homepage for signed-out visitors). */
export function signInSections(app, query) {
  if (app.preview) return [previewSection()];
  const err = query?.get('error');
  const prov = app.config.providers || {};
  const providerButton = ([id, label, mark]) => {
    const enabled = Boolean(prov[id]);
    return h('button.btn.btn-block.provider-btn', {
      type: 'button',
      onClick: () => {
        if (enabled) { location.href = `auth/${id}`; return; }
        setupInfo(id, label, prov);
      },
    }, h('span.pmark', { text: mark }), h('span', { text: `Continue with ${label}` }), enabled ? null : h('span.note', { text: 'Not available yet' }));
  };
  const via = providerList(prov);
  return [
    h('div.section', {},
      h('h2.panel-title', { text: 'Sign in to play' }),
      h('p.lede', { text: 'Use an account you already have. Your chess.com or Lichess profile can be imported once you are in.' }),
      err ? h('div.error-box', { role: 'alert', text: err, style: { marginBottom: '14px' } }) : null,
      h('div.stack', {}, PROVIDERS.map(providerButton))),
    h('div.section', {},
      h('p.signin-foot', { text: `We never see your password. ${via ? `Sign-in, and any two-factor check you have turned on, happens on ${via} itself.` : 'Sign-in happens on the other site itself.'} You can add a second factor here too.` })),
    prov.dev ? devLogin() : null,
  ];
}

// #/login only redirects (to the homepage or the lobby), but keep a working view for old links.
export function loginView(app, params, query) {
  return {
    mount() {
      app.idleBoard();
      mount(app.panel, ...signInSections(app, query));
    },
    unmount() {},
  };
}

function setupInfo(id, label, prov) {
  const others = providerList({ ...prov, [id]: false, dev: false });
  const instead = others ? ` For now, sign in with ${others}.` : '';
  const text = id === 'chesscom'
    ? `Chess.com only lets sites it has approved use its sign-in, and Outpost isn't on that list yet.${instead} Once you're in, you can import your chess.com profile from Settings.`
    : `${label} sign-in isn't turned on on this server.${instead}`;
  modal({ title: `${label} sign-in`, body: h('p', { text }), actions: [['Close', null, 'primary']] });
}

function devLogin() {
  const input = h('input', { type: 'text', placeholder: 'any name, e.g. alice', autocomplete: 'off', maxlength: '20' });
  const go = async () => {
    try {
      const r = await api('api/auth/dev', { method: 'POST', body: { username: input.value.trim() } });
      location.hash = r.redirect.replace(/^\/?#/, '#');
      location.reload();
    } catch (e) { toast(e.message, { kind: 'error' }); }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  return h('div.section', {},
    h('h3.section-title', { text: 'Developer sign-in (DEV_LOGIN=1)' }),
    h('div.row', {}, input, button('Enter', go)),
    h('p.small.muted', { text: 'Local testing only. Open a second browser profile to play yourself.', style: { margin: '8px 0 0' } }),
  );
}

export function twoFactorView(app) {
  return {
    mount() {
      app.idleBoard();
      let backup = false;
      const input = h('input.code-input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', placeholder: '000000', 'aria-label': 'Authentication code' });
      const err = h('div.error-box', { role: 'alert', style: { display: 'none' } });
      const submit = async () => {
        err.style.display = 'none';
        try {
          await api('api/2fa/verify', { method: 'POST', body: { code: input.value.trim() } });
          location.hash = '#/';
          location.reload();
        } catch (e) {
          err.textContent = e.message;
          err.style.display = '';
          input.select();
        }
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
      input.addEventListener('input', () => { if (!backup && /^\d{6}$/.test(input.value)) submit(); });
      const switcher = button('Use a backup code instead', () => {
        backup = !backup;
        input.value = '';
        input.maxLength = backup ? 11 : 6;
        input.placeholder = backup ? 'xxxx-xxxx' : '000000';
        input.inputMode = backup ? 'text' : 'numeric';
        switcher.querySelector('span').textContent = backup ? 'Use your authenticator app' : 'Use a backup code instead';
        input.focus();
      }, { kind: 'ghost' });
      mount(app.panel, h('div.section', {}, hero(app)), h('div.section', {},
        h('h2.panel-title', { text: 'Two-factor check' }),
        h('p.lede', { text: 'Enter the 6-digit code from your authenticator app.' }),
        h('div.stack', {}, input, err, button('Verify', submit, { kind: 'primary' }), switcher,
          button('Sign out', () => app.signOut(), { kind: 'ghost' })),
      ));
      setTimeout(() => input.focus(), 50);
    },
  };
}
