// The code that pairs a phone and a computer, and the locks made from it. See wifi.py.
//
// The code is read on one screen and typed on the other, so nobody on the Wi-Fi sees it. It has the
// end of the phone's address (4 letters) and a secret (12 letters, so too many to guess).
const LETTERS = "23456789ABCDEFGHJKMNPQRSTVWXYZ"; // none that look alike
const ROUNDS = 600_000;
export const PIECE = 3_000_000; // bytes

const word = (number, length) => Array.from({ length }, (_, i) => LETTERS[Math.floor(number / LETTERS.length ** (length - 1 - i)) % LETTERS.length]).join("");
const spell = (letters) => letters.match(/.{4}/g).join("-");

export function makeCode(address) {
  const [, , c, d] = address.split(".").map(Number);
  let secret = "";
  // Numbers above 239 would make some letters more likely than others.
  while (secret.length < 12) for (const n of crypto.getRandomValues(new Uint8Array(32))) if (n < 240 && secret.length < 12) secret += LETTERS[n % LETTERS.length];
  return spell(word(c * 256 + d, 4) + secret);
}

// null when it is not such a code.
export function readCode(typed) {
  const letters = typed.toUpperCase().replace(/[\s-]/g, "").replaceAll("O", "0").replace(/[IL]/g, "1");
  if (letters.length !== 16 || [...letters].some((letter) => !LETTERS.includes(letter))) return null;
  const place = [...letters.slice(0, 4)].reduce((sum, letter) => sum * LETTERS.length + LETTERS.indexOf(letter), 0);
  return place > 0xffff ? null : { code: spell(letters), end: `${place >> 8}.${place & 255}` };
}

// `secret` signs the requests (wifi.py) and `lock` closes what is sent. Neither gives away the other.
export async function pairFrom(code) {
  const typed = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode("TalkVerse over Wi-Fi 1"), iterations: ROUNDS }, typed, 512));
  return {
    secret: Array.from(bits.slice(0, 32), (byte) => byte.toString(16).padStart(2, "0")).join(""),
    lock: await crypto.subtle.importKey("raw", bits.slice(32), "AES-GCM", false, ["encrypt", "decrypt"]),
  };
}

// Says which piece of which parcel it is, so that nobody can mix or cut them.
const label = (shelf, id, number, pieces) => new TextEncoder().encode(`${shelf} ${id} ${number} ${pieces}`);

export async function closePiece(lock, piece, ...where) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: label(...where) }, lock, await piece.arrayBuffer());
  return new Blob([iv, box]);
}

export async function openPiece(lock, piece, ...where) {
  const bytes = await piece.arrayBuffer();
  return new Blob([await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: label(...where) }, lock, bytes.slice(12))]);
}
