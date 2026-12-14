// Zeitstrahl: scan a song card, play its preview hidden, reveal only on purpose.
import { fromDeck, idForNumber, loadDeck, parseCode, resolve, searchManual } from './match.js';

const $ = (s) => document.querySelector(s);
const FIX = 'zeitstrahl:fix:';
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
const ERRORS = {
  notSpotify: 'Diesen Code kenne ich nicht. Probier die nächste Karte.',
  unknownCard: 'Diese Kartennummer steht nicht in eurer Kartenliste.',
  notTrack: 'Dieser Code zeigt auf ein Album oder eine Playlist, nicht auf einen Song.',
  short: 'Kurzlinks (spotify.link) gehen leider nicht. Die Karte braucht einen open.spotify.com-Link.',
  notFound: 'Zu dieser Karte gibt es keine Vorschau. Such den Song selbst, die Rückseite verrät ihn.',
  network: 'Keine Verbindung zum Internet. Nochmal versuchen?',
};

const store = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem(k) ?? 'null');
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* private mode: corrections last for this visit only */
    }
  },
};

let mode = 'play'; // 'play' or 'check'
let current = null; // { id, spotifyUrl, spotifyTitle, list, index }
let cards = 0;
let checked = 0;
let deckSize = 0;
const played = new Set();

// ------------------------------------------------------------ screens and small helpers
function show(name) {
  for (const s of document.querySelectorAll('section[data-screen]')) s.hidden = s.dataset.screen !== name;
  document.body.dataset.screen = name;
  window.scrollTo(0, 0);
  if (name === 'home') renderStats();
}
let toastTimer = 0;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
}
const vibrate = (p) => navigator.vibrate?.(p);
function renderStats() {
  const fixes = Object.keys(localStorage).filter((k) => k.startsWith(FIX)).length;
  const parts = [];
  if (deckSize) parts.push(`Kartenliste: ${deckSize} Songs`);
  if (cards) parts.push(`Gespielt: ${cards} ${cards === 1 ? 'Karte' : 'Karten'}`);
  if (fixes) parts.push(`Geprüft: ${fixes}`);
  $('#stats').textContent = parts.join(' · ');
}
let wake = null;
async function keepAwake(on) {
  try {
    if (on && !wake && 'wakeLock' in navigator) wake = await navigator.wakeLock.request('screen');
    if (!on && wake) {
      await wake.release();
      wake = null;
    }
  } catch {
    wake = null;
  }
}

// ------------------------------------------------------------ audio
const audio = new Audio();
audio.preload = 'auto';
let unlocked = false;
/** iOS only lets an element play after a tap; one silent play on the first tap unlocks it for good. */
async function unlockAudio() {
  if (unlocked) return;
  unlocked = true;
  try {
    audio.src = SILENT;
    await audio.play();
    audio.pause();
  } catch {
    unlocked = false;
  }
}
const ringFill = $('#ringFill');
const RING = 295.3;
function renderProgress() {
  const d = audio.duration || 30;
  const t = Math.min(audio.currentTime || 0, d);
  ringFill.style.strokeDashoffset = String(RING * (1 - t / d));
  $('#timeLeft').textContent = String(Math.max(0, Math.ceil(d - t)));
}
audio.addEventListener('timeupdate', renderProgress);
audio.addEventListener('play', () => {
  $('#disc').parentElement.parentElement.classList.add('playing');
  $('#pauseBtn').textContent = 'Pause';
  $('#tapPlay').hidden = true;
});
audio.addEventListener('pause', () => {
  $('#disc').parentElement.parentElement.classList.remove('playing');
  $('#pauseBtn').textContent = audio.ended ? 'Nochmal' : 'Weiter';
});
audio.addEventListener('ended', () => {
  $('#pauseBtn').textContent = 'Nochmal';
  vibrate(80);
});
async function startAudio(url) {
  audio.pause();
  audio.src = url;
  audio.currentTime = 0;
  renderProgress();
  try {
    await audio.play();
  } catch {
    $('#tapPlay').hidden = false; // the browser wants a tap first
  }
}
function stopAudio() {
  audio.pause();
  $('#disc').parentElement.parentElement.classList.remove('playing');
}

// ------------------------------------------------------------ camera
const video = $('#cam');
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
let stream = null;
let scanning = false;
let lastBad = '';
let detector = null;
if ('BarcodeDetector' in window) {
  try {
    detector = new window.BarcodeDetector({ formats: ['qr_code'] });
  } catch {
    detector = null;
  }
}

async function startScan() {
  show('scan');
  $('#scanHint').textContent = mode === 'check' ? 'Prüfmodus: Halte den QR-Code der Karte ins Feld.' : 'Halte den QR-Code der Karte ins Feld.';
  lastBad = '';
  void keepAwake(true);
  if (!navigator.mediaDevices?.getUserMedia) {
    $('#scanHint').textContent = 'Dieser Browser gibt keine Kamera frei. Füge den Link unten ein.';
    $('.manual').open = true;
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  } catch {
    $('#scanHint').textContent = 'Kein Kamerazugriff. Erlaube die Kamera in den Browser-Einstellungen oder füge den Link unten ein.';
    $('.manual').open = true;
    return;
  }
  video.srcObject = stream;
  await video.play().catch(() => undefined);
  scanning = true;
  void scanLoop();
}

function stopScan() {
  scanning = false;
  for (const t of stream?.getTracks() ?? []) t.stop();
  stream = null;
  video.srcObject = null;
}

async function detect() {
  if (detector) {
    try {
      const codes = await detector.detect(video);
      return codes[0]?.rawValue ?? null;
    } catch {
      detector = null;
    }
  }
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !window.jsQR) return null;
  const side = Math.min(vw, vh) * 0.8;
  const n = 480;
  canvas.width = n;
  canvas.height = n;
  ctx.drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, n, n);
  const img = ctx.getImageData(0, 0, n, n);
  return window.jsQR(img.data, n, n, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}

async function scanLoop() {
  while (scanning) {
    if (video.readyState >= 2) {
      const text = await detect();
      if (!scanning) return;
      if (text && handleCode(text)) return;
    }
    await new Promise((r) => setTimeout(r, 110));
  }
}

/** Returns true when the scan is done. Foreign codes only show a hint and scanning goes on. */
function handleCode(text) {
  const p = parseCode(text);
  if (p.error) {
    if (text !== lastBad) {
      lastBad = text;
      toast(ERRORS[p.error]);
      vibrate([40, 60, 40]);
    }
    return false;
  }
  stopScan();
  vibrate(60);
  void (p.n ? openNumber(p.n) : openCard(p.id));
  return true;
}

/** A printed card: its number leads to the song in the list. */
async function openNumber(n) {
  show('load');
  const id = await idForNumber(n);
  if (id) return openCard(id);
  current = null;
  showError(id === undefined ? 'network' : 'unknownCard');
}

// ------------------------------------------------------------ a card
async function openCard(id) {
  show('load');
  const spotifyUrl = `https://open.spotify.com/track/${id}`;
  const fix = store.get(FIX + id);
  try {
    const card = fix ? null : await fromDeck(id);
    if (fix) current = { id, spotifyUrl, spotifyTitle: fix.title, list: [fix], index: 0, fixed: true };
    else if (card) current = { id, spotifyUrl, spotifyTitle: card.title, list: [card], index: 0, deck: true };
    else {
      const r = await resolve(id);
      current = { id, spotifyUrl, spotifyTitle: r.spotifyTitle, list: r.candidates, index: 0 };
    }
  } catch (e) {
    const offline = !navigator.onLine || e?.name === 'TypeError' || e?.name === 'TimeoutError';
    current = { id, spotifyUrl, spotifyTitle: '', list: [], index: 0 };
    return showError(offline ? 'network' : 'notFound');
  }
  if (mode === 'check') return showFound();
  cards++;
  const again = played.has(id);
  played.add(id);
  $('#playKicker').textContent = again ? `Karte ${cards} · war schon dran` : `Karte ${cards}`;
  show('play');
  void startAudio(current.list[current.index].previewUrl);
}

function showError(kind) {
  stopAudio();
  $('#errText').textContent = ERRORS[kind];
  $('#errSearch').hidden = kind !== 'notFound';
  const link = $('#errSpotify');
  link.hidden = !current?.spotifyUrl;
  if (current?.spotifyUrl) link.href = current.spotifyUrl;
  show('err');
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The song card: in check mode right after the scan, in a game only after holding "Lösung". */
function showFound() {
  const c = current.list[current.index];
  const sure = current.fixed || c.sure;
  $('#checkKicker').textContent = mode === 'check' ? `Prüfen · Karte ${checked + 1}` : 'Lösung';
  $('#found').innerHTML = `
    <img src="${esc(c.cover)}" alt="">
    <div>
      <div class="year">${esc(c.year ?? '?')}</div>${c.original ? `<div class="orig">Original ${esc(c.original)}</div>` : ''}
      <div class="title">${esc(c.title)}</div>
      <div class="artist">${esc(c.artist)}</div>
    </div>
    <p class="note">${current.deck ? `Aus eurer Kartenliste${c.n ? ` (Nr. ${esc(c.n)})` : ''}, genau wie auf der Rückseite.` : `${current.fixed ? 'Von dir bestätigt.' : sure ? 'Cover passt zur Karte.' : '<span class="unsure">Unsicher:</span> vergleiche mit der Kartenrückseite.'} Das Jahr kommt von Apple Music, im Zweifel gilt die Karte.`}</p>`;
  $('#okBtn').textContent = mode === 'check' ? 'Stimmt, nächste Karte' : 'Weiter spielen';
  $('#okBtn').hidden = false;
  $('#otherBtn').disabled = current.list.length < 2;
  $('#checkHome').hidden = mode !== 'check';
  $('#searchForm').hidden = true;
  show('check');
}

function saveFix() {
  const c = current.list[current.index];
  store.set(FIX + current.id, c);
}

function nextCandidate() {
  current.index = (current.index + 1) % current.list.length;
  current.fixed = false;
  current.deck = false;
  saveFix();
  showFound();
  if (mode === 'play') void startAudio(current.list[current.index].previewUrl);
  toast('Gespeichert: dieses Handy merkt sich den neuen Song.');
}

async function runSearch(q) {
  const box = $('#results');
  box.textContent = 'Suche…';
  try {
    const list = await searchManual(q);
    if (list.length === 0) {
      box.textContent = 'Nichts gefunden. Anders schreiben?';
      return;
    }
    box.innerHTML = list
      .map((c, i) => `<button type="button" data-i="${i}"><img src="${esc(c.cover)}" alt=""><span><b>${esc(c.title)}</b>${esc(c.artist)} · ${esc(c.year ?? '')}</span></button>`)
      .join('');
    box.onclick = (e) => {
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      current.list = [list[Number(b.dataset.i)], ...current.list];
      current.index = 0;
      current.fixed = true;
      current.deck = false;
      saveFix();
      toast('Gespeichert: dieses Handy merkt sich den Song.');
      if (mode === 'play') {
        show('play');
        void startAudio(current.list[0].previewUrl);
      } else showFound();
    };
  } catch {
    box.textContent = 'Suche fehlgeschlagen. Internet da?';
  }
}

function openSearch() {
  if (document.body.dataset.screen !== 'check') {
    current.list = current.list ?? [];
    showFoundShell();
  }
  const f = $('#searchForm');
  f.hidden = false;
  $('#searchInput').value = current.spotifyTitle ?? '';
  $('#searchInput').focus();
  f.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
/** Check screen without a found song (nothing matched): only the search is useful there. */
function showFoundShell() {
  $('#checkKicker').textContent = 'Song selbst suchen';
  $('#found').innerHTML = '<p class="note" style="grid-column:1/-1">Tippe Interpret und Titel von der Kartenrückseite ein und wähle den richtigen Song.</p>';
  $('#otherBtn').disabled = true;
  $('#okBtn').hidden = mode !== 'check'; // in check mode it skips the card
  $('#okBtn').textContent = 'Überspringen';
  $('#checkHome').hidden = false;
  show('check');
}

// ------------------------------------------------------------ wiring
$('#scanBtn').addEventListener('click', () => {
  mode = 'play';
  void unlockAudio();
  void startScan();
});
$('#checkBtn').addEventListener('click', () => {
  mode = 'check';
  checked = 0;
  void unlockAudio();
  void startScan();
});
$('#scanCancel').addEventListener('click', () => {
  stopScan();
  void keepAwake(false);
  show('home');
});
$('#linkForm').addEventListener('submit', (e) => {
  e.preventDefault();
  void unlockAudio();
  const text = $('#linkInput').value.trim();
  if (/^\d{1,4}$/.test(text) && Number(text) > 0) {
    $('#linkInput').value = '';
    stopScan();
    return void openNumber(Number(text));
  }
  const p = parseCode(text);
  if (p.error) return toast(ERRORS[p.error]);
  $('#linkInput').value = '';
  handleCode(text);
});
$('#tapPlay').addEventListener('click', () => void audio.play());
$('#pauseBtn').addEventListener('click', () => {
  if (audio.paused) {
    if (audio.ended) audio.currentTime = 0;
    void audio.play();
  } else audio.pause();
});
$('#againBtn').addEventListener('click', () => {
  audio.currentTime = 0;
  void audio.play();
});
$('#nextBtn').addEventListener('click', () => {
  stopAudio();
  void unlockAudio();
  void startScan();
});

// "Lösung zeigen" only after holding, so nobody reveals the song by accident
let holdTimer = 0;
const reveal = $('#revealBtn');
const holdStart = (e) => {
  e.preventDefault();
  reveal.classList.add('pressing');
  holdTimer = setTimeout(() => {
    reveal.classList.remove('pressing');
    vibrate(30);
    showFound();
  }, 700);
};
const holdEnd = () => {
  clearTimeout(holdTimer);
  reveal.classList.remove('pressing');
};
reveal.addEventListener('pointerdown', holdStart);
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) reveal.addEventListener(ev, holdEnd);
reveal.addEventListener('contextmenu', (e) => e.preventDefault());

$('#okBtn').addEventListener('click', () => {
  if (mode === 'check') {
    if (current?.list.length && !current.deck) saveFix(); // list cards need no saving
    checked++;
    toast(`Karte ${checked} geprüft`);
    void startScan();
  } else show('play');
});
$('#otherBtn').addEventListener('click', nextCandidate);
$('#searchBtn').addEventListener('click', openSearch);
$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#searchInput').value.trim();
  if (q) void runSearch(q);
});
$('#checkHome').addEventListener('click', () => {
  stopAudio();
  void keepAwake(false);
  mode = 'play';
  show('home');
});
$('#errRetry').addEventListener('click', () => void startScan());
$('#errSearch').addEventListener('click', openSearch);
$('#errHome').addEventListener('click', () => {
  void keepAwake(false);
  show('home');
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && document.body.dataset.screen !== 'home') void keepAwake(true);
});

// A card scanned with the phone's own camera opens this page as …/#010
function cardFromAddress() {
  const m = /^#(\d{1,4})$/.exec(location.hash);
  if (!m || Number(m[1]) === 0) return;
  history.replaceState(null, '', location.pathname + location.search);
  stopScan();
  stopAudio();
  mode = 'play';
  void keepAwake(true);
  void openNumber(Number(m[1]));
}
window.addEventListener('hashchange', cardFromAddress);

renderStats();
cardFromAddress();
void loadDeck().then((d) => {
  deckSize = Object.keys(d).length;
  renderStats();
});
