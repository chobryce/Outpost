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
