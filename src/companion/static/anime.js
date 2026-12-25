// Heads for the people who come from anime: big eyes, a pointed chin, hair in strands and flat
// shadows. Drawn for this app, not copied from any picture. Same measures as the heads in figures.js:
// the chin is at 100, 144.

const INK = "#1a1410";
const fill = (d, colour, more = "") => `<path d="${d}" fill="${colour}" ${more}/>`;
const line = (d, colour = INK, width = 2.5) => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const flat = (inner) => `<g stroke="none">${inner}</g>`;

const HAIR = {
  // Long waves, with a fringe that falls to one side.
  waves: {
    behind: "M100 20C56 18 44 56 50 92C53 114 36 126 38 150C40 168 26 178 20 202Q40 194 50 208Q62 190 76 202H126Q138 188 150 206Q160 192 180 200C174 178 160 168 162 150C164 126 147 114 150 92C156 56 144 18 100 20z",
    front: "M58 112C46 66 56 24 102 22C146 22 156 66 142 114C143 96 138 80 128 66C124 76 114 84 102 88C107 80 109 72 108 64C100 80 84 92 68 94C64 98 60 104 58 112z",
    folds: "M80 34Q66 48 62 74M112 32Q124 44 130 62M50 118Q56 140 46 162M150 118Q144 142 156 166M62 160Q58 180 64 192M138 160Q142 178 136 192",
    shine: "M72 54Q80 42 94 40M104 39Q120 40 130 52",
    side: "M78 30C44 44 48 88 44 112C40 136 20 146 24 168C26 184 12 192 8 208Q28 200 38 212Q48 194 62 206Q74 190 90 196C100 168 90 146 92 118C94 104 92 94 91 86C106 82 116 72 119 58C124 68 130 74 136 78C140 34 106 18 78 30z",
    sideFolds: "M86 38Q60 56 62 96Q62 124 46 146M104 34Q92 60 78 82M66 150Q50 172 54 194",
  },
  // Long and straight, off the forehead, with sunglasses pushed up.
  straight: {
    behind: "M100 20C54 18 44 60 48 98L38 206Q56 212 66 204H134Q146 212 162 206L152 98C156 60 146 18 100 20z",
    front: "M56 126C44 70 54 22 100 20C146 22 156 70 144 126C141 100 138 80 126 64Q114 54 99 52Q86 54 74 64C62 80 59 100 56 126z",
    folds: "M99 22Q100 38 99 52M84 26Q66 42 62 78M116 26Q134 42 138 78M52 120L48 192M148 120L152 192M62 150L60 198M138 150L140 198",
    shine: "M66 62Q72 46 84 40M116 40Q128 46 134 60",
    side: "M80 28C44 42 46 92 42 126L26 206Q56 214 88 204C96 168 90 132 92 104C100 88 118 72 134 66C132 32 104 18 80 28z",
    sideFolds: "M94 32Q60 56 62 110L52 192M116 38Q92 62 82 92L74 192",
  },
};

const eye = (look) =>
  flat(fill("M-11 3Q-10-13 1-14Q12-13 11 3Q9 12 0 12Q-9 12-11 3z", "#fff") +
    `<ellipse cx="1" cy="0" rx="7.5" ry="10.5" fill="${look.eye}"/><ellipse cx="1" cy="1" rx="3.8" ry="6" fill="${INK}"/>` +
    '<circle cx="-2" cy="-5" r="3" fill="#fff"/><circle cx="4.5" cy="5.5" r="1.6" fill="#fff"/>') +
  line("M-12 3Q-11-14 1-15Q12-14 12 2", INK, 3.6) + line("M-12 0l-5-4M-10-7l-5-5", INK, 2.6) + line("M-5 13Q0 14 5 13", INK, 1.4);
const shut = (up) => line(up ? "M-11 3Q0-11 11 3" : "M-11-2Q0 9 11-2", INK, 3.6) + line(up ? "M-11 3l-5-1" : "M-10-1l-5 3", INK, 2.4);
const at = (x, y, inner, more = "") => `<g transform="translate(${x} ${y}) ${more}">${inner}</g>`;

const MOUTHS = {
  smile: line("M84 122Q100 134 116 121", INK, 2.6) + line("M83 120l-2 3M117 119l2 3", INK, 2),
  calm: line("M91 124Q101 128 111 122", INK, 2.6),
  laugh: fill("M80 116Q100 124 120 116Q119 138 100 139Q81 138 80 116z", "#7d2430") + flat(fill("M83 118.5Q100 126 117 118.5L116 124Q100 130 84 124z", "#fff") + fill("M89 134Q100 125 111 134Q106 138 100 138Q93 138 89 134z", "#ef8585")),
  wow: '<ellipse cx="100" cy="125" rx="7" ry="9" fill="#7d2430"/>',
};

const lenses = '<path d="M66 44Q80 32 96 40L94 54Q78 58 68 54zM104 40Q120 32 134 44L132 54Q122 58 106 54z" fill="#6d4aa8"/>' + line("M95 43Q100 40 105 43") + line("M72 47l7-6M110 46l7-6", "#cbb4ef", 2.5);

export function animeHead(look, view, { turn = 0, up = 0, eyes, mouth }) {
  const hair = HAIR[look.anime];
  const neck = fill("M89 124h22v30q-11 12-22 0z", look.skin) + flat(fill("M89 134q11 14 22 2v8q-11 12-22 3z", look.shade));
  const shine = line(hair.shine, look.gleam, 4);
  const strands = line(hair.folds, look.fold, 2.4);
  if (view === "back") {
    return neck + fill(hair.behind, look.hair) + strands + line("M100 24Q98 60 100 104M78 60Q72 110 76 170M122 60Q128 110 124 170", look.fold, 2.4) + shine;
  }
  if (view === "side") {
    const face = fill("M78 60C92 40 126 44 131 72L130 84Q130 90 135 98L145 109Q143 113 135 113L135 119L131 122L133 127Q130 139 117 143Q102 145 84 124z", look.skin);
    const open = eyes === "open" || eyes === "wink";
    const lips = mouth === "laugh" ? fill("M134 119Q124 120 115 116Q117 133 130 132z", "#7d2430") : line("M133 123Q124 128 116 122", INK, 2.6);
    const lens = look.anime === "straight" ? '<path d="M108 40l24 6-2 13-17-3z" fill="#6d4aa8"/>' + line("M110 45L78 42", INK, 3) : "";
    return neck + face + flat(fill("M90 126Q104 138 118 143Q102 145 84 124z", look.shade)) +
      at(120, 97, open ? eye(look) : shut(eyes === "happy"), `scale(-.62 ${look.anime === "straight" ? 0.8 : 0.95})`) + line("M110 77Q119 70 128 75", look.brow, 3.4) + lips +
      fill(hair.side, look.hair) + line(hair.sideFolds, look.fold, 2.4) + line("M74 52Q82 40 96 36", look.gleam, 4) + lens;
  }
  const shape = "M63 82C62 48 138 48 137 82C138 106 129 122 115 135Q100 149 85 135C71 122 62 106 63 82z";
  const nose = look.anime === "straight" ? line(turn < 0 ? "M100 96Q95 108 94 112l6 1" : "M100 96Q105 108 106 112l-6 1", look.fold === "#fff" ? INK : "#8a5a42", 2.4) : line(turn < 0 ? "M99 107l-3 6 4 1" : "M101 107l3 6-4 1", "#8a5a42", 2.4);
  const two = { open: [eye(look), eye(look)], wink: [eye(look), shut(true)], happy: [shut(true), shut(true)], closed: [shut(false), shut(false)] }[eyes];
  const calm = look.anime === "straight" ? 0.8 : 1; // narrower eyes for a calmer look
  const features = at(81, 98, two[0], `scale(1 ${calm})`) + at(119, 98, two[1], `scale(-1 ${calm})`) +
    line("M70 77Q80 70 91 75M109 75Q120 70 130 77", look.brow, 3.4) + nose + MOUTHS[mouth] +
    `<g opacity=".6">${line("M69 114l3-5M75 115l3-5M122 115l3-5M128 114l3-5", "#e8836f", 2.2)}</g>`;
  // The fringe throws a shadow on the forehead.
  const shadow = flat(at(turn / 4, 7, `<path d="${hair.front}" fill="${look.shade}" clip-path="path('${shape}')"/>`));
  return neck + fill(shape, look.skin) + (look.anime === "waves" ? shadow : "") + at(turn, -up, features) +
    at(turn / 4, 0, fill(hair.front, look.hair) + line(hair.folds.split("M").slice(1, look.anime === "waves" ? 3 : 4).map((d) => `M${d}`).join(""), look.fold, 2.4) + shine + (look.anime === "straight" ? lenses : ""));
}

export const animeHair = (look) => fill(HAIR[look.anime].behind, look.hair) + line(HAIR[look.anime].folds.split("M").slice(-4).map((d) => `M${d}`).join(""), look.fold, 2.4);

// Arms, legs and body are longer and slimmer too.
export const SLIM = { arm: 19, leg: 25, hand: 11, shoulder: 35, hip: 31 };
export const slimTorso = (wide, long) => `M${-wide} 24Q${-wide + 5} 6-12 3H12Q${wide - 5} 6 ${wide} 24Q${wide - 4} 52 ${wide - 11} 76Q${wide - 6} 100 ${wide - 3} ${long}H${3 - wide}Q${6 - wide} 100 ${11 - wide} 76Q${4 - wide} 52 ${-wide} 24z`;
