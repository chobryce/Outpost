// The homepage (#/home): what Outpost is, and where to go from here. Signed-out visitors land
// here and sign in from the panel; signed-in players get a map of the site.
import { h, mount, icon, nameTag } from '../dom.js';
import { signInSections } from './login.js';

function hero(app) {
  return h('div.home-hero', {},
    h('h1.home-wordmark', { text: app.config.siteName || 'Outpost' }),
    h('p.home-line', { text: 'A practice server for the big chess sites. Warm up before your rated games on chess.com or Lichess, try out an opening on a friend, or just play a chill game.' }),
  );
}

function card(href, ic, title, text, extra = {}) {
  return h('a.home-card', { href, ...extra }, icon(ic, 20), h('span.home-card-text', {}, h('b', { text: title }), h('span', { text })));
}

const NOTES = [
  ['Ratings here are just for practice', "They're separate from your chess.com and Lichess ratings, so a bad day here costs you nothing there."],
  ['Rated or casual, every game', 'Turn Rated off and a game never touches your rating.'],
  ['Take your games with you', 'When a game ends, copy the PGN and paste it into chess.com or Lichess analysis.'],
];

export function homeView(app, params, query) {
  return {
    mount() {
      app.idleBoard();
      const heroEl = hero(app);
      app.stageUi.append(heroEl);
      app.stage.setWordmark(heroEl.querySelector('.home-wordmark'));
      const practice = (e) => {
        e.preventDefault();
        location.hash = `#/game/${app.local.create('10+0')}`;
      };
      // Visitors, and anyone on the static preview (which has a stand-in "you" but no server).
      if (!app.me || app.preview) {
        mount(app.panel,
          h('div.section', {},
            h('h2.panel-title', { text: 'Practice, then play for real' }),
            h('p.lede', { text: 'Outpost is a free 1v1 server next to the big sites, like a practice server in a game. No subscriptions, no ads, no engine reviews.' })),
          ...signInSections(app, query),
          app.preview ? h('div.section', {}, h('div.home-grid', {},
            card('#/', 'board', 'Practice board', 'Play both sides, nothing at stake', { onClick: practice }),
            card('#/settings/board', 'sliders', 'Board editor', 'Themes, materials and the 2D piece sets'))) : null);
        return;
      }
      const me = app.me;
      const staff = me.modLevel >= 1;
      mount(app.panel,
        h('div.section', {},
          h('h2.panel-title.home-hello', {}, 'Welcome back, ', nameTag(me, { link: false })),
          h('p.lede', { text: 'Pick up a game, warm up on the practice board, or look around.' })),
        h('div.section', {},
          h('div.home-grid', {},
            card('#/', 'play', 'Play now', 'Quick pairing, or invite a friend'),
            card('#/', 'board', 'Practice board', 'Play both sides, nothing at stake', { onClick: practice }),
            app.preview ? null : card('#/players', 'search', 'Find players', 'Search any part of a name'),
            app.preview ? null : card('#/friends', 'users', 'Friends', 'Who is online, requests and invites'),
            app.preview ? null : card(`#/@/${encodeURIComponent(me.username)}`, 'user', 'Your profile', 'Ratings, record and recent games'),
            app.preview ? null : card('#/inbox', 'inbox', me.unreadNotices ? `Inbox (${me.unreadNotices})` : 'Inbox', 'Messages from staff and the site'),
            card('#/settings', 'sliders', 'Settings', 'Board, pieces, sounds and sign-in'),
            staff ? card('#/staff', 'shield', 'Staff', 'Reports, appeals and unban requests') : null)),
        h('div.section', {},
          h('h3.section-title', { text: 'How it works here' }),
          h('ul.home-notes', {}, NOTES.map(([t, d]) => h('li', {}, h('b', { text: t }), h('span', { text: d }))))),
      );
    },
    unmount() { app.stage.setWordmark(null); app.stopIdle(); },
  };
}
