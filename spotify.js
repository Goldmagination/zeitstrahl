// Whole songs from Spotify, for whoever connects a Premium account on the phone that plays.
// Login without a server (Authorization Code with PKCE), playback in the page (Web Playback SDK).
// Without CLIENT_ID all of this stays invisible and the page plays Apple's 30-second previews.
import { store } from './ui.js';

// From https://developer.spotify.com/dashboard (public, not a secret). Redirect URIs to register there:
// https://herbstlaubmusik.de/ and, for trying it on the computer, http://127.0.0.1:8777/
const CLIENT_ID = '1db7a41c04274a8893607d882c995105';

const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state';
const ACCOUNTS = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';
const TOKENS = 'zeitstrahl:spotify'; // { access, refresh, until }
const LOGIN = 'zeitstrahl:spotify-login'; // { verifier, state }, only while the login page is open

/** kind 'tap': the browser wants one more tap. 'off': Spotify cannot be used at all here. 'song': only this song failed. */
export class SpotifyError extends Error {
  constructor(kind, text = '') {
    super(text || kind);
    this.kind = kind;
    this.text = text;
  }
}

// ------------------------------------------------------------ account
export const available = () => Boolean(CLIENT_ID);
export const connected = () => available() && Boolean(store.get(TOKENS)?.refresh);

const base64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(48)));
const redirectUri = () => new URL('.', location.href.split(/[?#]/)[0]).href;

/** Leaves the page for Spotify's login; Spotify sends the browser back with ?code=… */
export async function login() {
  const verifier = random();
  const state = random();
  store.set(LOGIN, { verifier, state });
  const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const q = new URLSearchParams({ client_id: CLIENT_ID, response_type: 'code', redirect_uri: redirectUri(), scope: SCOPES, state, code_challenge_method: 'S256', code_challenge: challenge });
  location.assign(`${ACCOUNTS}/authorize?${q}`);
}

async function requestTokens(params) {
  const res = await fetch(`${ACCOUNTS}/api/token`, { method: 'POST', body: new URLSearchParams({ client_id: CLIENT_ID, ...params }), signal: AbortSignal.timeout(10000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { code: data.error });
  store.set(TOKENS, { access: data.access_token, refresh: data.refresh_token ?? params.refresh_token, until: Date.now() + data.expires_in * 1000 });
}

/** Call once on load. Returns null if this is not a way back from the login, else { ok, text }. */
export async function finishLogin() {
  const q = new URLSearchParams(location.search);
  if (!available() || !q.has('state') || !(q.has('code') || q.has('error'))) return null;
  const saved = store.get(LOGIN);
  store.remove(LOGIN);
  history.replaceState(null, '', location.pathname + location.hash);
  if (!saved || saved.state !== q.get('state')) return { ok: false, text: 'Die Anmeldung ist abgelaufen. Bitte nochmal verbinden.' };
  if (q.has('error')) return { ok: false, text: 'Spotify wurde nicht verbunden.' };
  try {
    await requestTokens({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(), code_verifier: saved.verifier });
    return { ok: true, text: 'Spotify ist verbunden: ab jetzt spielen ganze Songs.' };
  } catch {
    return { ok: false, text: 'Die Anmeldung bei Spotify hat nicht geklappt. Bitte nochmal.' };
  }
}

let refreshing = null;
async function accessToken(force = false) {
  const t = store.get(TOKENS);
  if (!t) throw new SpotifyError('off', 'Spotify ist nicht verbunden.');
  if (!force && t.until - Date.now() > 60_000) return t.access;
  refreshing ??= requestTokens({ grant_type: 'refresh_token', refresh_token: t.refresh }).finally(() => (refreshing = null));
  try {
    await refreshing;
  } catch (e) {
    if (e.code !== 'invalid_grant') throw new SpotifyError('song', 'Spotify antwortet gerade nicht.');
    disconnect(); // after 180 days, or when the access was removed in the Spotify account
    throw new SpotifyError('off', 'Spotify ist abgemeldet. Bitte im Menü neu verbinden.');
  }
  return store.get(TOKENS).access;
}

/** Forgets the account on this phone. */
export function disconnect() {
  store.remove(TOKENS);
  player?.disconnect();
  player = null;
  device = null;
  connecting = null;
  current = null;
}

// ------------------------------------------------------------ the player in the page
let player = null;
let device = null; // Spotify's id for this page as a loudspeaker
let connecting = null;
let current = null; // { id, uri, paused, ended, position (ms), at, duration (ms) } of the song we started
let lastUri = ''; // what this page played last
const uris = new Map(); // song id -> the uri Spotify really played for it (sometimes another album's)
let waiting = null; // { id, resolve, reject, timer } while a song starts
/** 'change' whenever the song starts, stops, jumps or ends. */
export const events = new EventTarget();
const changed = () => events.dispatchEvent(new Event('change'));

function loadSdk() {
  return new Promise((resolve, reject) => {
    if (window.Spotify?.Player) return resolve();
    window.onSpotifyWebPlaybackSDKReady = resolve;
    const s = document.createElement('script');
    s.src = 'https://sdk.scdn.co/spotify-player.js';
    s.onerror = () => {
      s.remove();
      reject(new SpotifyError('song', 'Der Spotify-Player lädt nicht.'));
    };
    document.head.append(s);
  });
}

/** Turns this page into a Spotify loudspeaker. Done early, so the first card starts quickly. */
export function connect() {
  connecting ??= (async () => {
    await loadSdk();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new SpotifyError('song', 'Der Spotify-Player antwortet nicht.')), 12000);
      const fail = (kind, text) => () => {
        clearTimeout(timer);
        const e = new SpotifyError(kind, text);
        reject(e);
        settle(e);
      };
      // The name shows up in the Spotify app of the same account. No media session: the lock screen would show the title.
      player = new window.Spotify.Player({
        name: 'herbstlaubmusik',
        enableMediaSession: false,
        getOAuthToken: (cb) => void accessToken().then(cb, (e) => fail(e.kind, e.text)()),
      });
      player.addListener('ready', ({ device_id }) => {
        clearTimeout(timer);
        device = device_id;
        resolve();
      });
      player.addListener('not_ready', () => (device = null));
      player.addListener('initialization_error', fail('off', 'Dieser Browser kann Spotify nicht abspielen.'));
      player.addListener('authentication_error', fail('off', 'Spotify hat die Anmeldung abgelehnt. Bitte im Menü neu verbinden.'));
      player.addListener('account_error', fail('off', 'Ganze Songs gehen nur mit Spotify Premium.'));
      player.addListener('playback_error', () => settle(new SpotifyError('song', 'Spotify spielt diesen Song nicht.')));
      player.addListener('autoplay_failed', () => {
        if (current && !current.ended) Object.assign(current, { paused: true, position: 0 });
        settle(new SpotifyError('tap'));
        changed();
      });
      player.addListener('player_state_changed', onState);
      void player.connect();
    });
  })().catch((e) => {
    player?.disconnect();
    player = null;
    connecting = null;
    throw e;
  });
  return connecting;
}

/** Must run inside a tap: phones allow sound only then. */
export const activate = () => void player?.activateElement?.();

function settle(error) {
  if (!waiting) return;
  const w = waiting;
  waiting = null;
  clearTimeout(w.timer);
  if (error) w.reject(error);
  else w.resolve();
}

function onState(s) {
  const track = s?.track_window?.current_track;
  if (!track) return;
  if (waiting) {
    // Spotify may play the same recording from another album, so a new track counts as ours too.
    const known = uris.get(waiting.id);
    const ours = track.id === waiting.id || track.linked_from?.id === waiting.id || track.uri === known || (!known && track.uri !== lastUri && !uris.has(track.id));
    if (!ours) return; // still the song before
    uris.set(waiting.id, track.uri);
    lastUri = track.uri;
    current = { id: waiting.id, uri: track.uri, paused: s.paused, ended: false, position: s.position, at: performance.now(), duration: s.duration };
    if (!s.paused) settle();
    else {
      // iPhones load the song but do not start it: give it a moment, then ask for a tap
      clearTimeout(waiting.timer);
      waiting.timer = setTimeout(() => settle(new SpotifyError('tap')), 1500);
    }
    return changed();
  }
  if (!current || current.ended) return;
  const over = track.uri !== current.uri || (s.paused && s.position === 0 && (s.track_window.previous_tracks ?? []).some((t) => t.uri === current.uri));
  if (over) {
    if (!s.paused) void player.pause(); // Spotify went on with some other song
    Object.assign(current, { paused: true, ended: true, position: current.duration });
  } else Object.assign(current, { paused: s.paused, position: s.position, at: performance.now(), duration: s.duration });
  changed();
}

async function order(id, retry = true) {
  const res = await fetch(`${API}/me/player/play?device_id=${encodeURIComponent(device ?? '')}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ uris: [`spotify:track:${id}`], position_ms: 0 }),
    signal: AbortSignal.timeout(8000),
  });
  if (res.ok) return;
  if (retry && res.status === 401) {
    await accessToken(true);
    return order(id, false);
  }
  if (retry && (res.status === 404 || res.status >= 500)) {
    await new Promise((r) => setTimeout(r, 1000)); // the new loudspeaker is not known everywhere yet
    return order(id, false);
  }
  const text = await res.text().catch(() => '');
  if (res.status === 403 && /premium/i.test(text)) throw new SpotifyError('off', 'Ganze Songs gehen nur mit Spotify Premium.');
  if (res.status === 403 && /regist/i.test(text)) throw new SpotifyError('off', 'Dieses Spotify-Konto ist für die Seite nicht freigeschaltet.');
  throw new SpotifyError('song', res.status === 429 ? 'Spotify macht gerade Pause.' : 'Spotify spielt diesen Song nicht.');
}

/** Plays a track from the start; settles when it is heard. */
async function start(id) {
  settle(new SpotifyError('song'));
  await connect();
  const heard = new Promise((resolve, reject) => {
    waiting = { id, resolve, reject, timer: setTimeout(() => settle(new SpotifyError('song', 'Spotify startet den Song nicht.')), 9000) };
  });
  heard.catch(() => undefined);
  try {
    await order(id);
  } catch (e) {
    settle(e instanceof SpotifyError ? e : new SpotifyError('song', 'Keine Verbindung zu Spotify.'));
  }
  return heard;
}

let starting = null; // { id, done }: a second tap while the song loads does not start it twice
export async function play(id) {
  if (current?.id === id && !current.ended && !waiting) return player.resume();
  if (starting?.id !== id) {
    const mine = { id, done: start(id) };
    starting = mine;
    void mine.done.catch(() => undefined).finally(() => starting === mine && (starting = null));
  }
  return starting.done;
}
export async function pause() {
  if (player && current && !current.paused) await player.pause();
}
export async function seek(seconds) {
  if (player && current && !current.ended) await player.seek(seconds * 1000);
}
/** The next play() of any song starts it anew. */
export function forget() {
  void pause();
  current = null;
  changed();
}

/** The song as an <audio> element would describe it (seconds). */
export function status() {
  if (!current) return { paused: true, ended: false, time: 0, duration: NaN };
  const run = current.paused ? 0 : performance.now() - current.at;
  return { paused: current.paused, ended: current.ended, time: Math.min(current.position + run, current.duration) / 1000, duration: current.duration / 1000 };
}
