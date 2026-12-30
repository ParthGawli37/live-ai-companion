// Backup files are ordinary ZIP files, so that any computer can look inside. Nothing is squeezed,
// because pictures and sound are small already. Reading also takes squeezed ones, such as a ZIP that
// GitHub or Windows made.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
function checksum(bytes) {
  let sum = 0xffffffff;
  for (const byte of bytes) sum = (sum >>> 8) ^ TABLE[(sum ^ byte) & 255];
  return (sum ^ 0xffffffff) >>> 0;
}

const UTF8 = 0x800;
// Numbers of 2 or 4 bytes, one after another.
function numbers(...list) {
  const view = new DataView(new ArrayBuffer(list.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of list) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return view.buffer;
}

// `files` gives [name, blob] pairs and may take its time for each.
export async function makeZip(files) {
  const [parts, index] = [[], []];
  let [at, count] = [0, 0];
  for await (const [name, blob] of files) {
    const letters = new TextEncoder().encode(name);
    const about = [[2, 20], [2, UTF8], [2, 0], [2, 0], [2, 33], [4, checksum(new Uint8Array(await blob.arrayBuffer()))], [4, blob.size], [4, blob.size], [2, letters.length], [2, 0]];
    const head = numbers([4, 0x04034b50], ...about);
    parts.push(head, letters, blob);
    index.push(numbers([4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), letters);
    at += head.byteLength + letters.length + blob.size;
    count += 1;
  }
  const size = index.reduce((sum, part) => sum + part.byteLength, 0);
  if (at + size > 0xffffffff || count > 0xffff) throw new Error("This is too much for one file.");
  parts.push(...index, numbers([4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count], [4, size], [4, at], [2, 0]));
  return new Blob(parts, { type: "application/zip" });
}

const BROKEN = "This is not a backup file, or it is damaged.";

// Name → a function that resolves to the file as a blob. Folders are left out.
export async function readZip(blob) {
  const view = async (from, to) => new DataView(await blob.slice(from, to).arrayBuffer());
  const start = Math.max(0, blob.size - 65_557);
  const end = await view(start, blob.size);
  let last = end.byteLength - 22;
  while (last >= 0 && end.getUint32(last, true) !== 0x06054b50) last -= 1;
  if (last < 0) throw new Error(BROKEN);
  const [size, from] = [end.getUint32(last + 12, true), end.getUint32(last + 16, true)];
  if (from + size > blob.size) throw new Error(BROKEN);
  const index = await view(from, from + size);
  const files = new Map();
  for (let at = 0; at + 46 <= size; ) {
    if (index.getUint32(at, true) !== 0x02014b50) throw new Error(BROKEN);
    const [way, sum] = [index.getUint16(at + 10, true), index.getUint32(at + 16, true)];
    const [packed, whole] = [index.getUint32(at + 20, true), index.getUint32(at + 24, true)];
    const long = index.getUint16(at + 28, true);
    const place = index.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(index.buffer, at + 46, long));
    at += 46 + long + index.getUint16(at + 30, true) + index.getUint16(at + 32, true);
    if (name.endsWith("/")) continue;
    files.set(name, async () => {
      const head = await view(place, place + 30);
      const inside = place + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      let file = blob.slice(inside, inside + packed);
      if (way === 8) file = await new Response(file.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
      else if (way !== 0) throw new Error(BROKEN);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.length !== whole || checksum(bytes) !== sum) throw new Error(BROKEN);
      return new Blob([bytes]);
    });
  }
  return files;
}
