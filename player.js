// The one player of the page: Apple's preview in an <audio> element, or the whole song from Spotify.
// `audio` behaves like an <audio> element whichever of the two is playing.
import * as spotify from './spotify.js';
import { toast } from './ui.js';

const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
const el = new Audio();
el.preload = 'auto';

let off = false; // Spotify turned out not to work here: previews until the page is loaded again

class Player extends EventTarget {
  song = null; // { id (Spotify), preview (Apple) }
  whole = false; // does the whole song play, from Spotify?
  #job = 0; // counts up with every song and pause: a start that finishes after that falls silent
  #tick = 0;

  constructor() {
    super();
    for (const ev of ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata']) el.addEventListener(ev, () => this.whole || this.#say(ev));
    let was = spotify.status();
    spotify.events.addEventListener('change', () => {
      const now = spotify.status();
      if (this.whole) {
        clearInterval(this.#tick);
        if (!now.paused) this.#tick = setInterval(() => this.#say('timeupdate'), 250);
        if (was.paused !== now.paused) this.#say(now.paused ? 'pause' : 'play');
        if (now.ended && !was.ended) this.#say('ended');
        this.#say('timeupdate');
      }
      was = now;
    });
  }
  #say(ev) {
    this.dispatchEvent(new Event(ev));
  }

  get paused() {
    return this.whole ? spotify.status().paused : el.paused;
  }
  get ended() {
    return this.whole ? spotify.status().ended : el.ended;
  }
  get duration() {
    return this.whole ? spotify.status().duration : el.duration;
  }
  get currentTime() {
    return this.whole ? spotify.status().time : el.currentTime;
  }
  set currentTime(t) {
    if (this.whole) void spotify.seek(t);
    else el.currentTime = t;
  }

  load(song) {
    this.pause();
    spotify.forget();
    clearInterval(this.#tick);
    this.song = song;
    this.whole = !off && spotify.connected() && Boolean(song.id);
    if (!this.whole) this.#usePreview();
    this.#say('timeupdate');
  }
  #usePreview() {
    this.whole = false;
    if (el.src !== this.song.preview) el.src = this.song.preview;
    el.currentTime = 0;
  }

  /** Rejects if the browser wants another tap. If Spotify fails, the preview plays instead. */
  async play() {
    const job = this.#job;
    if (!this.whole) return el.play();
    spotify.activate();
    try {
      await spotify.play(this.song.id);
    } catch (e) {
      if (job !== this.#job || e.kind === 'tap') throw e;
      if (!this.whole) return el.play(); // a second tap already switched
      if (e.kind === 'off') off = true;
      toast(`${e.text || 'Spotify spielt gerade nicht.'} Es läuft die Vorschau.`);
      this.#usePreview();
      return el.play();
    }
    if (job !== this.#job) void spotify.pause(); // paused or left while it was loading
  }
  pause() {
    this.#job++;
    el.pause();
    void spotify.pause();
  }
}
export const audio = new Player();

let unlocked = false;
/** iOS only lets an element play after a tap; one silent play on the first tap unlocks it for good. */
export async function unlockAudio() {
  spotify.activate();
  if (unlocked) return;
  unlocked = true;
  try {
    el.src = SILENT;
    await el.play();
    el.pause();
  } catch {
    unlocked = false;
  }
}

/** Loads a song { id, preview }. Plays it only if asked to and the browser allows; returns whether it plays. */
export async function loadAudio(song, autoplay) {
  audio.load(song);
  if (!autoplay) return false;
  try {
    await audio.play();
    return !audio.paused;
  } catch {
    return false; // the browser wants a tap first
  }
}

export const stopAudio = () => audio.pause();

/** Tap on play or pause. */
export function toggleAudio() {
  if (!audio.paused) return audio.pause();
  if (audio.ended) audio.currentTime = 0;
  void audio.play().catch(() => toast('Tippe nochmal auf ▶'));
}

/** How much of the song is over (0 to 1) and what is left: seconds of a preview, minutes of a whole song. */
export function progress() {
  if (audio.whole && !audio.duration) return { part: 0, left: '♪', unit: 'ganzer Song' };
  const d = audio.duration || 30;
  const t = Math.min(audio.currentTime || 0, d);
  const s = Math.max(0, Math.ceil(d - t - 0.1)); // previews are 30.02 seconds long: do not start at 31
  return { part: t / d, left: audio.whole ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : String(s), unit: audio.whole ? 'ganzer Song' : 'Sekunden' };
}

/** After connecting or disconnecting: try Spotify again. */
export const spotifyChanged = () => (off = false);
