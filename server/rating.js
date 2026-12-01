// Glicko-2 ratings (Glickman, 2012), the system Lichess uses; chess.com uses its predecessor.
// Every rating has a deviation (RD): how unsure we are of it. A new rating is very unsure, so its
// first games move it a lot (150 to 250 points); each game makes it surer and the swings shrink to
// 10 to 20. Time away makes it a little unsure again, so a returning player's first games count more.
// The ? on a rating: a new player whose RD is still above 110, or a returning player (30+ days away)
// who lost badly to someone they should have beaten in their first games back; that ? clears after 3 games.
export const START_RD = 350;
export const MIN_RD = 45;
export const MAX_RD = 350;
export const PROVISIONAL_RD = 110;
export const START_VOL = 0.06;
const TAU = 0.5;          // how fast volatility can change
const SCALE = 173.7178;   // Glicko-2 internal scale
const DAY = 86_400_000;
const RETURN_AFTER = 30 * DAY; // away this long = "coming back"
const COMEBACK_GAMES = 3;     // games after a return in which a bad upset brings the ? back
const SHAKY_GAMES = 3;        // how many games that ? lasts

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const g = (phi) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));

/** Starting RD for a rating that predates Glicko: settled after 10 games, like the old "?" rule. */
export const rdFromGames = (n) => clamp(START_RD - 26 * n, 60, START_RD);

/** Fill in Glicko fields on ratings stored before the switch (or by older code). */
export function normalizeRating(x) {
  const r = { r: 1500, n: 0, ...x };
  if (!Number.isFinite(r.rd)) r.rd = r.seeded && !r.n ? 150 : rdFromGames(r.n);
  if (!Number.isFinite(r.vol)) r.vol = START_VOL;
  return r;
}

export function isProvisional(x) {
  const r = normalizeRating(x);
  return r.n < 10 ? r.rd > PROVISIONAL_RD : (r.shaky || 0) > 0;
}

/** RD grows back slowly while a player is away (one rating period per day). */
function phiNow(x, now) {
  const phi = x.rd / SCALE;
  const days = x.at ? Math.max(0, (now - x.at) / DAY) : 0;
  return Math.min(MAX_RD / SCALE, Math.sqrt(phi * phi + days * x.vol * x.vol));
}

/** New volatility (step 5 of the paper, Illinois method). */
function newVolatility(phi, vol, v, delta) {
  const a = Math.log(vol * vol);
  const f = (x) => {
    const ex = Math.exp(x);
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * (phi * phi + v + ex) ** 2) - (x - a) / (TAU * TAU);
  };
  let A = a;
  let B;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    B = a - k * TAU;
  }
  let fA = f(A);
  let fB = f(B);
  for (let i = 0; i < 100 && Math.abs(B - A) > 1e-6; i++) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) { A = B; fA = fB; } else fA /= 2;
    B = C; fB = fC;
  }
  return Math.exp(A / 2);
}

/**
 * Rate one game for player `a` against `b`. score: 1 win, 0.5 draw, 0 loss.
 * Returns a's new rating object (r, rd, vol, n, at); `diff` is the whole-point change.
 */
export function rateGame(aIn, bIn, score, now = Date.now()) {
  const a = normalizeRating(aIn);
  const b = normalizeRating(bIn);
  const mu = (a.r - 1500) / SCALE;
  const phi = phiNow(a, now);
  const muB = (b.r - 1500) / SCALE;
  const gB = g(phiNow(b, now));
  const E = 1 / (1 + Math.exp(-gB * (mu - muB)));
  const v = 1 / (gB * gB * E * (1 - E));
  const delta = v * gB * (score - E);
  const vol = newVolatility(phi, a.vol, v, delta);
  const phiStar = Math.sqrt(phi * phi + vol * vol);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * gB * (score - E);
  const r = clamp(Math.round(SCALE * muNew + 1500), 100, 4000);

  // Comebacks: no ? just for having been away, but a bad upset in the first games back shows one
  // for a few games while the (already bigger) swings sort the rating out.
  const back = a.at && now - a.at >= RETURN_AFTER ? COMEBACK_GAMES : Math.max(0, (a.back || 0) - 1);
  const upset = (score === 0 && E >= 0.8) || (score === 0.5 && E >= 0.9);
  const shaky = a.n >= 10 && back > 0 && upset ? SHAKY_GAMES : Math.max(0, (a.shaky || 0) - 1);

  return {
    next: {
      ...a, r, rd: clamp(SCALE * phiNew, MIN_RD, MAX_RD), vol, n: a.n + 1, at: now,
      back: back || undefined, shaky: shaky || undefined, seeded: undefined, picked: undefined,
    },
    diff: r - a.r,
    expected: E,
  };
}
