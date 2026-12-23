// Zeitstrahl: play a card's song hidden, reveal only on purpose. Three ways to play:
// "cards" (printed cards, the phone only plays), "mixed" (printed cards plus a digital stack)
// and "digital" (one phone goes round, see digital.js).
import { hasKey } from './lock.js';
import { fromDeck, idForNumber, loadDeck, parseCode, resolve, searchManual } from './match.js';
import { audio, loadAudio, progress, spotifyChanged, stopAudio, toggleAudio, unlockAudio } from './player.js';
import * as spotify from './spotify.js';
import { $, cardBack, esc, keepAwake, onShow, show, store, toast, vibrate } from './ui.js';
import { initDigital, openGame, savedGame } from './digital.js';

const FIX = 'zeitstrahl:fix:';
const MODE = 'zeitstrahl:mode';
const MIXED = 'zeitstrahl:mixed';
const ERRORS = {
  notSpotify: 'Diesen Code kenne ich nicht. Probier die nächste Karte.',
  unknownCard: 'Diese Kartennummer steht nicht in eurer Kartenliste.',
  notTrack: 'Dieser Code zeigt auf ein Album oder eine Playlist, nicht auf einen Song.',
  short: 'Kurzlinks (spotify.link) gehen leider nicht. Die Karte braucht einen open.spotify.com-Link.',
  notFound: 'Zu dieser Karte gibt es keine Vorschau. Such den Song selbst, die Rückseite verrät ihn.',
  network: 'Keine Verbindung zum Internet. Nochmal versuchen?',
};
const MODE_NAMES = { cards: 'Nur Karten', mixed: 'Karten und digitaler Stapel', digital: 'Nur digital' };

let gameMode = store.get(MODE) ?? 'cards'; // which way of playing was chosen last
let scanMode = 'play'; // 'play' or 'check'
let current = null; // { id, spotifyUrl, spotifyTitle, list, index, deck?, digital? }
let cards = 0;
let checked = 0;
let deckSize = 0;
const played = new Set();

// ------------------------------------------------------------ home
function renderStats() {
  const fixes = Object.keys(localStorage).filter((k) => k.startsWith(FIX)).length;
  const parts = [];
  if (deckSize) parts.push(`Kartenliste: ${deckSize} Songs`);
  if (cards) parts.push(`Gespielt: ${cards} ${cards === 1 ? 'Karte' : 'Karten'}`);
  if (fixes) parts.push(`Geprüft: ${fixes}`);
  $('#spotifyBtn').hidden = !spotify.available();
  $('#spotifyBtn').textContent = spotify.connected() ? 'Spotify trennen' : 'Ganze Songs: Spotify verbinden';
  if (spotify.available()) $('#sourceInfo').textContent = 'Mit verbundenem Spotify Premium läuft der ganze Song von Anfang an, sonst eine 30-Sekunden-Vorschau von Apple Music.';
  if (spotify.connected()) parts.push('Spotify: ganze Songs');
  $('#stats').textContent = parts.join(' · ');
  const g = savedGame();
  $('#resumeBtn').hidden = !g;
  if (g) $('#resumeBtn').textContent = `Weiterspielen: ${g.players[g.turn].name} ist dran`;
  $('#startBtn').className = g ? 'btn huge' : 'btn primary huge';
  $('#startBtn').textContent = g ? 'Neues Spiel' : 'Spiel starten';
}
onShow.push((name) => {
  if (name === 'home') renderStats();
  if (name === 'hub') void renderHub();
});

/** Back to where the chosen way of playing continues. */
function goHub() {
  stopAudio();
  if (gameMode === 'digital' && savedGame()) return openGame();
  if (gameMode === 'digital') return show('home');
  show('hub');
}

// ------------------------------------------------------------ mixed mode: which numbers are printed
const parseRanges = (text) => {
  const out = new Set();
  const parts = String(text).replace(/\s*[-–]\s*/g, '-').split(/[\s,;]+/).filter(Boolean);
  for (const part of parts) {
    const m = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]);
    const b = Number(m[2] ?? m[1]);
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i);
  }
  return out;
};
const formatRanges = (nums) => {
  const s = [...nums].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > i ? `${s[i]}-${s[j]}` : String(s[i]));
    i = j;
  }
  return out.join(', ');
};
async function mixedState() {
  const deck = Object.values(await loadDeck());
  const saved = store.get(MIXED);
  const printed = saved?.printed ?? deck.filter((c) => c.printed !== false).map((c) => c.n);
  const printedSet = new Set(printed);
  const drawn = new Set(saved?.drawn ?? []);
  const digital = deck.map((c) => c.n).filter((n) => !printedSet.has(n));
  return { printed, drawn: [...drawn], digital, left: digital.filter((n) => !drawn.has(n)) };
}
async function openMixedSetup() {
  const st = await mixedState();
  $('#printedInput').value = formatRanges(st.printed);
  await updatePrintedInfo();
  show('setupMixed');
}
async function updatePrintedInfo() {
  const set = parseRanges($('#printedInput').value);
  const all = Object.values(await loadDeck()).map((c) => c.n);
  if (!set) {
    $('#printedInfo').textContent = 'Bitte nur Nummern und Bereiche, z. B. 1-120, 125.';
    return;
  }
  const inDeck = all.filter((n) => set.has(n)).length;
  $('#printedInfo').textContent = `Gedruckt: ${inDeck} · im digitalen Stapel: ${all.length - inDeck}`;
}
async function renderHub() {
  $('#hubKicker').textContent = MODE_NAMES[gameMode] ?? MODE_NAMES.cards;
  const mixed = gameMode === 'mixed';
  $('#drawBtn').hidden = !mixed;
  $('#hubSettings').hidden = !mixed;
  $('#hubInfo').textContent = mixed ? '' : 'Oder scannt die Karte einfach mit der Kamera-App.';
  if (!mixed) return;
  const st = await mixedState();
  $('#drawBtn').disabled = st.left.length === 0;
  $('#hubInfo').textContent =
    st.digital.length === 0
      ? 'Alle Songs sind gedruckt, der digitale Stapel ist leer.'
      : st.left.length === 0
        ? `Alle ${st.digital.length} digitalen Karten sind gezogen.`
        : `Im digitalen Stapel: noch ${st.left.length} von ${st.digital.length}. Blankokarte bereitlegen!`;
}
async function drawDigitalCard() {
  void unlockAudio();
  const st = await mixedState();
  if (st.left.length === 0) return void renderHub();
  const n = st.left[Math.floor(Math.random() * st.left.length)];
  store.set(MIXED, { printed: st.printed, drawn: [...st.drawn, n] });
  void openNumber(n, { digital: true });
}

// ------------------------------------------------------------ audio on the play screen
const ringFill = $('#ringFill');
const RING = 295.3;
function renderProgress() {
  const p = progress();
  ringFill.style.strokeDashoffset = String(RING * (1 - p.part));
  $('#timeLeft').textContent = p.left;
  $('#timeLeft').classList.toggle('long', p.left.length > 2);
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
/** Autoplay after a scan or a tap on "ziehen"; a card opened from a link waits for a tap. */
async function startAudio(autoplay = true) {
  const playing = await loadAudio({ id: current.id, preview: current.list[current.index].previewUrl }, autoplay);
  renderProgress();
  $('#tapPlay').hidden = playing;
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
  $('#scanHint').textContent = scanMode === 'check' ? 'Prüfmodus: Halte den QR-Code der Karte ins Feld.' : 'Halte den QR-Code der Karte ins Feld.';
  lastBad = '';
  void keepAwake(true);
  if (!navigator.mediaDevices?.getUserMedia) {
    $('#scanHint').textContent = 'Dieser Browser gibt keine Kamera frei. Tipp die Kartennummer unten ein.';
    $('.manual').open = true;
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    if (document.body.dataset.screen !== 'scan') return stopScan(); // left while the browser asked for the camera
  } catch {
    $('#scanHint').textContent = 'Kein Kamerazugriff. Erlaube die Kamera in den Browser-Einstellungen oder tipp die Kartennummer unten ein.';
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

/** A card by its number: printed cards, the digital stack and links like …/#042. */
async function openNumber(n, opts = {}) {
  show('load');
  const mine = ++opening;
  const id = await idForNumber(n);
  if (mine !== opening) return;
  if (id) return openCard(id, opts);
  current = null;
  showError(id === undefined ? 'network' : 'unknownCard');
}

// ------------------------------------------------------------ a card
let opening = 0; // counts up with every card and with "Menü": a card that loads too late does not pop up
async function openCard(id, { autoplay = true, digital = false } = {}) {
  show('load');
  const mine = ++opening;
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
    if (mine !== opening) return;
    const offline = !navigator.onLine || e?.name === 'TypeError' || e?.name === 'TimeoutError';
    current = { id, spotifyUrl, spotifyTitle: '', list: [], index: 0 };
    return showError(offline ? 'network' : 'notFound');
  }
  if (mine !== opening) return;
  current.digital = digital;
  if (scanMode === 'check') return showFound();
  cards++;
  const again = played.has(id);
  played.add(id);
  $('#playKicker').textContent = digital ? 'Digitale Karte · Blankokarte bereitlegen' : again ? `Karte ${cards} · war schon dran` : `Karte ${cards}`;
  $('#nextBtn').textContent = gameMode === 'cards' ? 'Nächste Karte' : 'Weiter';
  $('section[data-screen=play]').classList.toggle('front', digital); // a digital card shows the printed front
  show('play');
  void startAudio(autoplay);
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

/** The song card: in check mode right after the scan, in a game only after holding "Lösung". */
function showFound() {
  const c = current.list[current.index];
  const sure = current.fixed || c.sure;
  $('#checkKicker').textContent = scanMode === 'check' ? `Prüfen · Karte ${checked + 1}` : 'Lösung';
  const note = current.digital
    ? 'Schreib Jahr, Titel und Interpret mit Folienstift auf die Blankokarte. Liegt sie richtig, bleibt sie im Zeitstrahl.'
    : current.deck
      ? `Aus eurer Kartenliste${c.n ? ` (Nr. ${esc(c.n)})` : ''}, genau wie auf der Rückseite.`
      : `${current.fixed ? 'Von dir bestätigt.' : sure ? 'Cover passt zur Karte.' : '<span class="unsure">Unsicher:</span> vergleiche mit der Kartenrückseite.'} Das Jahr kommt von Apple Music, im Zweifel gilt die Karte.`;
  $('#found').className = current.digital ? 'found-card' : 'found';
  if (current.digital) $('#found').innerHTML = `${cardBack(c, 'big flip')}<p class="note">${note}</p>`;
  else $('#found').innerHTML = `
    <img src="${esc(c.cover)}" alt="">
    <div>
      <div class="year">${esc(c.year ?? '?')}</div>${c.original ? `<div class="orig">Original ${esc(c.original)}</div>` : ''}
      <div class="title">${esc(c.title)}</div>
      <div class="artist">${esc(c.artist)}</div>
    </div>
    <p class="note">${note}</p>`;
  $('#okBtn').textContent = scanMode === 'check' ? 'Stimmt, nächste Karte' : 'Weiter spielen';
  $('#okBtn').hidden = false;
  $('#otherBtn').disabled = current.list.length < 2;
  $('#checkHome').hidden = scanMode !== 'check';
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
  if (scanMode === 'play') void startAudio();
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
      if (scanMode === 'play') {
        show('play');
        void startAudio();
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
  $('#okBtn').hidden = scanMode !== 'check'; // in check mode it skips the card
  $('#okBtn').textContent = 'Überspringen';
  $('#checkHome').hidden = false;
  show('check');
}

// ------------------------------------------------------------ wiring
$('#startBtn').addEventListener('click', () => {
  void unlockAudio();
  show('mode');
});
$('#resumeBtn').addEventListener('click', () => {
  void unlockAudio();
  gameMode = 'digital';
  store.set(MODE, gameMode);
  openGame();
});
$('#menuBtn').addEventListener('click', () => {
  opening++;
  stopScan();
  stopAudio();
  void keepAwake(false);
  scanMode = 'play';
  $('#sheet').hidden = true;
  show('home'); // a digital game is saved after every step: "Weiterspielen" goes on where it was
});
$('#spotifyBtn').addEventListener('click', () => {
  if (!spotify.connected()) return void spotify.login();
  spotify.disconnect();
  spotifyChanged();
  renderStats();
  toast('Spotify ist getrennt. Es laufen wieder 30-Sekunden-Vorschauen.');
});
$('#modeBack').addEventListener('click', () => show('home'));
for (const b of document.querySelectorAll('.choice[data-mode]')) {
  b.addEventListener('click', () => {
    gameMode = b.dataset.mode;
    store.set(MODE, gameMode);
    scanMode = 'play';
    if (gameMode === 'cards') show('hub');
    else if (gameMode === 'mixed') void openMixedSetup();
    else show('setupDigital');
  });
}
$('#printedInput').addEventListener('input', () => void updatePrintedInfo());
$('#mixedGo').addEventListener('click', async () => {
  const set = parseRanges($('#printedInput').value);
  if (!set) return toast('Bitte nur Nummern und Bereiche, z. B. 1-120, 125.');
  const st = await mixedState();
  const printed = [...set].sort((a, b) => a - b);
  const same = formatRanges(printed) === formatRanges(st.printed);
  store.set(MIXED, { printed, drawn: same ? st.drawn : [] });
  show('hub');
});
$('#mixedBack').addEventListener('click', () => show('mode'));
$('#hubSettings').addEventListener('click', () => void openMixedSetup());
$('#hubBack').addEventListener('click', () => show('mode'));
$('#drawBtn').addEventListener('click', () => void drawDigitalCard());
$('#scanBtn').addEventListener('click', () => {
  scanMode = 'play';
  void unlockAudio();
  void startScan();
});
$('#checkBtn').addEventListener('click', () => {
  scanMode = 'check';
  checked = 0;
  void unlockAudio();
  void startScan();
});
$('#scanCancel').addEventListener('click', () => {
  stopScan();
  void keepAwake(false);
  if (scanMode === 'check') show('home');
  else goHub();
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
$('#tapPlay').addEventListener('click', toggleAudio);
$('#pauseBtn').addEventListener('click', toggleAudio);
$('#againBtn').addEventListener('click', () => {
  audio.currentTime = 0;
  if (audio.paused) toggleAudio();
});
$('#nextBtn').addEventListener('click', () => {
  stopAudio();
  void unlockAudio();
  if (gameMode === 'cards') void startScan();
  else goHub();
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
  if (scanMode === 'check') {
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
  scanMode = 'play';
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

// A card scanned with the phone's own camera opens this page as …/#042: straight to its player,
// whatever was open before. Playing waits for a tap (mobile browsers block sound without one).
function cardFromAddress() {
  const m = /^#(\d{1,4})$/.exec(location.hash);
  if (!m || Number(m[1]) === 0) return false;
  history.replaceState(null, '', location.pathname + location.search);
  stopScan();
  stopAudio();
  scanMode = 'play';
  void keepAwake(true);
  void openNumber(Number(m[1]), { autoplay: false });
  return true;
}

async function start() {
  document.body.classList.remove('locked');
  window.addEventListener('hashchange', cardFromAddress);
  const back = await spotify.finishLogin(); // null unless this is the way back from Spotify's login
  if (back) toast(back.text);
  if (spotify.connected())
    void spotify.connect().catch((e) => { // done now, so the first card starts quickly and a problem shows before the game
      if (e.kind === 'off') toast(e.text);
      renderStats();
    });
  initDigital();
  renderStats();
  if (!cardFromAddress() && gameMode === 'digital' && savedGame()) openGame(); // a reload mid-game
}
// A phone that knows the password starts at once; any other asks first and keeps the card's address until then.
const known = hasKey();
if (known) await start();
void loadDeck().then(async (d) => {
  if (!known) await start();
  deckSize = Object.keys(d).length;
  renderStats();
});
