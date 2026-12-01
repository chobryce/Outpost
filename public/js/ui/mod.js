// Staff tools: the moderation panel, the appeals queue, the appeal page for banned players,
// warning pop-ups and mute appeals. The server checks every permission; this only hides
// buttons people can't use.
import { api } from '../net.js';
import { h, mount, button, field, select, modal, toast, confirmDialog, icon, avatar, nameTag, timeAgo, isSetDate } from './dom.js';
import {
  SPEEDS, SPEED_LABEL, RANKS, TITLES, RATING_MIN, RATING_MAX, BAN_CATEGORIES, LIMITS,
  LIFT_REASONS, REPORT_CATEGORIES, REPORT_OUTCOMES, GRANTABLE_PERMS,
} from '../shared/constants.js';

const PERMANENT_LABEL = 'permanently';

export function fmtUntil(until, permanent) {
  if (permanent) return PERMANENT_LABEL;
  return `until ${new Date(until).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
}

const pad = (n) => String(n).padStart(2, '0');
const localInput = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dateInput = (ts) => {
  if (isSetDate(ts)) return new Date(ts).toISOString().slice(0, 10);
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const ACTION_LABEL = {
  edit: 'edited', warn: 'warned', mute: 'muted', unmute: 'unmuted', ban: 'banned', unban: 'unbanned',
  'unban-request': 'asked to unban', 'unban-request-denied': 'denied an unban request', 'perm-grant': 'granted', 'perm-revoke': 'removed',
  'report-closed': 'closed a report about them:',
  'appeal-accepted': 'accepted an appeal', 'appeal-reduced': 'reduced on appeal', 'appeal-denied': 'denied an appeal', 'appeal-escalated': 'escalated an appeal',
};

function describeDetail(d) {
  if (!d) return '';
  const bits = [];
  for (const [k, v] of Object.entries(d)) {
    if (v === '' || v == null || k === 'auto' || k === 'kind') continue;
    if (k === 'until') bits.push(v === 'permanent' ? 'permanently' : `until ${new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`);
    else if (k === 'newUntil') bits.push(`now ends ${new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`);
    else if (SPEEDS.includes(k)) bits.push(`${SPEED_LABEL[k]} ${v}`);
    else bits.push(`${k} ${typeof v === 'string' ? `“${v}”` : v}`);
  }
  if (d.auto) bits.push('(automated review)');
  return bits.join(', ');
}

/** A "how long" picker: presets plus an exact end date and time. */
function durationPicker(choices) {
  const opts = choices.map(([m, l]) => [m === null ? 'permanent' : String(m), l]).concat([['custom', 'Pick an end date…']]);
  let value = opts[0][0];
  const custom = h('input', { type: 'datetime-local', value: localInput(Date.now() + 86_400_000), min: localInput(Date.now() + 120_000), hidden: true, 'aria-label': 'Ends' });
  const sel = select(opts, value, (v) => { value = v; custom.hidden = v !== 'custom'; });
  return {
    el: h('div.row.wrap', {}, sel, custom),
    body() {
      if (value === 'custom') {
        const t = Date.parse(custom.value);
        if (!Number.isFinite(t)) throw new Error('Pick an end date and time.');
        return { until: t };
      }
      return { minutes: value === 'permanent' ? null : Number(value) };
    },
  };
}

/**
 * Lift a ban or mute early (or, for helpers without the permission, ask an admin to).
 * The player gets an automated message with the reason and the note.
 */
export function liftDialog(username, { kind = 'ban', request = false, onDone } = {}) {
  let reason = 'appeal';
  const sel = select(Object.entries(LIFT_REASONS), reason, (v) => { reason = v; });
  const note = h('input', { type: 'text', maxlength: String(LIMITS.modReason), placeholder: 'Note to the player (optional)' });
  const what = kind === 'ban' ? 'unban' : 'unmute';
  modal({
    title: request ? `Ask to unban ${username}` : `${what === 'unban' ? 'Unban' : 'Unmute'} ${username}`,
    body: h('div', { style: { display: 'grid', gap: '10px' } },
      request ? h('p.small.muted', { text: "Helpers need an admin or the owner to approve unbans. They'll get your request in their Staff page." }) : null,
      field('Reason', sel),
      field('Note', note),
      h('p.small.muted', { text: `${username} gets an automatic message with the reason${request ? ' once it is approved' : ''}.` })),
    actions: [['Cancel'], [request ? 'Send request' : what === 'unban' ? 'Unban' : 'Unmute', () => {
      const path = request ? 'unban-request' : what;
      api(`api/mod/users/${encodeURIComponent(username)}/${path}`, { method: 'POST', body: { reason, note: note.value } })
        .then((st) => { toast(request ? 'Request sent.' : `${what === 'unban' ? 'Unbanned' : 'Unmuted'}. They've been told why.`); onDone?.(st); })
        .catch((e) => toast(e.message, { kind: 'error' }));
    }, 'primary']],
  });
}

/** Report a player. Anyone can report anyone; `gameId` attaches the game and its chat. */
export function reportDialog(username, { gameId = null } = {}) {
  let category = 'abuse';
  const sel = select(Object.entries(REPORT_CATEGORIES), category, (v) => { category = v; });
  const details = h('textarea', { rows: '4', maxlength: '1000', placeholder: 'What happened? Moves, messages or anything staff should look at.' });
  modal({
    title: `Report ${username}`,
    body: h('div', { style: { display: 'grid', gap: '10px' } },
      field('What for', sel),
      field('Details', details),
      h('p.small.muted', { text: gameId ? 'This game and its chat are attached so staff can check them.' : 'Reports go to staff. They never see who else reported, and the player is not told who reported them.' })),
    actions: [['Cancel'], ['Send report', () => {
      api(`api/reports/${encodeURIComponent(username)}`, { method: 'POST', body: { category, details: details.value, gameId } })
        .then(() => toast("Report sent. You'll get a message in your Inbox when staff close it."))
        .catch((e) => toast(e.message, { kind: 'error' }));
    }, 'primary']],
  });
}

export function messageOwnerDialog() {
  const text = h('textarea', { rows: '4', maxlength: '1000', placeholder: 'What should the owner know or change?' });
  modal({
    title: 'Message the owner',
    body: h('div', { style: { display: 'grid', gap: '10px' } }, h('p.small.muted', { text: 'Goes straight to the owner\'s Inbox.' }), text),
    actions: [['Cancel'], ['Send', () => {
      api('api/staff/message-owner', { method: 'POST', body: { text: text.value } })
        .then(() => toast('Sent to the owner.'))
        .catch((e) => toast(e.message, { kind: 'error' }));
    }, 'primary']],
  });
}

/** Shown to staff on the owner's profile and in place of the moderation panel. */
export function ownerShield() {
  return h('div.owner-shield', { role: 'note' },
    icon('shield', 22),
    h('div', {},
      h('div', {}, h('b', { text: 'Protected account' })),
      h('div.small', { text: "This is the owner's account. Its rank, title, ratings and record can only be changed by the owner, and it can't be warned, muted or banned. If something looks wrong, message the owner." }),
      h('div', { style: { marginTop: '8px' } }, button('Message the owner', () => messageOwnerDialog(), { iconName: 'send' }))));
}

/** The moderation panel for one player. Opens as a dialog from profiles and games. */
export async function modDialog(app, username, { onChange } = {}) {
  let st;
  try { st = await api(`api/mod/users/${encodeURIComponent(username)}`); } catch (e) { toast(e.message, { kind: 'error' }); return; }
  if (st.locked) {
    return modal({ title: st.user.username, body: h('div.mod-grid', {}, h('div.row', {}, avatar(st.user, 44), h('div', { style: { fontWeight: 720, fontSize: '17px' } }, nameTag(st.user, { link: false }))), ownerShield()), actions: [['Close']] });
  }
  const body = h('div.mod-grid');
  const m = modal({ title: `Moderate ${st.user.username}`, body, wide: true, actions: [['Close']] });
  const after = (fresh) => { if (fresh?.user) st = fresh; render(); onChange?.(); };

  const call = async (path, payload, done) => {
    try {
      st = await api(`api/mod/users/${encodeURIComponent(st.user.username)}/${path}`, { method: 'POST', body: payload });
      if (done) toast(done);
      render();
      onChange?.();
    } catch (e) { toast(e.message, { kind: 'error' }); }
  };

  function editCard() {
    const u = st.user;
    const rank = select([['', 'No rank'], ...st.can.assignableRanks.map((r) => [r, RANKS[r].label])], u.role || '', () => {});
    const title = h('input', { type: 'text', value: u.title || '', maxlength: '6', placeholder: 'GM, IM, GOAT…', spellcheck: 'false', autocomplete: 'off', style: { textTransform: 'uppercase' } });
    const ratings = Object.fromEntries(SPEEDS.map((s) => [s, h('input', { type: 'number', min: String(RATING_MIN), max: String(RATING_MAX), step: '1', value: String(u.ratings?.[s]?.r ?? 1500), 'aria-label': `${SPEED_LABEL[s]} rating` })]));
    const st0 = u.stats || { w: 0, l: 0, d: 0 };
    const record = Object.fromEntries([['w', 'Won'], ['l', 'Lost'], ['d', 'Drawn']].map(([k, l]) => [k, h('input', { type: 'number', min: '0', max: '100000', step: '1', value: String(st0[k] ?? 0), 'aria-label': `Games ${l.toLowerCase()}` })]));
    const recordTotal = h('span', {});
    const speedTotal = () => SPEEDS.reduce((t, s) => t + (Number(games[s].value) || 0), 0);
    const showTotal = () => {
      const t = ['w', 'l', 'd'].reduce((n, k) => n + (Number(record[k].value) || 0), 0);
      recordTotal.textContent = `${t.toLocaleString()} games in total. Your speeds add up to ${speedTotal().toLocaleString()}.`;
    };
    for (const k of ['w', 'l', 'd']) record[k].addEventListener('input', showTotal);
    const games = Object.fromEntries(SPEEDS.map((s) => [s, h('input', { type: 'number', min: '0', max: '100000', step: '1', value: String(u.ratings?.[s]?.n ?? 0), 'aria-label': `${SPEED_LABEL[s]} games played` })]));
    for (const s of SPEEDS) games[s].addEventListener('input', showTotal);
    showTotal();
    const joined = h('input', { type: 'date', value: dateInput(u.createdAt), min: '1970-01-01', max: dateInput(Date.now()) });
    const titleHelp = Object.entries(TITLES).map(([t, x]) => `${t} ${x.min}+`).join(' · ');
    return h('section.mod-card', {},
      h('h3', {}, icon('edit', 16), 'Rank, title, ratings and join date'),
      h('div.row.wrap', { style: { alignItems: 'flex-end' } },
        field('Rank', rank, u.owner ? 'The Owner badge always shows first.' : null),
        field('Title', title, `Official titles need a best rating of: ${titleHelp}. Anything else is a custom title.`)),
      h('div.small', { style: { fontWeight: 640, marginTop: '12px' }, text: 'Ratings' }),
      h('div.mod-ratings', { style: { marginTop: '4px' } }, SPEEDS.map((s) => field(SPEED_LABEL[s], ratings[s]))),
      h('div.small', { style: { fontWeight: 640, marginTop: '10px' }, text: 'Games played' }),
      h('div.mod-ratings', { style: { marginTop: '4px' } }, SPEEDS.map((s) => field(SPEED_LABEL[s], games[s]))),
      h('p.small.muted', { style: { margin: '4px 0 0' }, text: '10 or more games marks a rating as settled (no ?).' }),
      h('div.small', { style: { fontWeight: 640, marginTop: '10px' }, text: 'Overall record' }),
      h('div.mod-ratings.mod-record', { style: { marginTop: '4px' } }, field('Won', record.w), field('Lost', record.l), field('Drawn', record.d)),
      h('p.small.muted', { style: { margin: '4px 0 0' } }, recordTotal),
      h('div.row.wrap', { style: { marginTop: '10px', alignItems: 'flex-end' } },
        field('Joined', joined),
        h('div', { style: { flex: 1 } }),
        button('Save changes', () => call('edit', {
          role: rank.value,
          title: title.value.trim(),
          ratings: Object.fromEntries(SPEEDS.map((s) => [s, Number(ratings[s].value)])),
          games: Object.fromEntries(SPEEDS.map((s) => [s, Number(games[s].value)])),
          stats: { w: Number(record.w.value), l: Number(record.l.value), d: Number(record.d.value) },
          ...(joined.value !== dateInput(u.createdAt) ? { joined: joined.value } : {}),
          ...(title.value.trim().toUpperCase() === (u.title || '') ? { title: undefined } : {}),
        }, 'Saved.'), { kind: 'primary', iconName: 'check' })),
    );
  }

  function warnCard() {
    const reason = h('textarea', { rows: '2', maxlength: String(LIMITS.modReason), placeholder: 'What they did and what to stop doing' });
    return h('section.mod-card', {},
      h('h3', {}, icon('warn', 16), 'Warn'),
      reason,
      h('div.row', { style: { marginTop: '8px', justifyContent: 'flex-end' } },
        button('Send warning', () => { if (!reason.value.trim()) return toast('Write the warning first.', { kind: 'error' }); call('warn', { reason: reason.value }, 'Warning sent.'); }, { iconName: 'warn' })));
  }

  function muteCard() {
    if (st.muted) {
      return h('section.mod-card', {},
        h('h3', {}, icon('mute', 16), 'Muted'),
        h('p', { text: `Can't chat ${fmtUntil(st.muted.until, st.muted.permanent)}.${st.muted.reason ? ` Reason: ${st.muted.reason}` : ''}` }),
        h('div.row', { style: { justifyContent: 'flex-end' } }, button('Unmute…', () => liftDialog(st.user.username, { kind: 'mute', onDone: after }))));
    }
    const dur = durationPicker(st.can.muteChoices);
    const reason = h('input', { type: 'text', maxlength: String(LIMITS.modReason), placeholder: 'Reason (they see this)' });
    return h('section.mod-card', {},
      h('h3', {}, icon('mute', 16), 'Mute chat'),
      h('div.row.wrap', {}, dur.el, reason),
      h('div.row', { style: { marginTop: '8px', justifyContent: 'flex-end' } },
        button('Mute', () => { try { call('mute', { ...dur.body(), reason: reason.value }, 'Muted.'); } catch (e) { toast(e.message, { kind: 'error' }); } }, { iconName: 'mute' })));
  }

  function banCard() {
    if (st.banned) {
      return h('section.mod-card', {},
        h('h3', {}, icon('ban', 16), 'Banned'),
        h('p', { text: `Banned ${fmtUntil(st.banned.until, st.banned.permanent)} for ${BAN_CATEGORIES[st.banned.category]?.label.toLowerCase() || 'breaking the rules'}.${st.banned.reason ? ` Staff note: ${st.banned.reason}` : ''}` }),
        h('div.row', { style: { justifyContent: 'flex-end' } },
          st.can.unban ? button('Unban…', () => liftDialog(st.user.username, { kind: 'ban', onDone: after }), { kind: 'primary' })
            : st.pendingRequest ? h('span.small.muted', { text: 'An unban request is waiting for an admin.' })
              : st.can.requestUnban ? button('Ask an admin to unban…', () => liftDialog(st.user.username, { kind: 'ban', request: true, onDone: after })) : null));
    }
    const cats = Object.entries(BAN_CATEGORIES).map(([k, v]) => [k, v.label]);
    let category = cats[0][0];
    const cat = select(cats, category, (v) => { category = v; });
    const dur = durationPicker(st.can.banChoices);
    const reason = h('input', { type: 'text', maxlength: String(LIMITS.modReason), placeholder: 'Staff note (only staff and the player see it)' });
    return h('section.mod-card', {},
      h('h3', {}, icon('ban', 16), 'Ban'),
      h('div.row.wrap', {}, field('Reason', cat), field('Length', dur.el)),
      h('div', { style: { marginTop: '8px' } }, reason),
      h('p.small.muted', { text: 'Their profile stays up with “Banned” and the reason above. A game in progress counts as a resignation.' }),
      h('div.row', { style: { justifyContent: 'flex-end' } },
        button('Ban player', async () => {
          let len;
          try { len = dur.body(); } catch (e) { return toast(e.message, { kind: 'error' }); }
          if (await confirmDialog(`Ban ${st.user.username}?`, `${BAN_CATEGORIES[category].label}. They'll be signed out everywhere and can appeal.`, 'Ban', 'danger')) {
            call('ban', { ...len, category, reason: reason.value }, 'Banned.');
          }
        }, { kind: 'danger', iconName: 'ban' })));
  }

  function permCard() {
    const have = new Set(st.user.perms || []);
    return h('section.mod-card', {},
      h('h3', {}, icon('key', 16), 'Helper permissions'),
      Object.entries(st.can.grantable).map(([p, label]) => h('label.row', { style: { gap: '10px', cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: have.has(p), onChange: (e) => call('perm', { perm: p, on: e.target.checked }, e.target.checked ? 'Permission granted.' : 'Permission removed.') }),
        h('span', { text: label }))),
      h('p.small.muted', { text: 'Without it, this helper can still ask you to approve an unban.' }));
  }

  function historyCard() {
    return h('section.mod-card', {},
      h('h3', {}, icon('inbox', 16), 'History'),
      st.warnings.length ? h('div', {}, h('div.small', { style: { fontWeight: 640, marginBottom: '4px' }, text: `${st.warnings.length} warning${st.warnings.length === 1 ? '' : 's'}` })) : null,
      st.log.length
        ? h('div.mod-log', {}, st.log.map((l) => h('div', {}, h('b', { text: l.by || 'system' }), ` ${ACTION_LABEL[l.action] || l.action} `, describeDetail(l.detail), h('span', { text: ` · ${timeAgo(l.at)}` }))))
        : h('p.small.muted', { text: 'Nothing yet.' }));
  }

  function render() {
    const u = st.user;
    const can = st.can;
    mount(body,
      h('div.row', {}, avatar(u, 44), h('div', {},
        h('div', { style: { fontWeight: 720, fontSize: '17px' } }, nameTag(u, { link: false })),
        h('div.mod-status', {},
          st.banned ? h('span.status-pill.status-denied', { text: 'Banned' }) : null,
          st.muted ? h('span.status-pill.status-reduced', { text: 'Muted' }) : null,
          !st.banned && !st.muted ? h('span.status-pill', { text: 'In good standing' }) : null))),
      can.edit ? editCard() : null,
      can.warn ? warnCard() : null,
      can.mute ? muteCard() : null,
      can.ban || ((can.unban || can.requestUnban) && st.banned) ? banCard() : null,
      can.grant ? permCard() : null,
      !can.edit && !can.warn && !can.mute && !can.ban ? h('p.muted', { text: 'You can see this player\'s record but not act on it: they rank the same as you or higher.' }) : null,
      historyCard(),
    );
  }
  render();
  return m;
}

// ---- warnings shown to the player -------------------------------------------------------------

export function showWarnings(app, warnings) {
  if (!warnings?.length || document.querySelector('.warning-modal')) return;
  modal({
    title: warnings.length > 1 ? `You have ${warnings.length} warnings` : 'You have a warning',
    className: 'warning-modal',
    dismissable: false,
    body: h('div', { style: { display: 'grid', gap: '10px' } },
      h('p', { text: 'A staff member flagged something you did. Repeat problems can lead to a mute or a ban.' }),
      warnings.map((w) => h('div.warn-reason', { text: w.reason }))),
    actions: [['I understand', () => {
      api('api/me/warnings/ack', { method: 'POST' }).catch(() => {});
      if (app.me) app.me.warnings = [];
    }, 'primary']],
  });
}

// ---- mute appeals (signed-in players) ---------------------------------------------------------

export async function muteAppealDialog() {
  let st;
  try { st = await api('api/me/appeal'); } catch (e) { toast(e.message, { kind: 'error' }); return; }
  const text = h('textarea', { rows: '5', maxlength: '1500', placeholder: 'Explain what happened and why the mute should be lifted or shortened.' });
  const p = st.punishment;
  modal({
    title: 'Appeal your mute',
    body: h('div', { style: { display: 'grid', gap: '10px' } },
      p ? h('p', { text: `You're muted ${fmtUntil(p.until, p.permanent)}.${p.reason ? ` Reason: ${p.reason}` : ''}` }) : h('p', { text: "You're not muted." }),
      appealStatus(st.appeal),
      st.canAppeal ? text : null,
      !st.canAppeal && st.retryIn ? h('p.small.muted', { text: `You can appeal again in about ${Math.ceil(st.retryIn / 3600_000)} hours.` }) : null),
    actions: st.canAppeal
      ? [['Cancel'], ['Send appeal', () => {
        api('api/me/appeal', { method: 'POST', body: { message: text.value } })
          .then(() => toast('Appeal sent. Staff will review it.'))
          .catch((e) => toast(e.message, { kind: 'error' }));
      }, 'primary']]
      : [['Close']],
  });
}

const STATUS_TEXT = { open: 'Waiting for review', accepted: 'Accepted: lifted', reduced: 'Accepted: shortened', denied: 'Denied' };

function appealStatus(a) {
  if (!a) return null;
  return h('div.appeal-card', {},
    h('div.row.between', {}, h('b', { text: 'Your last appeal' }), h(`span.status-pill.status-${a.status}`, { text: STATUS_TEXT[a.status] || a.status })),
    h('blockquote', { text: a.message }),
    a.reply ? h('div', {}, h('div.small.muted', { text: a.auto ? 'Automated review' : 'Staff reply' }), h('div', { text: a.reply })) : null,
    a.status === 'open' && a.escalated ? h('div.small.muted', { text: 'Handed to a staff member for a personal review.' }) : null);
}

// ---- appeal page for banned players (#/appeal/<pass>) -----------------------------------------

export function appealView(app, params) {
  return {
    mount() {
      app.idleBoard();
      mount(app.panel, h('div.section', {}, h('p.muted', { text: 'Loading…' })));
      this.load();
    },
    unmount() { app.stopIdle(); },
    async load() {
      let st;
      try { st = await api(`api/appeal/pass/${encodeURIComponent(params.token || '')}`); } catch (e) {
        mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: 'Appeal link expired' }), h('p.lede', { text: e.message }), button('Back to sign-in', () => { location.hash = '#/login'; }, { kind: 'primary' })));
        app.layout();
        return;
      }
      const p = st.punishment;
      const text = h('textarea', { rows: '7', maxlength: '1500', placeholder: 'Explain what happened and why the ban should be lifted. Be specific: a short "sorry" is usually denied.' });
      const send = async () => {
        try {
          await api(`api/appeal/pass/${encodeURIComponent(params.token)}`, { method: 'POST', body: { message: text.value } });
          toast('Appeal sent.');
          this.load();
        } catch (e) { toast(e.message, { kind: 'error' }); }
      };
      mount(app.panel,
        h('div.section', {},
          h('h2.panel-title', { text: p ? `${st.username} is banned` : `${st.username} is no longer banned` }),
          p ? h('div.ban-banner', {}, icon('ban', 20), h('div', {},
            h('div', {}, h('b', { text: 'Banned' }), ` ${fmtUntil(p.until, p.permanent)}${p.category ? ` for ${p.category.toLowerCase()}` : ''}.`),
            p.reason ? h('div.small', { text: `Note from staff: ${p.reason}` }) : null)) : h('p.lede', { text: 'You can sign in again.' }),
        ),
        h('div.section', {},
          appealStatus(st.appeal),
          st.canAppeal ? h('div', { style: { display: 'grid', gap: '10px', marginTop: st.appeal ? '14px' : 0 } },
            h('h3.section-title', { text: 'Appeal this ban' }),
            h('p.small.muted', { text: 'An admin or the owner reads every appeal. They can also send it to automated review, which follows published rules: first offences with half the time served are lifted, other first offences are halved, repeat offences and permanent bans go to a person.' }),
            text,
            h('div.row', { style: { justifyContent: 'flex-end' } }, button('Send appeal', send, { kind: 'primary', iconName: 'send' })))
            : st.retryIn ? h('p.small.muted', { text: `You can appeal again in about ${Math.ceil(st.retryIn / 3600_000)} hours.` }) : null,
          h('p.small.muted', { style: { marginTop: '14px' }, text: 'This page works for two hours. To come back later, try signing in again and you\'ll land here.' }),
          !p ? button('Sign in', () => { location.hash = '#/login'; }, { kind: 'primary' }) : null,
        ),
      );
      app.layout();
    },
  };
}

// ---- staff page (#/staff/reports | appeals | requests) ----------------------------------------------

export function staffView(app, params) {
  let tab = ['reports', 'appeals', 'requests'].includes(params.tab) ? params.tab : 'reports';
  let closed = false;
  let data = null;
  const level = () => app.me?.modLevel || 0;
  return {
    mount() { app.idleBoard(); this.load(); },
    unmount() { app.stopIdle(); },
    onStaffNew(kind) { if (kind === tab.replace(/s$/, '') && !closed) this.load(); },
    go(t) { tab = t; closed = false; location.replace(`#/staff/${t}`); },
    async load() {
      const url = {
        reports: `api/staff/reports${closed ? '?status=closed' : ''}`,
        appeals: `api/mod/appeals${closed ? '?status=decided' : ''}`,
        requests: `api/staff/requests${closed ? '?status=decided' : ''}`,
      }[tab];
      try {
        data = await api(url);
        app.refreshStaffCounts?.();
      } catch (e) {
        mount(app.panel, h('div.section', {}, h('h2.panel-title', { text: 'Staff' }), h('p.lede', { text: e.message })));
        app.layout();
        return;
      }
      this.render();
    },
    async post(url, body, done) {
      try { await api(url, { method: 'POST', body }); if (done) toast(done); this.load(); } catch (e) { toast(e.message, { kind: 'error' }); }
    },

    reportCard(r) {
      let outcome = 'actioned';
      const sel = select(Object.entries(REPORT_OUTCOMES).map(([k, v]) => [k, v.label]), outcome, (v) => { outcome = v; });
      const note = h('input', { type: 'text', maxlength: '300', placeholder: 'Note to the reporter (optional)' });
      return h('div.appeal-card', {},
        h('div.row.between', {},
          h('div.row', {}, avatar(r.user, 32), h('div', {},
            h('div', { style: { fontWeight: 680 } }, nameTag(r.user)),
            h('div.meta', { text: `${r.category}${r.openAboutUser > 1 ? ` · ${r.openAboutUser} open reports about them` : ''}` }))),
          h(`span.status-pill.status-${r.status === 'open' ? 'open' : r.status === 'actioned' ? 'accepted' : 'denied'}`, { text: r.status === 'open' ? 'Open' : r.outcome })),
        h('blockquote', { text: r.details }),
        r.evidence?.length ? h('details', {}, h('summary.small', { text: `Game chat (${r.evidence.length} lines)` }),
          h('div.mod-log', { style: { marginTop: '6px' } }, r.evidence.map((l) => h('div', {}, h('b', { text: l.u }), ` ${l.text}`)))) : null,
        h('div.meta', {},
          `Reported by ${r.reporter?.username || 'a deleted account'} · ${timeAgo(r.createdAt)}`,
          r.gameId ? h('span', {}, ' · ', h('a', { href: `#/game/${r.gameId}`, text: 'open the game' })) : null,
          r.handledBy ? ` · closed by ${r.handledBy} ${timeAgo(r.handledAt)}` : ''),
        r.note ? h('div.small', { text: `Note: ${r.note}` }) : null,
        r.selfReport ? h('div.small.muted', { text: "This report is about you. As the owner you're the only one who sees it." }) : null,
        r.status === 'open' ? h('div', { style: { display: 'grid', gap: '8px' } },
          h('div.row.wrap', {}, sel, note),
          h('div.row.wrap', { style: { justifyContent: 'flex-end' } },
            r.selfReport ? null : button(`Moderate ${r.user.username}`, () => modDialog(app, r.user.username, { onChange: () => this.load() }), { kind: 'ghost', iconName: 'shield' }),
            button('Close report', () => this.post(`api/staff/reports/${r.id}/resolve`, { outcome, note: note.value }, 'Report closed. The reporter has been told.'), { kind: 'primary', iconName: 'check' }))) : null,
      );
    },

    appealCard(a) {
      const reply = h('input', { type: 'text', maxlength: '500', placeholder: 'Reply to the player (optional)' });
      const p = a.punishment;
      return h('div.appeal-card', {},
        h('div.row.between', {},
          h('div.row', {}, avatar(a.user, 32), h('div', {},
            h('div', { style: { fontWeight: 680 } }, nameTag(a.user)),
            h('div.meta', { text: `${a.kind === 'ban' ? 'Ban' : 'Mute'}${p.category ? ` (${p.category})` : ''} ${fmtUntil(p.until, p.permanent)}${p.reason ? ` · “${p.reason}”` : ''}` }))),
          h(`span.status-pill.status-${a.status}`, { text: a.escalated && a.status === 'open' ? 'Needs a person' : STATUS_TEXT[a.status] })),
        h('blockquote', { text: a.message }),
        h('div.meta', { text: `Sent ${timeAgo(a.createdAt)}${a.decidedBy ? ` · decided by ${a.auto ? 'automated review for ' : ''}${a.decidedBy} ${timeAgo(a.decidedAt)}` : ''}${p.stillActive || a.status !== 'open' ? '' : ' · the punishment has already changed since'}` }),
        a.reply ? h('div.small', { text: `Reply: ${a.reply}` }) : null,
        a.status === 'open' && a.canHandle ? h('div', { style: { display: 'grid', gap: '8px' } },
          reply,
          h('div.row.wrap', { style: { justifyContent: 'flex-end' } },
            button('Push to automated support', async () => {
              if (!(await confirmDialog('Send to automated review?', 'It applies the published rules and decides straight away. Permanent punishments come back to you.', 'Send'))) return;
              try {
                const r = await api(`api/mod/appeals/${a.id}/auto`, { method: 'POST', body: {} });
                toast(r.result.escalated ? 'Automated review handed it back to you: permanent punishments need a person.' : `Automated review: ${STATUS_TEXT[r.result.status].toLowerCase()}.`);
                this.load();
              } catch (e) { toast(e.message, { kind: 'error' }); }
            }, { kind: 'ghost', iconName: 'refresh' }),
            button('Deny', () => this.post(`api/mod/appeals/${a.id}/decide`, { decision: 'deny', reply: reply.value }, 'Appeal denied.'), { iconName: 'x' }),
            button('Accept and lift', () => this.post(`api/mod/appeals/${a.id}/decide`, { decision: 'accept', reply: reply.value }, 'Appeal accepted.'), { kind: 'primary', iconName: 'check' }))) : null,
      );
    },

    requestCard(q) {
      const reply = h('input', { type: 'text', maxlength: '300', placeholder: `Reply to ${q.requester?.username || 'the helper'} (optional)` });
      return h('div.appeal-card', {},
        h('div.row.between', {},
          h('div.row', {}, avatar(q.user, 32), h('div', {},
            h('div', { style: { fontWeight: 680 } }, nameTag(q.user)),
            h('div.meta', { text: q.ban ? `Banned ${fmtUntil(q.ban.until, q.ban.permanent)}${q.ban.category ? ` for ${q.ban.category.toLowerCase()}` : ''}` : 'No longer banned' }))),
          h(`span.status-pill.status-${q.status === 'open' ? 'open' : q.status === 'approved' ? 'accepted' : 'denied'}`, { text: q.status === 'open' ? 'Waiting' : q.status === 'approved' ? 'Approved' : 'Denied' })),
        h('div', {}, h('span.small.muted', { text: 'Asked by ' }), q.requester ? nameTag(q.requester) : 'a deleted account', h('span.small.muted', { text: ` · ${timeAgo(q.createdAt)}` })),
        h('blockquote', { text: `${q.reason}${q.note ? `: ${q.note}` : ''}` }),
        q.decidedBy ? h('div.meta', { text: `Decided by ${q.decidedBy} ${timeAgo(q.decidedAt)}${q.reply ? ` · “${q.reply}”` : ''}` }) : null,
        q.status === 'open' && q.canHandle ? h('div', { style: { display: 'grid', gap: '8px' } },
          reply,
          h('div.row.wrap', { style: { justifyContent: 'flex-end' } },
            button('Deny', () => this.post(`api/staff/requests/${q.id}/decide`, { decision: 'deny', reply: reply.value }, 'Request denied.'), { iconName: 'x' }),
            button('Approve and unban', () => this.post(`api/staff/requests/${q.id}/decide`, { decision: 'approve', reply: reply.value }, 'Unbanned. The player and the helper have been told.'), { kind: 'primary', iconName: 'check' }))) : null,
      );
    },

    render() {
      const c = app.me?.staffCounts || {};
      const tabs = [['reports', 'Reports', c.reports], ['appeals', 'Appeals', c.appeals]];
      if (level() >= 2) tabs.push(['requests', 'Unban requests', c.requests]);
      const items = data.reports || data.appeals || data.requests || [];
      const card = { reports: (x) => this.reportCard(x), appeals: (x) => this.appealCard(x), requests: (x) => this.requestCard(x) }[tab];
      const blurb = {
        reports: 'Anyone can report anyone. You see reports about players you outrank; the owner sees every report.',
        appeals: 'Ban appeals go to admins and the owner; mute appeals also go to helpers.',
        requests: "Helpers without the unban permission ask here. Approving unbans the player with the helper's reason.",
      }[tab];
      mount(app.panel,
        h('div.section', {},
          h('h2.panel-title', { text: 'Staff' }),
          h('div.row.wrap', { style: { gap: '6px', margin: '6px 0 10px' } }, tabs.map(([id, label, n]) => button(`${label}${n ? ` (${n})` : ''}`, () => this.go(id), { kind: tab === id ? 'primary' : 'ghost' }))),
          h('p.small.muted', { text: blurb }),
          h('div.row', { style: { gap: '6px' } },
            button('Open', () => { closed = false; this.load(); }, { kind: closed ? 'ghost' : '' }),
            button(tab === 'reports' ? 'Closed' : 'Decided', () => { closed = true; this.load(); }, { kind: closed ? '' : 'ghost' }))),
        h('div.section', {},
          items.length ? h('div', { style: { display: 'grid', gap: '12px' } }, items.map(card)) : h('p.empty', { text: closed ? 'Nothing here yet.' : 'Nothing waiting. Nice.' })),
      );
      app.layout();
    },
  };
}

// ---- inbox (#/inbox): automated messages for everyone ---------------------------------------------

const NOTICE_ICON = { unban: 'check', unmute: 'sound', report: 'shield', request: 'key', perm: 'key', 'staff-message': 'send' };

export function inboxView(app) {
  return {
    mount() { app.idleBoard(); this.load(); },
    unmount() { app.stopIdle(); },
    onNotice() { this.load(); },
    async load() {
      let data;
      try { data = await api('api/me/notices'); } catch (e) { toast(e.message, { kind: 'error' }); return; }
      mount(app.panel,
        h('div.section', {}, h('h2.panel-title', { text: 'Inbox' }), h('p.lede', { text: 'Messages from staff and the site: report results, unbans, unmutes and permissions.' })),
        h('div.section', {}, data.notices.length
          ? h('div.list', {}, data.notices.map((n) => h(`div.notice${n.seen ? '' : '.unread'}`, {},
            icon(NOTICE_ICON[n.kind] || 'inbox', 18),
            h('div.grow', {},
              h('div.notice-title', { text: n.title }),
              n.body ? h('div.small', { text: n.body }) : null,
              h('div.meta', {}, timeAgo(n.createdAt), n.link ? h('span', {}, ' · ', h('a', { href: n.link, text: 'open' })) : null)))))
          : h('p.empty', { text: 'Nothing yet.' })));
      app.layout();
      if (data.notices.some((n) => !n.seen)) {
        api('api/me/notices/read', { method: 'POST' }).catch(() => {});
        if (app.me) { app.me.unreadNotices = 0; app.renderTopbar(); }
      }
    },
  };
}
