// Rules of the digital game: one phone goes round the table and is stack, timelines and scorer.
// Plain functions on a plain object, so the game sits in localStorage and survives a reload.
//
// A turn: draw -> listen and pick a gap -> (tokens) said title and artist? -> (tokens) who called
// "Hitster!", each caller picks another gap -> reveal: the card goes to the right person -> hand over.

export const TOKENS_START = 2;
export const TOKENS_MAX = 5;

export function shuffle(list, rnd = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const decadeOf = (year) => Math.floor(year / 10) * 10;

/** The cards (from deck.json) a game may use: all, only unprinted, only Christmas or some decades. */
export function pool(cards, songs, decades = []) {
  return cards.filter((c) => {
    if (songs === 'unprinted') return c.printed === false;
    if (songs === 'xmas') return c.xmas === true;
    if (songs === 'decades') return decades.includes(decadeOf(c.year));
    return true;
  });
}

/** settings: { names, songs, decades, tokens, target } */
export function newGame(settings, cards, rnd = Math.random) {
  const stack = shuffle(pool(cards, settings.songs, settings.decades), rnd).map((c) => ({ n: c.n, year: c.year }));
  const players = settings.names.map((name) => ({ name, cards: [], tokens: settings.tokens ? TOKENS_START : 0 }));
  for (const p of players) if (stack.length) p.cards.push(stack.pop()); // the start card, year open
  return { v: 1, settings, players, stack, turn: 0, phase: 'handover', card: null, endReason: null };
}

/** A card fits a gap if it is not earlier than the card before and not later than the card after. */
export function fits(timeline, gap, year) {
  return (gap === 0 || timeline[gap - 1].year <= year) && (gap === timeline.length || year <= timeline[gap].year);
}

function insertSorted(timeline, card) {
  const i = timeline.findIndex((c) => c.year > card.year);
  timeline.splice(i < 0 ? timeline.length : i, 0, { n: card.n, year: card.year });
}

export const active = (g) => g.players[g.turn];

export function draw(g) {
  if (g.stack.length === 0) return null;
  const top = g.stack.pop();
  g.card = { ...top, preview: null, gap: null, named: null, calls: [], result: null };
  g.phase = 'listen';
  return g.card;
}

/** Puts a drawn card back on top, e.g. when its song could not be loaded. */
export function undraw(g) {
  if (g.card) g.stack.push({ n: g.card.n, year: g.card.year });
  g.card = null;
  g.phase = 'turn';
}

/** Gaps of the active timeline that are taken: by the active player and by earlier callers. */
export function takenGaps(g) {
  const taken = new Map();
  if (g.card?.gap != null) taken.set(g.card.gap, g.turn);
  for (const c of g.card?.calls ?? []) taken.set(c.gap, c.p);
  return taken;
}

/** Players who may still call "Hitster!" this turn: not the active one, with a token, not called yet. */
export function callers(g) {
  if (!g.settings.tokens || !g.card) return [];
  const called = new Set(g.card.calls.map((c) => c.p));
  return g.players.map((p, i) => i).filter((i) => i !== g.turn && g.players[i].tokens > 0 && !called.has(i));
}

/** The active player confirmed a gap. */
export function place(g, gap) {
  g.card.gap = gap;
  g.phase = g.settings.tokens ? 'named' : 'reveal';
  if (g.phase === 'reveal') resolve(g);
}

/** Answer to "did they say title and artist?" (checked after the reveal). */
export function setNamed(g, said) {
  g.card.named = said ? 'said' : 'no';
  goVeto(g);
}

function goVeto(g) {
  if (callers(g).length) g.phase = 'veto';
  else {
    g.phase = 'reveal';
    resolve(g);
  }
}

/** A caller laid a token into another gap. The token is spent whatever happens. */
export function call(g, p, gap) {
  if (takenGaps(g).has(gap) || !callers(g).includes(p)) return false;
  g.players[p].tokens--;
  g.card.calls.push({ p, gap });
  goVeto(g);
  return true;
}

/** Nobody (else) called: reveal. */
export function noMoreCalls(g) {
  g.phase = 'reveal';
  resolve(g);
}

/** Who gets the card: the active player if right, else the first caller (in calling order) who is right. */
export function resolve(g) {
  const c = g.card;
  const tl = active(g).cards;
  let winner = null;
  if (fits(tl, c.gap, c.year)) winner = g.turn;
  else winner = c.calls.find((k) => fits(tl, k.gap, c.year))?.p ?? null;
  if (winner !== null) insertSorted(g.players[winner].cards, c);
  c.result = { winner, right: winner === g.turn };
}

/** After the reveal: did the named title and artist match? One token, up to the limit. */
export function confirmNamed(g, right) {
  if (g.card?.named !== 'said') return;
  g.card.named = right ? 'right' : 'wrong';
  const p = active(g);
  if (right) p.tokens = Math.min(TOKENS_MAX, p.tokens + 1);
}

export const leaders = (g) => {
  const best = Math.max(...g.players.map((p) => p.cards.length));
  return g.players.map((p, i) => i).filter((i) => g.players[i].cards.length === best);
};

/** Done with the reveal: either someone reached the target, the stack is empty, or the next one is up. */
export function next(g) {
  g.card = null;
  if (g.players.some((p) => p.cards.length >= g.settings.target)) {
    g.phase = 'end';
    g.endReason = 'target';
  } else if (g.stack.length === 0) {
    g.phase = 'end';
    g.endReason = 'empty';
  } else {
    g.turn = (g.turn + 1) % g.players.length;
    g.phase = 'handover';
  }
}

/** Same players and settings, freshly shuffled stack. */
export const again = (g, cards, rnd) => newGame(g.settings, cards, rnd);
