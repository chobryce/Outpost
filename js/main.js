import { app } from './app.js';
import { loginView, twoFactorView } from './ui/views/login.js';
import { lobbyView, joinView } from './ui/views/lobby.js';
import { gameView } from './ui/views/game.js';
import { profileView, friendsView } from './ui/views/profile.js';
import { settingsView } from './ui/views/settings.js';
import { appealView, staffView, inboxView } from './ui/mod.js';
import { playersView } from './ui/views/players.js';
import { homeView } from './ui/views/home.js';

app.register('login', loginView);
app.register('twofa', twoFactorView);
app.register('lobby', lobbyView);
app.register('join', joinView);
app.register('game', gameView);
app.register('profile', profileView);
app.register('friends', friendsView);
app.register('settings', settingsView);
app.register('appeal', appealView);
app.register('staff', staffView);
app.register('inbox', inboxView);
app.register('players', playersView);
app.register('home', homeView);

app.boot().catch((e) => {
  console.error(e);
  const p = document.getElementById('panel');
  p.textContent = '';
  const box = document.createElement('div');
  box.className = 'section';
  box.textContent = /WebGL/i.test(String(e?.message)) ? 'Outpost needs WebGL. Turn on hardware acceleration in your browser settings, then reload.' : `Something went wrong while loading: ${e?.message || e}`;
  p.append(box);
});
