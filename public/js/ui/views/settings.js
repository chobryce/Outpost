import { h, mount, button, toggle, segmented, toast, modal, avatar, flag, countryList, field, select, processImage, blobToDataUrl, copyText, confirmDialog, icon, timeAgo } from '../dom.js';
import { api } from '../../net.js';
import { applyChrome } from '../palette.js';
import { sound } from '../../game/sound.js';
import { LIMITS, PIECE_SETS } from '../../shared/constants.js';
import { pieceIconCanvas } from '../../three/flat-pieces.js';
import { PRESETS, presetById, sanitizeTheme, SQUARE_KINDS, SURFACE_KINDS, PIECE_KINDS, ENV_KINDS, KIND_LABEL, ENV_LABEL } from '../../shared/themes.js';
import { swatch } from './lobby.js';

const TABS = [['profile', 'Profile'], ['board', 'Board'], ['gameplay', 'Gameplay'], ['security', 'Security'], ['connections', 'Accounts']];

export function settingsView(app, params, query) {
  const tab = TABS.some(([t]) => t === params.tab) ? params.tab : 'profile';
  let cleanup = null;

  function shell(...content) {
    const tabs = h('div.tabs', { role: 'tablist' }, TABS.map(([id, label]) => h(`button.tab${id === tab ? '.active' : ''}`, {
      type: 'button', role: 'tab', 'aria-selected': id === tab ? 'true' : 'false', onClick: () => { location.hash = `#/settings/${id}`; }, text: label,
    })));
    mount(app.panel, tabs, ...content);
    app.layout();
  }

  const serverOnly = (what) => h('div.section', {}, h('h2.panel-title', { text: what }), h('p.lede', { text: 'This needs the Outpost server. The preview only keeps your look and gameplay settings, in this browser.' }));

  // ---- profile --------------------------------------------------------------------------------

  function profileTab() {
    const me = app.me;
    const av = h('span', {}, avatar(me, 72));
    const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', style: { display: 'none' } });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      try {
        const blob = await processImage(file, { max: 256, square: true, quality: 0.9 });
        if (app.preview) { me.avatar = await blobToDataUrl(blob); app.savePreviewUser(); }
        else { const r = await api('api/me/avatar', { method: 'PUT', raw: blob }); me.avatar = r.avatar; }
        mount(av, avatar(me, 72));
        app.renderTopbar();
        toast('Profile picture updated.');
      } catch (e) { toast(e.message, { kind: 'error' }); }
    });
    const removeAvatar = async () => {
      try {
        if (!app.preview) await api('api/me/avatar', { method: 'DELETE' });
        me.avatar = '';
        if (app.preview) app.savePreviewUser();
        mount(av, avatar(me, 72));
        app.renderTopbar();
      } catch (e) { toast(e.message, { kind: 'error' }); }
    };
    const username = h('input', { type: 'text', value: me.username, maxlength: String(LIMITS.usernameMax), autocomplete: 'off', spellcheck: 'false' });
    const display = h('input', { type: 'text', value: me.displayName || '', maxlength: String(LIMITS.displayName) });
    const location_ = h('input', { type: 'text', value: me.location || '', maxlength: String(LIMITS.location) });
    const bio = h('textarea', { maxlength: String(LIMITS.bio), rows: '4' });
    bio.value = me.bio || '';
    const count = h('small.muted.tabular');
    const upd = () => { count.textContent = `${bio.value.length}/${LIMITS.bio}`; };
    bio.addEventListener('input', upd);
    upd();
    let country = me.country || '';
    const countrySel = select([['', 'Not shown'], ...countryList().map(([cc, n]) => [cc, `${flag(cc)}  ${n}`])], country, (v) => { country = v; });
    const save = async () => {
      const body = { username: username.value.trim(), displayName: display.value, location: location_.value, bio: bio.value, country };
      try {
        if (app.preview) { Object.assign(me, body); app.savePreviewUser(); }
        else { const r = await api('api/me/profile', { method: 'POST', body }); app.me = r.user; }
        app.renderTopbar();
        toast('Profile saved.');
      } catch (e) { toast(e.message, { kind: 'error' }); }
    };
    shell(
      h('div.section', {},
        h('h2.panel-title', { text: 'Profile' }),
        h('p.lede', { text: 'This is what other players see on your profile and next to the board.' }),
        h('div.row', { style: { gap: '16px', marginBottom: '16px' } }, av,
          h('div.stack', { style: { gap: '8px' } }, h('div.row', {}, button('Upload photo', () => fileInput.click(), { iconName: 'upload' }), me.avatar ? button('Remove', removeAvatar, { kind: 'ghost' }) : null),
            h('small.muted', { text: 'PNG, JPEG or WebP. Cropped to a square.' })), fileInput),
        h('div.stack', {},
          field('Username', username, 'Letters, numbers, _ and -. You can change it once a day.'),
          field('Display name', display),
          field('Country', countrySel),
          field('Location', location_),
          h('label.field', {}, h('span.row.between', {}, h('span.field-label', { text: 'About you' }), count), bio),
        ),
      ),
      h('div.sticky-actions', {}, button('Save profile', save, { kind: 'primary' })),
    );
  }

  // ---- board & pieces -------------------------------------------------------------------------

  function boardTab() {
    let draft = structuredClone(app.settings.theme);
    let draftId = app.settings.themeId;
    let t = null;
    const preview = () => {
      clearTimeout(t);
      t = setTimeout(() => { applyChrome(draft, draftId); app.stage.setTheme(draft); renderSets(); }, 110);
    };
    const changed = () => { draftId = 'custom'; preview(); renderPresets(); };
    cleanup = () => {
      clearTimeout(t);
      applyChrome(app.settings.theme, app.settings.themeId);
      app.stage.setTheme(app.settings.theme);
    };

    // 2D piece sets: drawn in the draft's piece colours on its squares; choosing one saves straight away.
    const setGrid = h('div.piece-sets');
    function renderSets() {
      const cur = app.settings.gameplay.pieceSet || 'outpost';
      const sq = (s) => (s.kind === 'image' ? '#888888' : s.color);
      const light = sq(draft.board.light);
      const dark = sq(draft.board.dark);
      mount(setGrid, PIECE_SETS.map((s) => {
        const strip = h('span.piece-set-strip', { 'aria-hidden': 'true' });
        ['k', 'q', 'r', 'b', 'n', 'p'].forEach((type, i) => {
          strip.append(h('span', { style: { background: i % 2 ? dark : light } }, pieceIconCanvas(type, i % 2 ? draft.pieces.black.color : draft.pieces.white.color, s.id, 80)));
        });
        const on = s.id === cur;
        return h(`button.preset.piece-set${on ? '.active' : ''}`, {
          type: 'button', 'aria-pressed': on ? 'true' : 'false',
          onClick: async () => {
            if (on) return;
            try {
              await app.saveSettings({ gameplay: { ...app.settings.gameplay, pieceSet: s.id } });
              preview(); // saving re-applies the saved board; put the unsaved draft back on screen
            } catch (e) { toast(e.message, { kind: 'error' }); }
          },
        }, strip,
        h('span.piece-set-name', {}, h('span.preset-name', { text: s.name }), s.id === PIECE_SETS[0].id ? h('span.set-default', { text: 'Default' }) : null),
        h('span.small.muted', { text: s.blurb }));
      }));
    }

    const presetGrid = h('div.theme-grid');
    function renderPresets() {
      mount(presetGrid, PRESETS.map((p) => h(`button.preset${p.id === draftId ? '.active' : ''}`, {
        type: 'button', 'aria-pressed': p.id === draftId ? 'true' : 'false',
        onClick: () => { draft = structuredClone(p.theme); draftId = p.id; renderPresets(); renderEditor(); preview(); },
      }, swatch(p.theme), h('span.preset-name', { text: p.name }))));
    }

    async function uploadBoardImage(file) {
      const blob = await processImage(file, { max: 1024, quality: 0.88 });
      if (app.preview) return blobToDataUrl(blob);
      const r = await api('api/me/board-image', { method: 'PUT', raw: blob });
      return r.url;
    }

    function imagePicker(current, onPick, onClear) {
      const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', style: { display: 'none' } });
      input.addEventListener('change', async () => {
        const f = input.files[0];
        input.value = '';
        if (!f) return;
        try { onPick(await uploadBoardImage(f)); } catch (e) { toast(e.message, { kind: 'error' }); }
      });
      const thumb = h('span.image-thumb');
      if (current) thumb.style.backgroundImage = `url("${current.replace(/"/g, '%22')}")`;
      return h('div.image-row', {}, thumb, button(current ? 'Replace image' : 'Upload image', () => input.click(), { iconName: 'image' }), current ? button('Remove', onClear, { kind: 'ghost' }) : null, input);
    }

    function colorInput(value, onInput, label) {
      const c = h('input', { type: 'color', value, 'aria-label': label, title: label });
      c.addEventListener('input', () => onInput(c.value));
      return c;
    }

    function surfaceGroup(title, spec, kinds, { allowImage = false, onChange }) {
      const g = h('div.editor-group', {}, h('h4', { text: title }));
      const draw = () => {
        mount(g, h('h4', { text: title }),
          h('div.color-row', {},
            select(kinds.map((k) => [k, KIND_LABEL[k]]), spec.kind, (v) => { spec.kind = v; if (v !== 'image') delete spec.image; onChange(); draw(); }),
            spec.kind === 'image' ? null : colorInput(spec.color, (v) => { spec.color = v; onChange(); }, `${title} main colour`),
            spec.kind === 'image' || spec.kind === 'solid' && !spec.color2 ? null : colorInput(spec.color2, (v) => { spec.color2 = v; onChange(); }, `${title} accent colour`),
          ),
          allowImage && spec.kind === 'image' ? imagePicker(spec.image, (url) => { spec.image = url; onChange(); draw(); }, () => { spec.kind = 'solid'; delete spec.image; onChange(); draw(); }) : null,
          spec.kind === 'image' || spec.kind === 'solid' ? null : h('label.field', {}, h('span.field-label', { text: 'Pattern scale' }), range(spec.scale ?? 1, 0.5, 2.5, 0.05, (v) => { spec.scale = v; onChange(); })),
        );
      };
      draw();
      return g;
    }

    function range(value, min, max, step, onInput) {
      const r = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
      r.addEventListener('input', () => onInput(+r.value));
      return r;
    }

    const editor = h('div.stack');
    function renderEditor() {
      const b = draft.board;
      const pc = draft.pieces;
      const fullImg = h('div.editor-group', {},
        h('h4', { text: 'Whole-board picture' }),
        h('p.small.muted', { style: { margin: 0 }, text: 'Stretch one image across all 64 squares. A light checker tint keeps the squares readable.' }),
        imagePicker(b.fullImage, (url) => { b.fullImage = url; b.fullImageChecker ??= 0.35; changed(); renderEditor(); }, () => { delete b.fullImage; delete b.fullImageChecker; changed(); renderEditor(); }),
        b.fullImage ? h('label.field', {}, h('span.field-label', { text: 'Checker tint' }), range(b.fullImageChecker ?? 0.35, 0, 1, 0.05, (v) => { b.fullImageChecker = v; changed(); })) : null,
      );
      mount(editor,
        b.fullImage ? null : surfaceGroup('Light squares', b.light, SQUARE_KINDS, { allowImage: true, onChange: changed }),
        b.fullImage ? null : surfaceGroup('Dark squares', b.dark, SQUARE_KINDS, { allowImage: true, onChange: changed }),
        fullImg,
        surfaceGroup('Frame', b.frame, SURFACE_KINDS, { onChange: changed }),
        h('div.editor-group', {},
          h('h4', { text: 'Finish' }),
          h('label.field', {}, h('span.field-label', { text: 'Gloss' }), range(b.gloss, 0, 1, 0.05, (v) => { b.gloss = v; changed(); })),
          h('div.color-row', {}, h('span.field-label', { style: { flex: 1 }, text: 'Coordinate colour' }), colorInput(b.coordColor, (v) => { b.coordColor = v; changed(); }, 'Coordinate colour')),
        ),
        pieceGroup('White pieces', pc.white),
        pieceGroup('Black pieces', pc.black),
        h('div.editor-group', {}, h('h4', { text: 'Scene' }),
          select(ENV_KINDS.map((k) => [k, ENV_LABEL[k]]), draft.env.kind, (v) => { draft.env.kind = v; changed(); }),
          h('p.small.muted', { style: { margin: 0 }, text: 'The scene also sets the colours of the panels around the board.' })),
      );
    }

    function pieceGroup(title, spec) {
      return h('div.editor-group', {}, h('h4', { text: title }),
        h('div.color-row', {},
          select(PIECE_KINDS.map((k) => [k, KIND_LABEL[k]]), spec.kind, (v) => { spec.kind = v; changed(); }),
          colorInput(spec.color, (v) => { spec.color = v; changed(); }, `${title} colour`),
          colorInput(spec.color2, (v) => { spec.color2 = v; changed(); }, `${title} accent`)),
        h('label.field', {}, h('span.field-label', { text: 'Gloss' }), range(spec.gloss, 0, 1, 0.05, (v) => { spec.gloss = v; changed(); })),
      );
    }

    const saveTheme = async () => {
      try {
        await app.saveSettings({ theme: draft, themeId: draftId });
        draft = structuredClone(app.settings.theme);
        draftId = app.settings.themeId;
        toast('Board saved. It follows you to any device you sign in on.');
      } catch (e) { toast(e.message, { kind: 'error' }); }
    };
    const shareCode = async () => {
      const code = btoa(unescape(encodeURIComponent(JSON.stringify(draft))));
      if (draft.board.fullImage || ['light', 'dark'].some((k) => draft.board[k].kind === 'image')) toast('Theme codes don’t include uploaded images.');
      if (await copyText(code)) toast('Theme code copied. Friends can paste it in their Board settings.');
    };
    const pasteCode = () => {
      const ta = h('textarea', { rows: '4', placeholder: 'Paste a theme code' });
      modal({
        title: 'Use a theme code',
        body: h('div.stack', {}, h('p', { text: 'Paste a code someone shared with you. You can still edit it before saving.' }), ta),
        actions: [['Cancel'], ['Use theme', () => {
          try {
            const parsed = JSON.parse(decodeURIComponent(escape(atob(ta.value.trim()))));
            draft = sanitizeTheme(parsed, { allowImage: () => false });
            draftId = 'custom';
            renderPresets(); renderEditor(); preview();
          } catch { toast("That code didn't work.", { kind: 'error' }); return false; }
          return true;
        }, 'primary']],
      });
    };

    renderPresets();
    renderEditor();
    renderSets();
    shell(
      h('div.section', {},
        h('h2.panel-title', { text: 'Board & pieces' }),
        h('p.lede', { text: 'Pick a set, then change anything: materials, colours, your own square images, the scene. The board updates as you go.' }),
        presetGrid),
      h('div.section', {}, h('h3.section-title', { text: '2D piece set' }),
        h('p.small.muted', { style: { margin: '0 0 10px' }, text: 'The pieces on the 2D board (press V in a game to switch views). They take their colours from your board above. Saves straight away.' }),
        setGrid),
      h('div.section', {}, h('h3.section-title', { text: 'Customise' }), editor,
        h('div.row', { style: { marginTop: '12px' } }, button('Copy theme code', shareCode, { kind: 'ghost', iconName: 'copy' }), button('Paste theme code', pasteCode, { kind: 'ghost' }))),
      h('div.sticky-actions', {}, button('Save board', saveTheme, { kind: 'primary' }), button('Revert', () => { draft = structuredClone(app.settings.theme); draftId = app.settings.themeId; renderPresets(); renderEditor(); preview(); }, { kind: 'ghost' })),
    );
  }

  // ---- gameplay -------------------------------------------------------------------------------

  function gameplayTab() {
    const g = { ...app.settings.gameplay };
    const set = async (k, v) => {
      g[k] = v;
      try { await app.saveSettings({ gameplay: g }); } catch (e) { toast(e.message, { kind: 'error' }); }
    };
    shell(
      h('div.section', {}, h('h2.panel-title', { text: 'Gameplay' }), h('p.lede', { text: 'Changes save straight away.' }),
        toggle(g.premove, (v) => set('premove', v), 'Premoves', 'Queue a move during your opponent’s turn. Right-click or tap an empty square to cancel.'),
        field('Promote to queen automatically', segmented([['never', 'Never'], ['premove', 'When premoving'], ['always', 'Always']], g.autoQueen, (v) => set('autoQueen', v), { name: 'aq' })),
        toggle(g.showLegal, (v) => set('showLegal', v), 'Show legal moves'),
        toggle(g.highlightLast, (v) => set('highlightLast', v), 'Highlight the last move'),
        toggle(g.coords, (v) => set('coords', v), 'Coordinates on the frame'),
        toggle(g.confirmResign, (v) => set('confirmResign', v), 'Confirm before resigning'),
        field('Piece animation', segmented([['none', 'Off'], ['fast', 'Fast'], ['normal', 'Normal'], ['slow', 'Slow']], g.animation, (v) => set('animation', v), { name: 'anim' })),
        field('Default view in games', segmented([['3d', '3D', 'cube'], ['top', '2D', 'top']], g.camera, (v) => set('camera', v), { name: 'cam' })),
      ),
      h('div.section', {}, h('h3.section-title', { text: 'Sound & chat' }),
        toggle(g.sound, (v) => { set('sound', v); if (v) setTimeout(() => sound.play('move'), 50); }, 'Board sounds'),
        h('label.field', {}, h('span.field-label', { text: 'Volume' }), (() => {
          const r = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(g.volume) });
          r.addEventListener('change', () => { set('volume', +r.value); sound.volume = +r.value; sound.play('move'); });
          return r;
        })()),
        toggle(g.chat, (v) => set('chat', v), 'Chat in games', 'On by default. You can still mute one opponent in a game.'),
      ),
      app.preview ? null : h('div.section', {}, h('h3.section-title', { text: 'Challenges' }),
        field('Who can challenge you', segmented([['everyone', 'Everyone'], ['friends', 'Friends'], ['nobody', 'Nobody']], g.challenges, (v) => set('challenges', v), { name: 'chl' })),
        h('p.small.muted', { style: { margin: '8px 0 0' }, text: 'Quick pairing and invite links work either way.' })),
    );
  }

  // ---- security -------------------------------------------------------------------------------

  function securityTab() {
    if (app.preview) return shell(serverOnly('Security'));
    const me = app.me;
    const twofa = h('div');
    const renderTwofa = () => {
      if (me.twoFactor) {
        const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '11', placeholder: 'Code from your app' });
        mount(twofa,
          h('div.row', { style: { marginBottom: '10px' } }, icon('shield'), h('strong', { text: 'Two-factor authentication is on' })),
          h('p.small.muted', { text: `${me.backupCodesLeft} backup codes left. Enter a current code to change anything.`, style: { margin: '0 0 10px' } }),
          h('div.stack', {}, code, h('div.row.wrap', {},
            button('New backup codes', async () => {
              try { const r = await api('api/2fa/backup-codes', { method: 'POST', body: { code: code.value.trim() } }); showCodes(r.backupCodes); me.backupCodesLeft = 10; renderTwofa(); } catch (e) { toast(e.message, { kind: 'error' }); }
            }),
            button('Turn off', async () => {
              try { await api('api/2fa/disable', { method: 'POST', body: { code: code.value.trim() } }); me.twoFactor = false; renderTwofa(); toast('Two-factor turned off.'); } catch (e) { toast(e.message, { kind: 'error' }); }
            }, { kind: 'danger' }))),
        );
      } else {
        mount(twofa,
          h('p', { style: { margin: '0 0 12px' }, text: 'Add a code from an authenticator app (1Password, Google Authenticator, Authy…) to every sign-in here, on top of your Google, Lichess or Chess.com login.' }),
          button('Set up two-factor', setup2fa, { kind: 'primary', iconName: 'shield' }));
      }
    };
    const showCodes = (codes) => modal({
      title: 'Save your backup codes',
      body: h('div.stack', {}, h('p', { text: 'Each code works once if you lose your phone. Store them somewhere safe; you won’t see them again.' }),
        h('div.codes', {}, codes.map((c) => h('span', { text: c })))),
      actions: [['Copy', async () => { await copyText(codes.join('\n')); toast('Codes copied.'); return false; }], ['I saved them', null, 'primary']],
      dismissable: false,
    });
    async function setup2fa() {
      let s;
      try { s = await api('api/2fa/setup', { method: 'POST' }); } catch (e) { toast(e.message, { kind: 'error' }); return; }
      const code = h('input.code-input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', placeholder: '000000' });
      modal({
        title: 'Set up two-factor',
        body: h('div.stack', {},
          h('p', { text: '1. Scan this with your authenticator app.' }),
          h('img.qr', { src: s.qr, alt: 'QR code for your authenticator app' }),
          h('details', {}, h('summary.small', { text: 'Can’t scan? Enter this key instead' }), h('p.secret', { text: s.secret })),
          h('p', { text: '2. Enter the 6-digit code it shows.' }),
          code),
        actions: [['Cancel'], ['Turn on', async () => {
          try {
            const r = await api('api/2fa/enable', { method: 'POST', body: { code: code.value.trim() } });
            me.twoFactor = true;
            me.backupCodesLeft = 10;
            renderTwofa();
            showCodes(r.backupCodes);
            loadSessions();
            return true;
          } catch (e) { toast(e.message, { kind: 'error' }); return false; }
        }, 'primary']],
      });
    }

    const sessions = h('div.list');
    async function loadSessions() {
      try {
        const r = await api('api/me/sessions');
        mount(sessions, r.sessions.map((s) => h('div.list-row', {},
          h('div.grow', {}, h('div.name', { text: `${describeUa(s.userAgent)}${s.current ? ' (this device)' : ''}` }),
            h('div.meta', { text: `Signed in with ${s.provider || 'unknown'}, active ${timeAgo(s.lastUsed)}` })),
          s.current ? null : button('Sign out', async () => { await api(`api/me/sessions/${s.id}`, { method: 'DELETE' }); loadSessions(); }, { kind: 'ghost' }))));
      } catch (e) { toast(e.message, { kind: 'error' }); }
    }

    const confirmName = h('input', { type: 'text', placeholder: me.username, autocomplete: 'off' });
    renderTwofa();
    loadSessions();
    shell(
      h('div.section', {}, h('h2.panel-title', { text: 'Security' }), twofa),
      h('div.section', {}, h('h3.section-title', {}, h('span', { text: 'Where you’re signed in' }),
        button('Sign out everywhere else', async () => { await api('api/me/sessions/revoke-others', { method: 'POST' }); loadSessions(); toast('Signed out of your other devices.'); }, { kind: 'ghost' })), sessions),
      h('div.section', {}, h('div.danger-zone.stack', {},
        h('strong', { text: 'Delete account' }),
        h('p.small.muted', { style: { margin: 0 }, text: 'Removes your profile, settings and sign-in links. Your opponents keep their copies of games you played, shown as “deleted”.' }),
        field(`Type ${me.username} to confirm`, confirmName),
        button('Delete my account', async () => {
          if (!(await confirmDialog('Delete your account?', 'This cannot be undone.', 'Delete', 'danger'))) return;
          try { await api('api/me', { method: 'DELETE', body: { confirm: confirmName.value } }); location.hash = '#/login'; location.reload(); } catch (e) { toast(e.message, { kind: 'error' }); }
        }, { kind: 'danger' }))),
    );
  }

  // ---- import & accounts ----------------------------------------------------------------------

  function connectionsTab() {
    if (app.preview) return shell(serverOnly('Import & accounts'));
    const me = app.me;
    const prov = app.config.providers;
    const linked = Object.fromEntries(me.identities.map((i) => [i.provider, i]));
    const err = query.get('error');
    if (query.get('linked')) setTimeout(() => toast(`${nice(query.get('linked'))} account linked.`), 0);
    if (query.get('imported')) setTimeout(() => toast('Lichess preferences imported: premove, auto-queen, coordinates and board.'), 0);

    const accountRow = (id, label) => {
      const l = linked[id];
      const enabled = prov[id];
      return h('div.list-row', {},
        h('span.pmark', { style: { width: '30px', height: '30px', borderRadius: '8px', display: 'grid', placeItems: 'center', fontWeight: 800, background: 'var(--field)', border: '1px solid var(--line)' }, text: { google: 'G', lichess: 'Li', chesscom: 'C' }[id] }),
        h('div.grow', {}, h('div.name', { text: label }), h('div.meta', { text: l ? (l.handle ? `Linked: ${l.handle}` : 'Linked') : enabled ? 'Not linked' : 'Not set up on this server' })),
        l ? button('Unlink', async () => {
          try { const r = await api(`api/me/identities/${id}`, { method: 'DELETE' }); app.me = r.user; connectionsTab(); } catch (e) { toast(e.message, { kind: 'error' }); }
        }, { kind: 'ghost' }) : enabled ? button('Link', () => { location.href = `auth/${id}?intent=link`; }) : null);
    };

    // chess.com public-profile import
    const ccName = h('input', { type: 'text', placeholder: 'Your chess.com username', autocomplete: 'off', spellcheck: 'false' });
    const ccOut = h('div');
    const lookup = async () => {
      const name = ccName.value.trim();
      if (!name) return ccName.focus();
      mount(ccOut, h('p.small.muted', { text: 'Looking up…' }));
      try {
        const r = await api('api/import/chesscom/preview', { method: 'POST', body: { username: name } });
        const p = r.profile;
        const pick = { avatar: Boolean(p.avatar), username: r.usernameFree && p.username !== me.username, country: Boolean(p.country), displayName: Boolean(p.name), location: Boolean(p.location) };
        const check = (k, label, available = true) => {
          const c = h('input', { type: 'checkbox' });
          c.checked = pick[k];
          c.disabled = !available;
          c.addEventListener('change', () => { pick[k] = c.checked; });
          return h('label', {}, c, h('span', { text: label }));
        };
        mount(ccOut,
          h('div.preview-card', { style: { margin: '12px 0' } },
            avatar({ username: p.username }, 48),
            h('div', {}, h('div', { style: { fontWeight: 680 } }, p.title ? `${p.title} ` : '', p.username), h('div.small.muted', { text: [p.name, p.country ? `${flag(p.country)} ${p.country}` : '', p.location].filter(Boolean).join(', ') || 'Public profile found' }))),
          h('div.checks', {},
            check('avatar', p.avatar ? 'Profile picture' : 'Profile picture (none set)', Boolean(p.avatar)),
            check('username', r.usernameFree ? `Username “${p.username}”` : `Username “${p.username}” (taken here)`, r.usernameFree),
            check('country', p.country ? `Country ${flag(p.country)}` : 'Country (not set)', Boolean(p.country)),
            check('displayName', p.name ? `Name “${p.name}”` : 'Name (not set)', Boolean(p.name)),
            check('location', p.location ? `Location “${p.location}”` : 'Location (not set)', Boolean(p.location))),
          h('div.row', { style: { marginTop: '12px' } }, button('Import selected', async () => {
            try {
              const res = await api('api/import/chesscom/apply', { method: 'POST', body: { username: p.username, fields: pick } });
              app.me = res.user;
              app.renderTopbar();
              toast('Imported from chess.com.');
              connectionsTab();
            } catch (e) { toast(e.message, { kind: 'error' }); }
          }, { kind: 'primary' })),
        );
      } catch (e) { mount(ccOut, h('div.error-box', { text: e.message, style: { marginTop: '10px' } })); }
    };
    ccName.addEventListener('keydown', (e) => { if (e.key === 'Enter') lookup(); });

    shell(
      h('div.section', {},
        h('h2.panel-title', { text: 'Import from chess.com' }),
        h('p.lede', { text: 'Copy your public chess.com profile: picture, username, country, name and location.' }),
        err ? h('div.error-box', { role: 'alert', text: err, style: { marginBottom: '12px' } }) : null,
        h('div.row', {}, ccName, button('Look up', lookup)),
        ccOut,
        h('p.small.muted', { style: { margin: '12px 0 0' }, text: 'Chess.com keeps board themes and premove settings private, so they can’t be copied. Pick a matching set in Board & pieces; Classic Green and Classic Brown match chess.com’s most common boards. Their public data can be up to 12 hours old.' }),
      ),
      h('div.section', {},
        h('h3.section-title', { text: 'Import from Lichess' }),
        h('p.small', { style: { margin: '0 0 12px' }, text: 'Lichess shares your preferences with apps you approve: premoves, auto-queen, coordinates, animation speed and your board (2D or 3D). We read them once and revoke access straight away.' }),
        prov.lichess ? button('Import Lichess preferences', () => { location.href = 'auth/lichess?intent=import'; }, { kind: 'primary' }) : h('p.small.muted', { text: 'Lichess sign-in is turned off on this server.' }),
      ),
      h('div.section', {},
        h('h3.section-title', { text: 'Sign-in accounts' }),
        h('p.small.muted', { style: { margin: '0 0 6px' }, text: 'Link more than one so you can always get in. Lichess and Chess.com links show as verified on your profile.' }),
        h('div.list', {}, accountRow('google', 'Google'), accountRow('lichess', 'Lichess'), accountRow('chesscom', 'Chess.com')),
      ),
    );
  }

  return {
    mount() {
      app.idleBoard();
      ({ profile: profileTab, board: boardTab, gameplay: gameplayTab, security: securityTab, connections: connectionsTab })[tab]();
    },
    unmount() { cleanup?.(); },
  };
}

function nice(p) { return { google: 'Google', lichess: 'Lichess', chesscom: 'Chess.com' }[p] || p; }

function describeUa(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}
