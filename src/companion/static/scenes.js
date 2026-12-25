// Backdrops drawn in code, for cards, adventures and the rooms of a shared place.
// Each has a sky from one colour to another, and shapes on a 400 by 300 sheet. Only fixed text and
// numbers made here go into the markup.

const range = (count, make) => Array.from({ length: count }, (_, i) => make(i)).join("");
const box = (x, y, w, h, fill, more = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${more}/>`;
const disc = (x, y, r, fill, more = "") => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${more}/>`;
const shape = (d, fill, more = "") => `<path d="${d}" fill="${fill}" ${more}/>`;
const line = (d, colour, width = 3) => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round"/>`;

const SCENES = {
  room: ["#e8b88a", "#d99a72", () =>
    box(0, 232, 400, 68, "#8c5a41") + box(0, 228, 400, 6, "#f3d3b0") +
    box(228, 48, 116, 104, "#f8e2c4") + box(236, 56, 100, 88, "#6fa8b8") + disc(306, 84, 13, "#fbe9b7") +
    box(284, 56, 4, 88, "#f8e2c4") + box(236, 98, 100, 4, "#f8e2c4") +
    box(52, 70, 62, 48, "#b5694c") + shape("M58 112l16-22 12 14 10-10 14 18z", "#f3d3b0") +
    line("M170 0v52", "#8c5a41", 2) + shape("M146 78a24 24 0 0 1 48 0z", "#a8432f") + disc(170, 80, 6, "#fff3cf")],
  library: ["#5b3a2e", "#3d2620", (r) =>
    range(3, (row) => box(0, 78 + row * 74, 400, 8, "#8a5c43") +
      range(26, (i) => {
        const h = 40 + r(row * 40 + i) * 24;
        return box(4 + i * 15.4, 78 + row * 74 - h, 12.5, h, ["#b8573f", "#d8a657", "#4f7d72", "#c9b28c", "#7a4a6b"][Math.floor(r(i + row * 9) * 5)]);
      })) + box(0, 234, 400, 66, "#2b1a17") + line("M318 236L286 20M352 236L320 20", "#d8a657", 5) +
    range(6, (i) => line(`M${313 - i * 5} ${206 - i * 34}h34`, "#d8a657", 4))],
  lab: ["#bfe0dd", "#8fc3c4", () =>
    box(0, 206, 400, 14, "#f4fbfa") + box(0, 220, 400, 80, "#3d7480") + range(4, (i) => box(18 + i * 96, 234, 78, 50, "#4d8a95")) +
    box(40, 38, 150, 92, "#f4fbfa") + line("M56 110l22-34 20 18 26-44 22 30 28-20", "#d1603d", 4) +
    shape("M262 206l24-58v-34h20v34l24 58z", "#ffffff", 'opacity=".85"') + shape("M271 184l-9 22h68l-9-22z", "#d1603d") +
    disc(290, 176, 4, "#d1603d") + disc(303, 164, 3, "#d1603d") + box(214, 150, 14, 56, "#f4fbfa") + box(214, 176, 14, 30, "#e5b53d") +
    box(236, 140, 14, 66, "#f4fbfa") + box(236, 182, 14, 24, "#3d7480")],
  workshop: ["#c9b9a4", "#a08c78", () =>
    range(9, (i) => range(4, (j) => disc(30 + i * 42, 30 + j * 32, 2, "#7d6a58"))) +
    line("M70 40v64M58 40h24", "#4b3d34", 9) + shape("M126 38h40l-10 18h-8v52h-10V56h-8z", "#4b3d34") +
    disc(238, 72, 30, "#4b3d34") + disc(238, 72, 12, "#b5a38e") +
    range(8, (i) => `<rect x="232" y="34" width="12" height="14" fill="#4b3d34" transform="rotate(${i * 45} 238 72)"/>`) +
    shape("M300 44h56l-28 66z", "#c4562f") + box(0, 206, 400, 20, "#6d4630") + box(24, 226, 26, 74, "#573624") + box(350, 226, 26, 74, "#573624") +
    box(110, 176, 60, 30, "#c4562f") + box(126, 166, 28, 10, "#4b3d34")],
  sea: ["#f2b28c", "#f8dfb4", () =>
    disc(286, 132, 38, "#fff2cd") + box(0, 158, 400, 142, "#2b7a86") +
    range(6, (i) => box(262 - i * 5 + (i % 2) * 14, 166 + i * 15, 50 + i * 4, 3, "#f8dfb4", 'opacity=".7"')) +
    shape("M70 168h104l-18 28H90z", "#7a3428") + line("M120 168V72", "#7a3428", 5) + shape("M124 78l44 78h-44z", "#fdf6e6") + shape("M115 90l-30 66h30z", "#fdf6e6") +
    shape("M0 232q50-22 100 0t100 0 100 0 100 0v68H0z", "#1f5f6c") + shape("M0 262q50-18 100 0t100 0 100 0 100 0v38H0z", "#174b57")],
  space: ["#1b1d4a", "#4a2c66", (r) =>
    range(60, (i) => disc(r(i) * 400, r(i + 99) * 260, 0.7 + r(i + 7) * 1.5, "#fff6dc")) +
    disc(290, 96, 46, "#e08a5b") + shape("M246 84q46 24 90 6l2 10q-46 18-94-4z", "#c26a49") +
    `<ellipse cx="290" cy="98" rx="78" ry="13" fill="none" stroke="#f6d79a" stroke-width="5" transform="rotate(-14 290 98)" stroke-dasharray="172 60 200"/>` +
    shape("M0 262q200-52 400 0v38H0z", "#8f86b8") + disc(90, 270, 13, "#766da1") + disc(180, 256, 7, "#766da1") + disc(320, 272, 17, "#766da1")],
  city: ["#33416b", "#e2836a", (r) =>
    disc(92, 74, 22, "#ffe9bf") +
    range(12, (i) => box(i * 36 - 8, 110 + r(i) * 74, 38, 200, "#4d466f")) +
    range(9, (i) => {
      const y = 150 + r(i + 30) * 76;
      return box(i * 47 - 6, y, 44, 200, "#261f41") + range(8, (w) => (r(i * 8 + w) > 0.45 ? box(i * 47 + 2 + (w % 2) * 18, y + 12 + Math.floor(w / 2) * 22, 9, 11, "#ffd27a") : ""));
    })],
  garden: ["#bfe3e8", "#eaf3cf", (r) =>
    disc(330, 58, 24, "#ffdf80") + shape("M0 200q110-60 220-16t180-22v138H0z", "#8fbf6f") + shape("M0 240q140-40 400-6v66H0z", "#5e9a55") +
    box(84, 120, 13, 98, "#7c4f34") + disc(90, 104, 44, "#3f7f4c") + disc(58, 128, 27, "#4b8f56") + disc(124, 126, 29, "#4b8f56") +
    range(16, (i) => {
      const x = 160 + r(i) * 230, y = 238 + r(i + 50) * 46;
      return line(`M${x} ${y}v14`, "#35693f", 2) + disc(x, y, 5, ["#e4572e", "#f3a712", "#fff", "#c45baa"][i % 4]);
    })],
  stage: ["#3a1020", "#5a1830", () =>
    shape("M150 0h36l70 236H60z", "#ffe3a3", 'opacity=".22"') + shape("M230 0h36l84 236H160z", "#ffe3a3", 'opacity=".22"') +
    box(0, 230, 400, 70, "#a8693e") + range(8, (i) => box(i * 52, 230, 2, 70, "#85502d")) + `<ellipse cx="200" cy="246" rx="120" ry="15" fill="#ffe3a3" opacity=".5"/>` +
    range(4, (i) => shape(`M${i * 22} 0h24q-3 120 2 240h-28q4-120 2-240z`, i % 2 ? "#a81f3c" : "#c42a49") + shape(`M${400 - i * 22} 0h-24q3 120-2 240h28q-4-120-2-240z`, i % 2 ? "#a81f3c" : "#c42a49")) +
    range(10, (i) => shape(`M${i * 40} 0h40v26a20 20 0 0 1-40 0z`, i % 2 ? "#c42a49" : "#a81f3c")) + line("M0 1h400", "#e8b64c", 6)],
  ice: ["#8fb7dd", "#e6f1fa", (r) =>
    range(9, (i) => shape(`M${i * 50 - 20} 176l26-${50 + r(i) * 44} 26 ${50 + r(i) * 44}z`, "#5b87a8")) +
    box(0, 172, 400, 128, "#d6eaf7") + shape("M0 172h400v10H0z", "#fff") +
    line("M60 262q80-70 150-20t140-30M120 204q60 40 150 0", "#9fc3dc", 3) + `<ellipse cx="236" cy="232" rx="46" ry="15" fill="none" stroke="#9fc3dc" stroke-width="3"/>` +
    range(40, (i) => disc(r(i) * 400, r(i + 60) * 300, 1.5 + r(i + 20) * 2, "#fff"))],
  mountains: ["#f0a98a", "#f9e3bd", () =>
    disc(120, 96, 27, "#fff3d1") + shape("M0 220L88 96l60 74 74-116 90 122 42-40 46 58v106H0z", "#9a7fa3") + shape("M222 54l-28 44 20-8 12 12 12-14 16 10z", "#fff") + shape("M88 96l-18 25 16-5 8 8 10-9z", "#fff") +
    shape("M0 236q100-46 200-8t200-26v98H0z", "#5d5c86") + shape("M0 268q120-34 400 0v32H0z", "#3b3c62") +
    range(9, (i) => shape(`M${20 + i * 46} 284l12-34 12 34z`, "#2c2d4e"))],
  desert: ["#e98a5b", "#f9d58f", () =>
    disc(296, 84, 30, "#fff0c2") + shape("M36 190v-56h30v-16h54v34h28v38z", "#b45a3c") + shape("M0 202q120-44 220-6t180-20v124H0z", "#dd9a55") + shape("M0 246q170-52 400 4v50H0z", "#c27a3f") +
    line("M318 234v-62M318 208h-20v-20M318 198h18v-22", "#4b7a4a", 11)],
  cave: ["#241f3d", "#3f3161", (r) =>
    shape("M0 0h400v60l-34 34-24-40-34 66-30-60-40 34-26-44-36 74-34-66-40 40-30-50-32 66-40-34z", "#17132a") + shape("M0 300v-60l60-26 90 26 80-20 90 26 80-32v86z", "#17132a") +
    [[76, 218, "#5fd6c4"], [104, 224, "#8ae8d6"], [268, 224, "#e07ab8"], [296, 230, "#f0a3d0"], [186, 228, "#f3c85f"]].map(([x, y, c]) => shape(`M${x} ${y}l-13-16 9-34 12-10 11 14 3 32z`, c)).join("") +
    range(18, (i) => disc(r(i) * 400, 100 + r(i + 5) * 110, 1.6, "#d9fff7"))],
  train: ["#22335c", "#7c5a86", (r) =>
    range(24, (i) => disc(r(i) * 400, r(i + 31) * 90, 1.3, "#fff6dc")) + shape("M0 170q90-40 190-8t210-16v154H0z", "#2a2b4d") +
    box(40, 118, 290, 92, "#9b2f35") + box(40, 168, 290, 10, "#e8b64c") + range(6, (i) => box(56 + i * 45, 132, 31, 28, "#ffe3a3")) + shape("M330 118h30q24 40 14 92h-44z", "#9b2f35") + box(338, 134, 22, 22, "#ffe3a3") +
    range(7, (i) => disc(72 + i * 45, 214, 13, "#15162b") + disc(72 + i * 45, 214, 5, "#8d8fb0")) + box(0, 227, 400, 5, "#a9abc4") + range(14, (i) => box(i * 30, 232, 14, 9, "#57405c")) + box(0, 241, 400, 59, "#17182f")],
};
export const BACKDROPS = Object.keys(SCENES);

// The same seed always draws the same picture.
const chance = (seed) => (i) => {
  const x = Math.sin((i + 1) * 127.1 + seed * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

let made = 0;
export function scene(kind, seed = 1) {
  const [top, bottom, draw] = SCENES[kind] ?? SCENES.room;
  const holder = document.createElement("template");
  const id = `sky-${(made += 1)}`;
  holder.innerHTML = `<svg class="scene" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs><rect width="400" height="300" fill="url(#${id})"/>${draw(chance(seed))}</svg>`;
  return holder.content.firstChild;
}
