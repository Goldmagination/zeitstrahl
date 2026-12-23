// The password for the site. The song list is published only encrypted (deck.enc.json), so without
// the password there is nothing to play. Each phone asks once and keeps the key, not the password.
// Set or change the password: node tools/set-password.mjs
import { $, store } from './ui.js';

const KEY = 'zeitstrahl:key'; // { salt, key }: a new password means a new salt, old keys are then dropped
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const base64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));

/** Typed on a phone at a party: capitals and stray spaces do not matter. Same rule in tools/set-password.mjs. */
const tidy = (text) => text.normalize('NFKC').trim().toLowerCase();

async function loadFile() {
  const res = await fetch('./deck.enc.json', { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function deriveKey(text, file) {
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(tidy(text)), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(file.salt), iterations: file.iterations }, secret, 256);
}

/** The song list, or null if the key does not fit. */
async function decrypt(file, raw) {
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(file.iv) }, key, bytes(file.data));
  } catch {
    return null;
  }
  return JSON.parse(new TextDecoder().decode(plain));
}

let asking = null;
/** Covers the page with the password screen; resolves with the song list once the password is right. */
function askPassword() {
  asking ??= new Promise((resolve) => {
    const input = $('#lockInput');
    const button = $('#lockGo');
    const info = $('#lockInfo');
    document.body.classList.add('locked');
    $('#lock').hidden = false;
    $('#lockForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (button.disabled || !input.value.trim()) return;
      button.disabled = true;
      info.textContent = 'Moment…';
      try {
        const file = await loadFile();
        const raw = await deriveKey(input.value, file);
        const deck = await decrypt(file, raw);
        if (deck) {
          store.set(KEY, { salt: file.salt, key: base64(raw) });
          input.value = '';
          input.blur();
          $('#lock').hidden = true;
          document.body.classList.remove('locked');
          resolve(deck);
          return;
        }
        info.textContent = 'Das Passwort stimmt nicht.';
        input.select();
      } catch {
        info.textContent = 'Keine Verbindung zum Internet. Nochmal versuchen?';
      }
      button.disabled = false;
    });
  });
  return asking;
}

/** Has this phone been unlocked before? */
export const hasKey = () => Boolean(store.get(KEY));

/** The song list. Waits for the password if this phone does not have the right key. */
export async function openDeck() {
  const saved = store.get(KEY);
  if (!saved) return askPassword();
  const file = await loadFile();
  const deck = saved.salt === file.salt ? await decrypt(file, bytes(saved.key)) : null;
  if (deck) return deck;
  store.remove(KEY); // the password was changed
  return askPassword();
}
