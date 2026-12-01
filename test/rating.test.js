// Glicko-2: new ratings swing hard, settled ones barely move, time away loosens them again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rateGame, normalizeRating, isProvisional, rdFromGames } from '../server/rating.js';

const settled = { r: 1500, n: 50, rd: 60 };

test('a new rating swings hard at first and settles game by game', () => {
  let me = { r: 1500, n: 0, rd: 350 };
  const diffs = [];
  for (let i = 0; i < 6; i++) {
    const x = rateGame(me, { ...settled, r: me.r }, 0);
    diffs.push(-x.diff);
    me = x.next;
  }
  assert.ok(diffs[0] >= 150 && diffs[0] <= 250, `first loss ${diffs[0]}`);
  for (let i = 1; i < diffs.length; i++) assert.ok(diffs[i] < diffs[i - 1], `swings shrink: ${diffs}`);
  assert.ok(me.r < 1000, `six straight losses from 1500 end below 1000 (${me.r})`);
  assert.equal(me.n, 6);
});

test('wins and losses mirror each other; a settled rating moves little', () => {
  const up = rateGame({ r: 1500, n: 0, rd: 350 }, settled, 1).diff;
  const down = rateGame({ r: 1500, n: 0, rd: 350 }, settled, 0).diff;
  assert.equal(up, -down);
  const s = rateGame(settled, settled, 1);
  assert.ok(s.diff > 5 && s.diff < 15, `settled win ${s.diff}`);
  assert.equal(rateGame(settled, settled, 0.5).diff, 0);
});

test('time away makes a rating less sure again', () => {
  const now = Date.now();
  const fresh = rateGame({ ...settled, at: now }, settled, 1, now).diff;
  const rusty = rateGame({ ...settled, at: now - 365 * 86_400_000 }, settled, 1, now).diff;
  assert.ok(rusty > fresh * 3, `${rusty} vs ${fresh}`);
});

test('old Elo ratings convert: 10+ games is settled, like the old "?" rule', () => {
  assert.equal(isProvisional({ r: 1500, n: 9 }), true);
  assert.equal(isProvisional({ r: 1500, n: 10 }), false);
  assert.equal(rdFromGames(0), 350);
  assert.equal(normalizeRating({ r: 1900, n: 0, seeded: true }).rd, 150);
  assert.equal(rateGame({ r: 120, n: 0, rd: 350 }, settled, 0).next.r >= 100, true); // floor
});

test('coming back: no ? for the time away, but a bad upset shows one for 3 games', () => {
  const now = Date.now();
  const away = { r: 1800, n: 300, rd: 50, at: now - 200 * 86_400_000 };
  // A normal result after months away: bigger swing, no ?.
  const ok = rateGame(away, { r: 1800, n: 300, rd: 50 }, 1, now);
  assert.equal(isProvisional(ok.next), false);
  assert.ok(ok.diff > 25, `comeback games count more (${ok.diff})`);
  // Losing badly to a much weaker player in the first games back: ? for 3 games.
  let x = rateGame(away, { r: 1200, n: 300, rd: 50 }, 0, now).next;
  assert.equal(isProvisional(x), true);
  for (let i = 0; i < 3; i++) {
    x = rateGame(x, { r: x.r, n: 300, rd: 50 }, 0.5, now + (i + 1) * 3600_000).next;
    assert.equal(isProvisional(x), i < 2, `after ${i + 1} more games`);
  }
  // The same upset for someone who never left: no ?.
  const regular = rateGame({ r: 1800, n: 300, rd: 50, at: now - 86_400_000 }, { r: 1200, n: 300, rd: 50 }, 0, now).next;
  assert.equal(isProvisional(regular), false);
});

test('beating a stronger player gains more than beating a weaker one', () => {
  const me = { r: 1500, n: 100, rd: 60 };
  const vsStrong = rateGame(me, { r: 1900, n: 100, rd: 60 }, 1).diff;
  const vsEqual = rateGame(me, { r: 1500, n: 100, rd: 60 }, 1).diff;
  const vsWeak = rateGame(me, { r: 1100, n: 100, rd: 60 }, 1).diff;
  assert.ok(vsStrong > vsEqual && vsEqual > vsWeak, `${vsStrong} > ${vsEqual} > ${vsWeak}`);
  const loseToWeak = rateGame(me, { r: 1100, n: 100, rd: 60 }, 0).diff;
  const loseToStrong = rateGame(me, { r: 1900, n: 100, rd: 60 }, 0).diff;
  assert.ok(loseToWeak < loseToStrong, `${loseToWeak} < ${loseToStrong}`);
});
