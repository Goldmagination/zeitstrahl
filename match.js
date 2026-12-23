// Finds a playable 30-second preview for a Spotify track link without showing what it is.
// Spotify oEmbed gives the title and the cover (no login, CORS open); the iTunes Search API
// gives candidates with previews. The candidate whose cover looks like Spotify's wins, so covers,
// karaoke versions and songs that only share a title drop out.

import { openDeck } from './lock.js';

// The printed cards carry a link to this site with the card number: https://herbstlaubmusik.de/#010
const OWN_HOSTS = /(^|\.)herbstlaubmusik\.de$|^goldmagination\.github\.io$/;

/** Card number from a printed card's code, or null. */
export function cardNumber(text) {
  const t = String(text ?? '').trim();
  let u;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (!OWN_HOSTS.test(u.hostname) && u.hostname !== globalThis.location?.hostname) return null;
  const m = /^#(\d{1,4})$/.exec(u.hash);
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}

/** What a scanned code points to: { n } for a printed card, { id } for a Spotify song, else { error }. */
export function parseCode(text) {
  const n = cardNumber(text);
  return n ? { n } : parseSpotify(text);
}

/** Spotify ID of the card with this number in the list; null if there is none, undefined if the list did not load. */
export async function idForNumber(n) {
  const cards = await loadDeck();
  const entries = Object.entries(cards);
  if (entries.length === 0) return undefined;
  return entries.find(([, c]) => c.n === n)?.[0] ?? null;
}

export function parseSpotify(text) {
  const t = String(text ?? '').trim();
  const uri = /^spotify:track:([A-Za-z0-9]{22})$/.exec(t);
  if (uri) return { id: uri[1] };
  let u;
  try {
    u = new URL(t);
  } catch {
    return { error: 'notSpotify' };
  }
  if (/(^|\.)spotify\.link$|(^|\.)app\.link$/.test(u.hostname)) return { error: 'short' };
  if (u.hostname !== 'open.spotify.com' && u.hostname !== 'play.spotify.com') return { error: 'notSpotify' };
  const parts = u.pathname.split('/').filter(Boolean);
  const i = parts.indexOf('track');
  if (i >= 0 && /^[A-Za-z0-9]{22}$/.test(parts[i + 1] ?? '')) return { id: parts[i + 1] };
  return { error: 'notTrack' };
}

export function cleanTitle(t) {
  return String(t)
    .replace(/\s+-\s+.*\b(remaster(ed)?|version|edit|mix|mono|stereo|live|single|bonus|from|recorded)\b.*$/i, '')
    .replace(/\s*[([][^)\]]*\b(feat\.?|ft\.?|with|remaster(ed)?|version|edit|mix|live)\b[^)\]]*[)\]]/gi, '')
    .trim();
}

export function norm(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function titleScore(a, b) {
  const x = norm(cleanTitle(a));
  const y = norm(cleanTitle(b));
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.8;
  const A = new Set(x.split(' '));
  const B = new Set(y.split(' '));
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return (0.7 * common) / Math.max(A.size, B.size);
}

const JUNK = /karaoke|instrumental|tribute|made famous|in the style of|cover version|8-bit|lullaby|re-recorded|sped up|slowed/i;
const ART_MATCH = 12; // of 64 bits

async function getJson(url, ms = 10000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ------------------------------------------------------------ the card list (deck.json, published encrypted)
// Checked cards: Spotify id -> the card's back (year, title, artist) and the matching Apple
// recording. Cards in it play at once and show exactly what the card says; no guessing.
let deckPromise = null;
export function loadDeck() {
  deckPromise ??= openDeck()
    .then((d) => d?.cards ?? {})
    .catch(() => {
      deckPromise = null; // offline for now: try again on the next card
      return {};
    });
  return deckPromise;
}

/** The card from the list, or null. Asks Apple for a fresh preview link; the stored one is the fallback. */
export async function fromDeck(id) {
  const c = (await loadDeck())[id];
  if (!c) return null;
  let previewUrl = c.preview;
  try {
    const data = await getJson(`https://itunes.apple.com/lookup?id=${c.apple}&country=DE`, 4000);
    previewUrl = data.results?.[0]?.previewUrl ?? previewUrl;
  } catch {
    /* the stored link usually still works */
  }
  return { trackId: c.apple, title: c.title, artist: c.artist, year: c.year, original: c.original ?? null, previewUrl, cover: c.cover, sure: true, n: c.n, color: c.color };
}

/**
 * Cover fingerprint: a 64-bit difference hash (shape) plus a 3x3 grid of average colours.
 * The shape alone is unreliable for plain one-colour covers, so the colours must agree too.
 */
const prints = new Map();
export function coverPrint(url) {
  if (!prints.has(url)) {
    prints.set(
      url,
      new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          try {
            const c = document.createElement('canvas');
            c.width = 9;
            c.height = 8;
            const g = c.getContext('2d', { willReadFrequently: true });
            g.drawImage(img, 0, 0, 9, 8);
            const d = g.getImageData(0, 0, 9, 8).data;
            const lum = [];
            for (let i = 0; i < 72; i++) lum.push(d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114);
            const bits = [];
            for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits.push(lum[y * 9 + x] > lum[y * 9 + x + 1] ? 1 : 0);
            c.width = 3;
            c.height = 3;
            g.drawImage(img, 0, 0, 3, 3);
            const colors = [...g.getImageData(0, 0, 3, 3).data].filter((_, i) => i % 4 !== 3);
            resolve({ bits, colors });
          } catch {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = url;
      }),
    );
  }
  return prints.get(url);
}

/** 0 = same cover; about 32 and more = unrelated covers. */
export function coverDistance(a, b) {
  const shape = a.bits.reduce((n, bit, i) => n + (bit !== b.bits[i] ? 1 : 0), 0);
  const colour = a.colors.reduce((n, v, i) => n + Math.abs(v - b.colors[i]), 0) / a.colors.length; // 0..255
  return shape + Math.min(40, Math.max(0, colour - 12) / 2);
}

async function search(term, country, songOnly) {
  const q = new URLSearchParams({ term, entity: 'song', limit: '50', country });
  if (songOnly) q.set('attribute', 'songTerm');
  const data = await getJson(`https://itunes.apple.com/search?${q}`);
  return (data.results ?? []).filter((r) => r.kind === 'song' && r.previewUrl);
}

/** Free-text search for the manual fix ("Song suchen"): artist and title from the card's back. */
export async function searchManual(text) {
  const out = [];
  const seen = new Set();
  for (const country of ['DE', 'US']) {
    for (const r of await search(text, country, false)) {
      if (seen.has(r.trackId) || JUNK.test(`${r.artistName} ${r.trackName}`)) continue;
      seen.add(r.trackId);
      out.push(candidate(r, 64));
    }
    if (out.length >= 8) break;
  }
  return out.slice(0, 12);
}

const CACHE = 'zeitstrahl:v1:';
function readCache(id) {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE + id) ?? 'null');
    return v && Date.now() - v.at < 30 * 864e5 ? v : null;
  } catch {
    return null;
  }
}
function writeCache(id, v) {
  try {
    localStorage.setItem(CACHE + id, JSON.stringify({ ...v, at: Date.now() }));
  } catch {
    /* private mode */
  }
}

function candidate(r, art) {
  return {
    trackId: r.trackId,
    title: r.trackName,
    artist: r.artistName,
    year: r.releaseDate ? Number(r.releaseDate.slice(0, 4)) : null,
    previewUrl: r.previewUrl,
    cover: (r.artworkUrl100 ?? '').replace('100x100bb', '600x600bb'),
    sure: art <= ART_MATCH,
  };
}

const LIKELY = 16; // a closest cover this near, clearly ahead of the next one, is accepted too
const MARGIN = 4;

/** Spotify track id -> { spotifyTitle, candidates[] } (best first). Throws 'notFound'. */
export async function resolve(id, opts = {}) {
  const cached = opts.debug ? null : readCache(id);
  if (cached) return cached;
  const spotifyUrl = `https://open.spotify.com/track/${id}`;
  const oe = await getJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(spotifyUrl)}`);
  const title = String(oe.title ?? '');
  if (!title) throw new Error('notFound');
  const ref = oe.thumbnail_url ? await coverPrint(oe.thumbnail_url) : null;
  const term = cleanTitle(title);
  const pool = [];
  const known = new Set();
  // Cheapest search first; the wider ones only while no cover matches.
  const steps = [
    ['DE', true],
    ['US', false],
    ['DE', false],
  ];
  for (const [country, songOnly] of steps) {
    let items = [];
    try {
      items = await search(term, country, songOnly);
    } catch {
      continue;
    }
    const fresh = items
      .map((r, rank) => ({ r, rank: rank + pool.length, ts: titleScore(title, r.trackName), junk: JUNK.test(`${r.artistName} ${r.collectionName} ${r.trackName}`) }))
      .filter((s) => s.ts >= 0.5 && !s.junk && !known.has(s.r.trackId))
      .slice(0, 25);
    for (const s of fresh) known.add(s.r.trackId);
    await Promise.all(
      fresh.map(async (s) => {
        const h = ref && s.r.artworkUrl100 ? await coverPrint(s.r.artworkUrl100) : null;
        s.art = h ? Math.round(coverDistance(ref, h)) : 64;
      }),
    );
    pool.push(...fresh);
    if (pool.some((s) => s.art <= ART_MATCH)) break;
  }
  if (pool.length === 0) throw new Error('notFound');
  const byArt = [...pool].sort((a, b) => a.art - b.art);
  const best = byArt[0];
  const clearWinner = best && best.art <= LIKELY && (byArt[1]?.art ?? 64) - best.art >= MARGIN;
  pool.sort((a, b) => {
    const am = a.art <= ART_MATCH || (clearWinner && a === best);
    const bm = b.art <= ART_MATCH || (clearWinner && b === best);
    if (am !== bm) return am ? -1 : 1;
    if (am) return b.ts - a.ts || a.art - b.art || a.rank - b.rank; // same cover: the exact title, not the remix
    return b.ts - a.ts || a.rank - b.rank;
  });
  // one candidate per artist and title, so "another version" really is another song
  const seen = new Set();
  const candidates = [];
  for (const s of pool) {
    const key = norm(`${s.r.artistName}|${cleanTitle(s.r.trackName)}`);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(candidate(s.r, clearWinner && s === best ? 0 : s.art));
    if (candidates.length >= 8) break;
  }
  const result = { id, spotifyUrl, spotifyTitle: title, candidates };
  if (opts.debug) result.debug = pool.map((s) => `${s.art} ${s.ts.toFixed(2)} #${s.rank} ${s.r.artistName}`);
  if (!opts.debug) writeCache(id, result);
  return result;
}
