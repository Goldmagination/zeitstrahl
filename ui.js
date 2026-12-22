// Small helpers shared by all screens: screens, toast, storage, card drawings.

export const $ = (s) => document.querySelector(s);

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const store = {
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
      /* private mode: kept for this visit only */
    }
  },
  remove(k) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* nothing stored */
    }
  },
};

/** Called with the screen name whenever a screen opens. */
export const onShow = [];
export function show(name) {
  for (const s of document.querySelectorAll('section[data-screen]')) s.hidden = s.dataset.screen !== name;
  document.body.dataset.screen = name;
  window.scrollTo(0, 0);
  for (const f of onShow) f(name);
}

let toastTimer = 0;
export function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), Math.max(2600, text.length * 60));
}

export const vibrate = (p) => navigator.vibrate?.(p);

/** The back of a card, drawn like the printed one: its colour, the year big, title, artist, number. */
export function cardBack(c, cls = '') {
  const colour = Number.isInteger(c.color) ? c.color : (c.n ?? 0) % 4;
  return `<div class="pcard c${colour} ${cls}">
    <b class="y">${esc(c.year ?? '?')}</b>
    <span class="t">${esc(c.title ?? '')}</span>
    <span class="a">${esc(c.artist ?? '')}</span>
    ${c.original ? `<i class="o">Original ${esc(c.original)}</i>` : ''}
    ${c.n ? `<small class="no">${String(c.n).padStart(3, '0')}</small>` : ''}
  </div>`;
}

/** The front of a card: the leaf frame of the printed cards, with something in the white middle. */
export const cardFront = (inner = '', cls = '') => `<div class="pfront ${cls}"><div class="mid">${inner}</div></div>`;

let wake = null;
export async function keepAwake(on) {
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
