// The API keys in a setup file, locked with the person's password. Without it nobody can read them.
// Only for pages from this device, because browsers have no such locks on plain web addresses.
const ROUNDS = 600_000; // slow on purpose, so that guessing takes long
export const SHORTEST = 8;

const out = (bytes) => btoa(String.fromCharCode(...bytes));
const back = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

async function lockOf(password, salt, rounds) {
  const typed = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, typed, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function lock(keys, password) {
  const [salt, iv] = [crypto.getRandomValues(new Uint8Array(16)), crypto.getRandomValues(new Uint8Array(12))];
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await lockOf(password, salt, ROUNDS), new TextEncoder().encode(JSON.stringify(keys)));
  return JSON.stringify({ rounds: ROUNDS, salt: out(salt), iv: out(iv), box: out(new Uint8Array(box)) });
}

// null when the password is wrong.
export async function unlock(text, password) {
  try {
    const { rounds, salt, iv, box } = JSON.parse(text);
    if (!(rounds <= 5_000_000)) return null;
    const open = await crypto.subtle.decrypt({ name: "AES-GCM", iv: back(iv) }, await lockOf(password, back(salt), rounds), back(box));
    return JSON.parse(new TextDecoder().decode(open));
  } catch {
    return null;
  }
}
