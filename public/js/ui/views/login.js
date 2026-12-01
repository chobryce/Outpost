import { h, mount, button, toast, modal } from '../dom.js';
import { api } from '../../net.js';

const PROVIDERS = [
  ['google', 'Google', 'G'],
  ['lichess', 'Lichess', 'Li'],
  ['chesscom', 'Chess.com', 'C'],
];

function hero(app) {
  return h('div.hero', {},
    h('h1.wordmark', { text: app.config.siteName || 'Outpost' }),
    h('p.hero-line', { text: '1v1 chess on a board worth looking at. Play a friend or anyone online. Free, with no subscriptions.' }),
  );
}

/** The sign-in buttons (used by the homepage for signed-out visitors). */
export function signInSections(app, query) {
  const err = query?.get('error');
  const prov = app.config.providers || {};
  const providerButton = ([id, label, mark]) => {
    const enabled = Boolean(prov[id]);
    return h('button.btn.btn-block.provider-btn', {
      type: 'button',
      onClick: () => {
        if (enabled) { location.href = `auth/${id}`; return; }
        setupInfo(id, label);
      },
    }, h('span.pmark', { text: mark }), h('span', { text: `Continue with ${label}` }), enabled ? null : h('span.note', { text: 'Not set up yet' }));
  };
  if (app.preview) {
    return [h('div.section', {}, h('h2.panel-title', { text: 'Preview' }), h('p.lede', { text: 'This copy runs without its server, so sign-in is off. The practice board works.' }), button('Open the practice board', () => { location.hash = '#/'; }, { kind: 'primary' }))];
  }
  return [
    h('div.section', {},
      h('h2.panel-title', { text: 'Sign in to play' }),
      h('p.lede', { text: 'Use an account you already have. Your chess.com or Lichess profile can be imported once you are in.' }),
      err ? h('div.error-box', { role: 'alert', text: err, style: { marginBottom: '14px' } }) : null,
      h('div.stack', {}, PROVIDERS.map(providerButton))),
    h('div.section', {},
      h('p.signin-foot', { text: 'We never see your password. Sign-in, and any two-factor check you have turned on, happens on Google, Lichess or Chess.com. You can add a second factor here too.' })),
    prov.dev ? devLogin() : null,
  ];
}

export function loginView(app, params, query) {
  return {
    mount() {
      app.idleBoard();
      const err = query.get('error');
      const prov = app.config.providers || {};
      const providerButton = ([id, label, mark]) => {
        const enabled = Boolean(prov[id]);
        const b = h('button.btn.btn-block.provider-btn', {
          type: 'button',
          onClick: () => {
            if (enabled) { location.href = `auth/${id}`; return; }
            setupInfo(id, label);
          },
        }, h('span.pmark', { text: mark }), h('span', { text: `Continue with ${label}` }), enabled ? null : h('span.note', { text: 'Not set up yet' }));
        return b;
      };
      const dev = prov.dev ? devLogin() : null;
      mount(app.panel,
        h('div.section', {}, hero(app)),
        h('div.section', {},
          h('h2.panel-title', { text: 'Sign in to play' }),
          h('p.lede', { text: 'Use an account you already have. Your chess.com or Lichess profile can be imported once you are in.' }),
          err ? h('div.error-box', { role: 'alert', text: err, style: { marginBottom: '14px' } }) : null,
          h('div.stack', {}, PROVIDERS.map(providerButton)),
        ),
        h('div.section', {},
          h('p.signin-foot', { text: 'We never see your password. Sign-in, and any two-factor check you have turned on, happens on Google, Lichess or Chess.com. You can add a second factor here too.' }),
        ),
        dev,
      );
      if (app.preview) {
        mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: 'Preview' }), h('p.lede', { text: 'This copy runs without its server, so sign-in is off. The practice board works.' }), button('Open the practice board', () => { location.hash = '#/'; }, { kind: 'primary' })));
      }
    },
    unmount() {},
  };
}

function setupInfo(id, label) {
  const text = id === 'chesscom'
    ? 'Chess.com sign-in needs an approved OAuth client. The site owner applies through the Chess.com Developer Community, then sets CHESSCOM_CLIENT_ID. Until then, sign in with Google or Lichess and import your chess.com profile in Settings.'
    : `${label} sign-in isn't configured on this server yet. The site owner needs to add its OAuth client ID and secret (see the README).`;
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
