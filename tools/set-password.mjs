#!/usr/bin/env node
// Encrypts the song list with the site's password: deck.json (stays on this computer) -> deck.enc.json (published).
//
//   node tools/set-password.mjs          set or change the password; also after every change of deck.json
//   node tools/set-password.mjs --open   the other way round: write deck.json from deck.enc.json
//
// With the same password as before the phones stay unlocked; with a new one everybody types it once.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const PLAIN = fileURLToPath(new URL('../deck.json', import.meta.url));
const LOCKED = fileURLToPath(new URL('../deck.enc.json', import.meta.url));
const ITERATIONS = 600_000;
const MIN = 8;

const b64 = (buf) => Buffer.from(buf).toString('base64');
const tidy = (text) => text.normalize('NFKC').trim().toLowerCase(); // same rule in lock.js
const stop = (text) => {
  console.error(text);
  process.exit(1);
};

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
if (process.stdin.isTTY) rl._writeToOutput = () => {}; // do not show what is typed
async function ask(question) {
  process.stdout.write(question);
  const { value, done } = await lines.next();
  process.stdout.write('\n');
  if (done) stop('Abgebrochen.');
  return tidy(value);
}

async function keyFor(password, salt, iterations) {
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** The list in deck.enc.json, or null if the password is another one. */
async function open(file, password) {
  const key = await keyFor(password, Buffer.from(file.salt, 'base64'), file.iterations);
  try {
    return Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(file.iv, 'base64') }, key, Buffer.from(file.data, 'base64')));
  } catch {
    return null;
  }
}

const old = existsSync(LOCKED) ? JSON.parse(readFileSync(LOCKED, 'utf8')) : null;

if (process.argv.includes('--open')) {
  if (!old) stop('deck.enc.json fehlt.');
  const plain = await open(old, await ask('Passwort: '));
  if (!plain) stop('Das Passwort stimmt nicht.');
  writeFileSync(PLAIN, plain);
  console.log('deck.json geschrieben.');
} else {
  if (!existsSync(PLAIN)) stop('deck.json fehlt. Zurückholen: node tools/set-password.mjs --open');
  const plain = readFileSync(PLAIN);
  const count = Object.keys(JSON.parse(plain).cards).length;
  const password = await ask(`Passwort für die Seite (mindestens ${MIN} Zeichen, Groß/Klein egal): `);
  if (password.length < MIN) stop(`Zu kurz, bitte mindestens ${MIN} Zeichen.`);
  if ((await ask('Nochmal zur Kontrolle: ')) !== password) stop('Die beiden Eingaben sind verschieden. Nichts geändert.');
  const same = old && (await open(old, password)) !== null;
  const salt = same ? Buffer.from(old.salt, 'base64') : crypto.getRandomValues(new Uint8Array(16));
  const iterations = same ? old.iterations : ITERATIONS;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(password, salt, iterations), plain);
  writeFileSync(LOCKED, `${JSON.stringify({ iterations, salt: b64(salt), iv: b64(iv), data: b64(data) })}\n`);
  console.log(`deck.enc.json geschrieben: ${count} Songs, ${same ? 'gleiches Passwort, die Handys bleiben offen' : 'neues Passwort, jedes Handy fragt einmal danach'}.`);
}
rl.close();
