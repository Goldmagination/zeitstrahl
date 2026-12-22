// "Nur digital": one phone goes round and is stack, timelines and scorer (rules in game.js).
// Spoiler rule: between drawing and the reveal nothing shows title, cover or year, and the
// hand-over screen shows only the next name.
import * as G from './game.js';
import { fromDeck, loadDeck } from './match.js';
import { $, audio, cardBack, cardFront, esc, keepAwake, loadAudio, show, stopAudio, store, toast, unlockAudio, vibrate } from './ui.js';

const KEY = 'zeitstrahl:game';
const SETUP = 'zeitstrahl:setup';
const DEFAULT_SETUP = { names: ['', ''], songs: 'all', decades: [], tokens: true, target: 10 };

let g = null; // the running game, saved after every step
let byN = {}; // card number -> card from deck.json (with its Spotify id)
let pick = null; // gap chosen on screen, not confirmed yet
let caller = null; // player who called "Hitster!" and is choosing a gap
let busy = false;
let shown = ''; // phase on screen, to scroll up only when it changes

export function savedGame() {
  const s = store.get(KEY);
  return s?.v === 1 && s.phase !== 'end' ? s : null;
}
const save = () => store.set(KEY, g);
const karten = (n) => `${n} ${n === 1 ? 'Karte' : 'Karten'}`;
/** German genitive of a name: Annas, but Linus’ and Max’. */
const gen = (name) => (/[sßxz]$/i.test(name) ? `${name}’` : `${name}s`);

async function ensureDeck() {
  if (Object.keys(byN).length) return true;
  const d = await loadDeck();
  byN = Object.fromEntries(Object.entries(d).map(([id, c]) => [c.n, { ...c, id }]));
  return Object.keys(byN).length > 0;
}

export async function openGame() {
  g = store.get(KEY);
  if (!g) return show('home');
  pick = null;
  caller = null;
  show('game');
  if (!(await ensureDeck())) {
    $('#game').innerHTML = '<p class="hint">Keine Verbindung. Die Kartenliste lädt nicht.</p><button class="btn primary huge" data-act="retry">Nochmal</button>';
    return;
  }
  void keepAwake(true);
  render();
}

// ------------------------------------------------------------ setup
let setup = { ...DEFAULT_SETUP, ...(store.get(SETUP) ?? {}) };

function renderNames() {
  $('#names').innerHTML = setup.names
    .map(
      (n, i) => `<div class="nameRow">
        <input type="text" data-name="${i}" value="${esc(n)}" placeholder="Person ${i + 1}" autocomplete="off" maxlength="16" enterkeyhint="next">
        <button class="btn ghost" type="button" data-remove="${i}" aria-label="entfernen" ${setup.names.length <= 2 ? 'disabled' : ''}>×</button>
      </div>`,
    )
    .join('');
  $('#addPlayer').disabled = setup.names.length >= 8;
}

async function renderPool() {
  for (const r of document.querySelectorAll('input[name=songs]')) r.checked = r.value === setup.songs;
  for (const r of document.querySelectorAll('input[name=tokens]')) r.checked = r.value === (setup.tokens ? '1' : '0');
  $('#target').textContent = String(setup.target);
  if (!(await ensureDeck())) {
    $('#poolInfo').textContent = 'Kartenliste lädt nicht. Internet da?';
    return;
  }
  const cards = Object.values(byN);
  const counts = {};
  for (const c of cards) counts[G.decadeOf(c.year)] = (counts[G.decadeOf(c.year)] ?? 0) + 1;
  $('#decades').hidden = setup.songs !== 'decades';
  $('#decades').innerHTML = Object.keys(counts)
    .sort()
    .map((d) => `<label><input type="checkbox" value="${d}" ${setup.decades.includes(Number(d)) ? 'checked' : ''}><span>${String(d).slice(2)}er · ${counts[d]}</span></label>`)
    .join('');
  const n = G.pool(cards, setup.songs, setup.decades).length;
  $('#poolInfo').textContent = `${n} ${n === 1 ? 'Song' : 'Songs'} im Stapel`;
}

function readNames() {
  setup.names = [...document.querySelectorAll('[data-name]')].map((i) => i.value.trim());
}

async function startGame() {
  readNames();
  const names = setup.names.map((n, i) => n || `Person ${i + 1}`);
  if (new Set(names.map((n) => n.toLowerCase())).size < names.length) return toast('Zwei Personen heißen gleich. Bitte unterscheiden.');
  if (!(await ensureDeck())) return toast('Die Kartenliste lädt nicht. Internet da?');
  const cards = G.pool(Object.values(byN), setup.songs, setup.decades);
  if (setup.songs === 'decades' && setup.decades.length === 0) return toast('Bitte mindestens ein Jahrzehnt wählen.');
  if (cards.length < names.length + 1) return toast(`Zu wenige Songs: ${cards.length} für ${names.length} Personen.`);
  store.set(SETUP, setup);
  void unlockAudio();
  g = G.newGame({ names, songs: setup.songs, decades: setup.decades, tokens: setup.tokens, target: setup.target }, Object.values(byN));
  save();
  void openGame();
}

// ------------------------------------------------------------ pieces
function scorebar() {
  return `<div class="scorebar">${g.players
    .map(
      (p, i) => `<button class="pchip${i === g.turn ? ' on' : ''}" data-show="${i}">
        <b>${esc(p.name)}</b><span>${p.cards.length}/${g.settings.target}${g.settings.tokens ? ` <i class="tok" aria-label="${p.tokens} Token">${'●'.repeat(p.tokens)}${'○'.repeat(Math.max(0, G.TOKENS_MAX - p.tokens))}</i>` : ''}</span>
      </button>`,
    )
    .join('')}</div>`;
}

/** A card of a timeline, drawn like the printed back (year from the game, the rest from the list). */
const back = (c, cls) => cardBack({ ...(byN[c.n] ?? {}), year: c.year, n: c.n }, cls);
const cardRow = (c, hl) => back(c, `tile${hl ? ' new' : ''}`);

function gapLabel(tl, i) {
  if (tl.length === 0) return 'hier';
  if (i === 0) return `vor ${tl[0].year}`;
  if (i === tl.length) return `nach ${tl[tl.length - 1].year}`;
  return `zwischen ${tl[i - 1].year} und ${tl[i].year}`;
}

/** A timeline, oldest on top. With gaps, each gap is a button; taken gaps show who lies there. */
function timeline(tl, { gaps = false, taken = new Map(), selected = null, highlight = null } = {}) {
  const out = [];
  for (let i = 0; i <= tl.length; i++) {
    if (gaps) {
      if (taken.has(i)) out.push(`<div class="gap taken"><span class="marker">${taken.get(i) === g.turn ? '?' : '●'}</span>${esc(g.players[taken.get(i)].name)}</div>`);
      else if (selected === i) out.push(`<button class="gap sel" data-gap="${i}">${cardFront('?', 'tiny')}<span>${gapLabel(tl, i)}</span></button>`);
      else out.push(`<button class="gap" data-gap="${i}">${gapLabel(tl, i)}</button>`);
    }
    if (i < tl.length) out.push(cardRow(tl[i], highlight === tl[i].n));
  }
  return `<div class="timeline">${out.join('')}</div>`;
}

/** The drawn card, face up like a printed front: the play button sits where the QR code would be. */
const minis = () => `<div class="front-player">
  ${cardFront('<button class="playbtn" data-act="toggle" id="gPlay" aria-label="Abspielen">▶</button>', 'sm')}
  <div class="fp-side"><span id="gLeft">30</span><small>Sekunden</small><div class="bar"><i id="gBar"></i></div></div>
</div>`;

function syncPlayer() {
  const b = $('#gPlay');
  if (!b) return;
  const playing = !audio.paused && !audio.ended;
  b.textContent = playing ? '❚❚' : '▶';
  b.setAttribute('aria-label', playing ? 'Pause' : 'Abspielen');
  const d = audio.duration || 30;
  const t = Math.min(audio.currentTime || 0, d);
  $('#gBar').style.width = `${(100 * t) / d}%`;
  $('#gLeft').textContent = String(Math.max(0, Math.ceil(d - t)));
}
for (const ev of ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata']) audio.addEventListener(ev, syncPlayer);

/** The song of the drawn card is loaded (after a reload it waits for a tap). */
function ensureSong() {
  const url = g.card?.preview;
  if (url && audio.src !== url) void loadAudio(url, false).then(syncPlayer);
}

// ------------------------------------------------------------ screens of a turn
function render() {
  const el = $('#game');
  const me = G.active(g);
  const tokens = g.settings.tokens;
  document.body.dataset.phase = g.phase;
  switch (g.phase) {
    case 'handover':
      el.innerHTML = `<div class="handover">
        <p class="kicker">Gib das Handy an</p>
        <h2 class="who">${esc(me.name)}</h2>
        <button class="btn primary huge" data-act="ready">Ich bin ${esc(me.name)}</button>
      </div>`;
      break;
    case 'turn':
      el.innerHTML = `${scorebar()}
        <p class="kicker">${esc(me.name)} ist dran</p>
        <button class="stackbtn" data-act="draw" aria-label="Karte ziehen">${cardFront(`<b>${g.stack.length}</b><small>im Stapel</small>`, 'stack')}</button>
        <button class="btn primary huge" data-act="draw">Karte ziehen</button>
        <p class="kicker">Dein Zeitstrahl</p>
        ${timeline(me.cards)}
        <button class="btn ghost" data-act="home">Pause · zum Start</button>`;
      break;
    case 'listen':
      el.innerHTML = `${scorebar()}${minis()}
        <p class="kicker">${esc(me.name)}: Wo gehört der Song hin?</p>
        ${timeline(me.cards, { gaps: true, selected: pick })}
        <button class="btn primary huge" data-act="place" ${pick === null ? 'disabled' : ''}>Hier einordnen</button>`;
      ensureSong();
      break;
    case 'named':
      el.innerHTML = `${scorebar()}${minis()}
        <div class="ask">
          <h2 class="title">Hat ${esc(me.name)} Titel und Interpret gesagt?</h2>
          <p class="small">Ob es stimmt, zeigt sich beim Aufdecken. Richtig genannt gibt ein Token, auch wenn die Karte falsch liegt.</p>
          <div class="row"><button class="btn primary" data-act="saidYes">Ja</button><button class="btn" data-act="saidNo">Nein</button></div>
        </div>`;
      ensureSong();
      break;
    case 'veto':
      if (caller !== null) {
        const taken = G.takenGaps(g);
        el.innerHTML = `${scorebar()}${minis()}
          <p class="kicker">${esc(g.players[caller].name)} ruft „Hitster!“</p>
          <p class="small">Wohin gehört der Song in ${esc(gen(me.name))} Zeitstrahl? Belegte Lücken sind gesperrt. Das Token ist danach weg.</p>
          ${timeline(me.cards, { gaps: true, taken, selected: pick })}
          <div class="row"><button class="btn" data-act="callCancel">Abbrechen</button><button class="btn primary" data-act="callPlace" ${pick === null ? 'disabled' : ''}>Token hinlegen</button></div>`;
      } else {
        const can = G.callers(g);
        const calls = g.card.calls;
        el.innerHTML = `${scorebar()}${minis()}
          <div class="ask">
            <h2 class="title">${calls.length ? 'Ruft noch jemand „Hitster!“?' : 'Hat jemand „Hitster!“ gerufen?'}</h2>
            <p class="small">${calls.length ? `Schon gerufen: ${calls.map((c) => esc(g.players[c.p].name)).join(', ')}. ` : ''}Wer zuerst gerufen hat, ist zuerst dran.</p>
            <div class="callers">${can.map((i) => `<button class="btn" data-caller="${i}">${esc(g.players[i].name)} <i class="tok">${'●'.repeat(g.players[i].tokens)}</i></button>`).join('')}</div>
            <button class="btn primary huge" data-act="noCall">${calls.length ? 'Niemand mehr: aufdecken' : 'Niemand: aufdecken'}</button>
          </div>`;
      }
      ensureSong();
      break;
    case 'reveal':
      el.innerHTML = revealHTML();
      break;
    case 'end':
      el.innerHTML = endHTML();
      break;
    default:
      g.phase = 'handover';
      return render();
  }
  const now = `${g.phase}:${g.turn}:${caller}`;
  if (now !== shown) window.scrollTo(0, 0);
  shown = now;
  syncPlayer();
}

function revealHTML() {
  const c = g.card;
  const me = G.active(g);
  const { winner, right } = c.result;
  let verdict;
  if (right) verdict = `Richtig! ${esc(me.name)} behält die Karte.`;
  else if (winner !== null) verdict = `Daneben. Aber ${esc(g.players[winner].name)} hat richtig gerufen und bekommt die Karte.`;
  else verdict = c.calls.length ? 'Daneben, und kein Rufer lag richtig. Die Karte ist weg.' : 'Daneben. Die Karte ist weg.';
  const spent = c.calls.length ? `<p class="small center-text">Token eingesetzt: ${c.calls.map((k) => esc(g.players[k.p].name)).join(', ')}</p>` : '';
  let named = '';
  if (c.named === 'said')
    named = `<div class="ask">
      <p><b>Hatte ${esc(me.name)} Titel und Interpret richtig?</b></p>
      <div class="row"><button class="btn primary" data-act="namedRight">Ja, +1 Token</button><button class="btn" data-act="namedWrong">Nein</button></div>
    </div>`;
  else if (c.named === 'right') named = `<p class="small center-text">+1 Token für ${esc(me.name)}${me.tokens >= G.TOKENS_MAX ? ' (mehr als 5 gehen nicht)' : ''}.</p>`;
  const holder = winner ?? null;
  return `${scorebar()}
    ${back(c, 'big flip')}
    <p class="verdict ${right || winner !== null ? 'good' : 'bad'}">${verdict}</p>
    ${spent}${named}
    ${holder !== null ? `<p class="kicker">${esc(gen(g.players[holder].name))} Zeitstrahl</p>${timeline(g.players[holder].cards, { highlight: c.n })}` : ''}
    <button class="btn primary huge" data-act="next" ${c.named === 'said' ? 'disabled' : ''}>Weiter</button>`;
}

function endHTML() {
  const order = g.players.map((p, i) => i).sort((a, b) => g.players[b].cards.length - g.players[a].cards.length || g.players[b].tokens - g.players[a].tokens);
  const lead = G.leaders(g);
  const head =
    g.endReason === 'empty'
      ? `Der Stapel ist leer. ${lead.length > 1 ? 'Gleichstand' : `Vorne: ${esc(g.players[lead[0]].name)}`}`
      : `${lead.map((i) => esc(g.players[i].name)).join(' und ')} ${lead.length > 1 ? 'gewinnen' : 'gewinnt'}!`;
  return `<div class="endscreen">
    <p class="kicker">Spielende</p>
    <h2 class="who">${head}</h2>
    <ol class="standings">${order.map((i) => `<li><button data-show="${i}"><b>${esc(g.players[i].name)}</b><span>${karten(g.players[i].cards.length)}${g.settings.tokens ? ` · ${g.players[i].tokens} Token` : ''}</span></button></li>`).join('')}</ol>
    <button class="btn primary huge" data-act="again">Nochmal, gleiche Runde</button>
    <button class="btn ghost" data-act="quit">Zum Start</button>
  </div>`;
}

// ------------------------------------------------------------ actions
async function drawCard() {
  if (busy) return;
  void unlockAudio();
  if (g.stack.length === 0) {
    g.phase = 'end';
    g.endReason = 'empty';
    save();
    return render();
  }
  busy = true;
  const c = G.draw(g);
  pick = null;
  $('#game').innerHTML = `${scorebar()}<div class="center loading">${cardFront('<span class="dots">…</span>', 'stack drawing')}<p class="hint">Karte wird gezogen…</p></div>`;
  try {
    const song = await fromDeck(byN[c.n].id);
    if (!song?.previewUrl) throw new Error('no preview');
    c.preview = song.previewUrl;
  } catch {
    G.undraw(g);
    busy = false;
    save();
    render();
    return toast('Der Song lädt nicht. Internet da? Nochmal ziehen.');
  }
  busy = false;
  save();
  render();
  await loadAudio(c.preview, document.body.dataset.screen === 'game'); // silent if someone went to the menu meanwhile
  syncPlayer();
}

function showTimeline(i) {
  const p = g.players[i];
  const sheet = $('#sheet');
  sheet.innerHTML = `<div class="panel" role="dialog" aria-label="Zeitstrahl von ${esc(p.name)}">
    <p class="kicker">${esc(p.name)} · ${karten(p.cards.length)}${g.settings.tokens ? ` · ${p.tokens} Token` : ''}</p>
    <div class="cardgrid">${p.cards.map((c) => back(c, 'mini')).join('')}</div>
    <button class="btn" data-close>Schließen</button>
  </div>`;
  sheet.hidden = false;
}

function act(name) {
  switch (name) {
    case 'ready':
      g.phase = 'turn';
      break;
    case 'draw':
      return void drawCard();
    case 'home':
      stopAudio();
      void keepAwake(false);
      return show('home');
    case 'toggle':
      if (audio.paused) {
        if (audio.ended) audio.currentTime = 0;
        void audio.play().catch(() => toast('Tippe nochmal auf ▶'));
      } else audio.pause();
      return;
    case 'place':
      if (pick === null) return;
      G.place(g, pick);
      pick = null;
      if (g.phase === 'reveal') vibrate(30);
      break;
    case 'saidYes':
    case 'saidNo':
      G.setNamed(g, name === 'saidYes');
      break;
    case 'callCancel':
      caller = null;
      pick = null;
      break;
    case 'callPlace':
      if (pick === null || caller === null) return;
      G.call(g, caller, pick);
      caller = null;
      pick = null;
      break;
    case 'noCall':
      G.noMoreCalls(g);
      vibrate(30);
      break;
    case 'namedRight':
    case 'namedWrong':
      G.confirmNamed(g, name === 'namedRight');
      break;
    case 'next':
      stopAudio();
      G.next(g);
      break;
    case 'again':
      g = G.again(g, Object.values(byN));
      break;
    case 'quit':
      store.remove(KEY);
      void keepAwake(false);
      return show('home');
    case 'retry':
      return void openGame();
    default:
      return;
  }
  save();
  render();
}

// ------------------------------------------------------------ wiring
export function initDigital() {
  renderNames();
  void renderPool();
  $('#names').addEventListener('input', readNames);
  $('#names').addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove]');
    if (!b || setup.names.length <= 2) return;
    readNames();
    setup.names.splice(Number(b.dataset.remove), 1);
    renderNames();
  });
  $('#names').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const next = e.target.closest('.nameRow')?.nextElementSibling?.querySelector('input');
    if (next) next.focus();
    else e.target.blur();
  });
  $('#addPlayer').addEventListener('click', () => {
    readNames();
    if (setup.names.length >= 8) return;
    setup.names.push('');
    renderNames();
    document.querySelector(`[data-name="${setup.names.length - 1}"]`)?.focus();
  });
  $('#songsSeg').addEventListener('change', (e) => {
    setup.songs = e.target.value;
    void renderPool();
  });
  $('#decades').addEventListener('change', () => {
    setup.decades = [...document.querySelectorAll('#decades input:checked')].map((i) => Number(i.value));
    void renderPool();
  });
  for (const r of document.querySelectorAll('input[name=tokens]')) r.addEventListener('change', () => (setup.tokens = r.value === '1'));
  $('#targetMinus').addEventListener('click', () => {
    setup.target = Math.max(2, setup.target - 1);
    $('#target').textContent = String(setup.target);
  });
  $('#targetPlus').addEventListener('click', () => {
    setup.target = Math.min(30, setup.target + 1);
    $('#target').textContent = String(setup.target);
  });
  $('#digitalGo').addEventListener('click', () => void startGame());
  $('#digitalBack').addEventListener('click', () => {
    readNames();
    show('mode');
  });

  $('#game').addEventListener('click', (e) => {
    const t = e.target.closest('[data-act],[data-gap],[data-caller],[data-show]');
    if (!t || t.disabled) return;
    if (t.dataset.show !== undefined) return showTimeline(Number(t.dataset.show));
    if (t.dataset.gap !== undefined) {
      pick = Number(t.dataset.gap);
      return render();
    }
    if (t.dataset.caller !== undefined) {
      caller = Number(t.dataset.caller);
      pick = null;
      return render();
    }
    act(t.dataset.act);
  });
  $('#sheet').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]') || !e.target.closest('.panel')) $('#sheet').hidden = true;
  });
}
