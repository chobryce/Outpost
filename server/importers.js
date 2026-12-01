// chess.com Published-Data API (public, read-only, no auth).
// Note: chess.com caches these endpoints for up to 12 hours, and it does not expose
// private settings such as board theme or premove — only public profile fields.
import { config } from './config.js';
import { fetchJson, HttpError } from './util.js';

const PUB = 'https://api.chess.com/pub';

function countryFromUrl(u) {
  const code = typeof u === 'string' ? u.split('/').pop().toUpperCase() : '';
  return /^[A-Z]{2}$/.test(code) && !code.startsWith('X') ? code : '';
}

export async function chesscomProfile(username) {
  const name = String(username || '').trim();
  if (!/^[A-Za-z0-9_-]{2,30}$/.test(name)) throw new HttpError(400, 'That does not look like a chess.com username.');
  let r;
  try {
    r = await fetchJson(`${PUB}/player/${encodeURIComponent(name.toLowerCase())}`, {}, config.userAgent);
  } catch {
    throw new HttpError(502, "Couldn't reach chess.com. Try again in a minute.");
  }
  if (r.status === 404 || r.status === 410) throw new HttpError(404, 'No chess.com player with that username.');
  if (!r.ok || !r.data?.username) throw new HttpError(502, `chess.com answered with an error (${r.status}).`);
  const d = r.data;
  return {
    username: String(d.username),
    playerId: d.player_id,
    name: typeof d.name === 'string' ? d.name : '',
    avatar: typeof d.avatar === 'string' ? d.avatar : '',
    country: countryFromUrl(d.country),
    location: typeof d.location === 'string' ? d.location : '',
    title: typeof d.title === 'string' ? d.title : '',
    url: typeof d.url === 'string' ? d.url : `https://www.chess.com/member/${encodeURIComponent(d.username)}`,
    joined: d.joined || null,
  };
}

/** Current chess.com ratings, used only to seed matchmaking ratings for verified accounts. */
export async function chesscomRatings(username) {
  try {
    const r = await fetchJson(`${PUB}/player/${encodeURIComponent(String(username).toLowerCase())}/stats`, {}, config.userAgent);
    if (!r.ok || !r.data) return null;
    const pickR = (k) => r.data[k]?.last?.rating;
    return { bullet: pickR('chess_bullet'), blitz: pickR('chess_blitz'), rapid: pickR('chess_rapid'), classical: pickR('chess_daily') ?? pickR('chess_rapid') };
  } catch {
    return null;
  }
}
