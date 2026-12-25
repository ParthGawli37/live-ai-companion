// Heads for the people who come from anime: big eyes, a pointed chin, hair in strands and flat
// shadows. Drawn for this app after the look of the show. Same measures as the heads in figures.js:
// the chin is at 100, 144.

const INK = "#1a1410";
const fill = (d, colour, more = "") => `<path d="${d}" fill="${colour}" ${more}/>`;
const line = (d, colour = INK, width = 2.5) => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const flat = (inner) => `<g stroke="none">${inner}</g>`;

const HAIR = {
  // Nami: long waves, a fringe in pointed strands and a loose lock on each side.
  waves: {
    behind: "M100 21C54 20 38 58 44 96C48 122 34 136 34 158C34 178 24 186 18 206Q38 198 48 211Q60 194 76 205H124Q140 194 152 211Q162 198 182 206C176 186 166 178 166 158C166 136 152 122 156 96C162 58 146 20 100 21z",
    front: "M67 138Q59 118 61 91L50 93Q41 78 45 60C52 33 76 21 100 21C124 21 148 33 155 60Q159 78 150 93L139 91Q141 118 133 138Q138 112 134 86L130 66Q130 74 126 79Q120 62 109 49Q108 64 105 77Q93 62 88 40Q83 60 73 82Q71 72 73 62Q65 84 65 104Q65 120 67 138z",
    locks: "M62 112C62 142 70 156 62 172C54 188 72 194 62 212C80 200 66 188 74 174C82 158 71 146 66 112zM138 112C138 142 130 156 138 172C146 188 128 194 138 212C120 200 134 188 126 174C118 158 129 146 134 112z",
    folds: "M88 40Q84 32 86 26M109 49Q106 38 108 28M73 62Q76 50 82 42M130 66Q126 50 118 40M52 66Q48 90 54 112M148 66Q152 90 146 112M44 134Q46 154 36 176M156 134Q154 154 164 176M50 146Q54 172 48 196M150 146Q146 172 152 196",
    ticks: "M66 40l-8 12M71 38l-8 13M76 36l-7 12M81 34l-5 10M92 28v11M96 27v12M100 27l1 10M118 32l7 11M123 34l7 11M128 37l7 11M133 41l6 10",
    side: "M78 28C44 40 40 86 44 112C40 136 20 146 24 168C26 184 12 192 8 208Q28 200 38 212Q48 194 62 206Q74 190 90 196C100 168 90 146 92 118L91 90L99 74Q100 88 104 92Q110 78 112 64Q117 80 124 84Q124 70 123 60Q128 72 136 80C141 36 108 16 78 28z",
    sideFolds: "M86 38Q60 56 62 96Q62 124 46 146M112 64Q108 48 100 38M123 60Q120 46 112 36M66 150Q50 172 54 194M99 74Q96 60 90 50",
    sideTicks: "M72 40l-9 13M78 37l-9 14M84 35l-8 13M102 30l5 11M108 31l6 11M114 34l6 10",
  },
  // Robin: long dark hair off a high forehead, with a jagged hairline.
  straight: {
    behind: "M100 20C52 20 44 62 48 98C50 132 34 144 24 166C16 184 18 200 10 218Q30 210 42 218Q54 206 70 212H130Q146 206 158 218Q170 210 190 218C182 200 184 184 176 166C166 144 150 132 152 98C156 62 148 20 100 20z",
    front: "M72 146Q62 128 62 92L51 95Q44 82 47 66C54 35 76 20 100 20C124 20 146 35 153 66Q156 82 149 95L138 92Q139 128 129 146Q138 118 133 72Q132 60 129 52L123 41L119 50L115 42L111 46L108 38L103 47L100 40L97 44L92 39L89 49L85 41L82 45L78 41Q69 52 67 76C65 100 67 124 72 146z",
    locks: "M63 112C62 148 74 164 66 184C60 200 72 206 62 224C84 212 74 200 80 184C86 162 71 146 68 112zM137 112C138 148 126 164 134 184C140 200 128 206 138 224C116 212 126 200 120 184C114 162 129 146 132 112z",
    folds: "M78 41Q86 30 100 30Q114 30 123 41M54 78Q52 100 56 118M146 78Q148 100 144 118M46 130Q46 150 34 172M154 130Q154 150 166 172M52 146Q50 176 42 204M148 146Q150 176 158 204",
    ticks: "M57 58l-5 13M62 56l-5 13M67 54l-4 12M136 54l5 12M141 56l4 13M146 60l3 12M50 126l-4 13M55 128l-4 14M150 126l4 13M145 128l4 14M44 170l-5 14M50 172l-4 14M156 170l5 14M150 172l4 14",
    side: "M80 24C46 36 42 90 44 120C38 146 20 156 20 180C20 196 12 204 6 216Q26 210 38 218Q50 204 64 212Q78 200 90 206C102 172 92 142 93 112C96 88 110 66 126 57L122 52L126 48L121 44L124 39C112 22 96 18 80 24z",
    sideFolds: "M90 32Q58 54 60 104Q60 134 42 160M112 36Q88 56 80 96M66 146Q56 176 52 204M82 130Q86 166 76 198",
    sideTicks: "M66 56l-5 13M71 53l-5 14M76 51l-4 13M50 130l-5 14M55 132l-5 15M46 172l-5 14M52 174l-5 14",
  },
};

// Pupil and iris are the same way round in both eyes, so the light comes from one side.
const iris = (look, wide, high) =>
  `<ellipse cx="0" cy="0" rx="${wide}" ry="${high}" fill="${look.eye}" stroke="${INK}" stroke-width="1.6"/>` +
  flat(`<path d="M${-wide} 0A${wide} ${high} 0 0 1 ${wide} 0Q0 ${high * 0.55} ${-wide} 0z" fill="${INK}" opacity=".55"/><ellipse cx="0" cy="0" rx="${wide * 0.5}" ry="${high * 0.52}" fill="${INK}"/>` +
    `<circle cx="${-wide * 0.42}" cy="${-high * 0.42}" r="${wide * 0.34}" fill="#fff"/>`);
// The left eye. `side` is -1 for the right one.
function eye(look, side) {
  const turned = (inner) => `<g transform="scale(${side} 1)">${inner}</g>`;
  if (look.anime === "waves") {
    return turned(flat('<ellipse cx="0" cy="1" rx="11.5" ry="11.5" fill="#fff"/>') + line("M-9 9Q0 15 9 8", INK, 1.2)) + at(0, 1, iris(look, 7.4, 8)) +
      turned(line("M-12 3Q-12-10 0-11.5Q7-12 10.5-7", INK, 2.2) + flat(fill("M-12-1l-6-3.5 7.5-1zM-10.5-5l-5.5-6 8 2.5zM-6-9l-3-8 6 6.5zM0-10l1-8 3 8zM6-10l4.5-6 0 8z", INK)));
  }
  return turned(flat(fill("M-13 1Q-7-9 2-9Q10-8 12 3Q7 8 0 8Q-8 8-13 1z", "#fff")) + line("M-6 8Q1 10 9 6", INK, 1.2)) + iris(look, 6.6, 7.2) +
    turned(line("M-14 0Q-7-9 2-9.5Q9-9 12 0", INK, 1.9) + flat(fill("M-13 1l-9-3 11-1.5zM-11-3l-7-6 9.5 3zM-7-6.5l-5-8 8 6zM-1-8.5l-1-8 4.5 8zM5-8.5l3-6.5 1 8z", INK)) + line("M-8-13Q1-17 9-11", INK, 0.9));
}
const shut = (look, up, side) => `<g transform="scale(${side} 1)">${line(up ? "M-11 4Q0-9 11 4" : "M-11-1Q0 8 11-1", INK, 3)}${flat(fill(up ? "M-11 4l-7-1 8-4zM-8 0l-5-6 8 3z" : "M-11-1l-7 2 9 2zM-8 3l-5 5 8-2z", INK))}</g>`;
const at = (x, y, inner, more = "") => `<g transform="translate(${x} ${y}) ${more}">${inner}</g>`;

const LAUGH = fill("M82 117Q100 123 118 117Q117 137 100 138Q83 137 82 117z", "#8a2c34") + flat(fill("M85 119.5Q100 124.5 115 119.5L114 124Q100 128 86 124z", "#fff") + fill("M90 133Q100 125 110 133Q106 137 100 137Q94 137 90 133z", "#ee8a88"));
const lower = line("M96 135Q100 136.5 104 135", "#7c4036", 2.2);
const MOUTHS = {
  waves: { smile: line("M85 122Q100 132 115 121", INK, 1.9) + lower, calm: line("M88 125Q100 121 112 125", INK, 1.9) + lower, laugh: LAUGH, wow: '<ellipse cx="100" cy="126" rx="6.5" ry="7.5" fill="#8a2c34"/>' },
  straight: {
    smile: fill("M89 125Q95 125 100 126Q106 125 111 124Q107 132 100 133Q93 132 89 125z", "#eda394", 'stroke="none"') + line("M88 125Q100 131 112 123.5", INK, 1.7) + lower,
    calm: fill("M90 127Q95 124 100 125Q105 124 110 127Q106 133 100 133Q94 133 90 127z", "#eda394", 'stroke="none"') + line("M89 128Q100 125 111 128", INK, 1.7) + lower,
    laugh: `<g transform="translate(100 126) scale(.82) translate(-100 -126)">${LAUGH}</g>`,
    wow: '<ellipse cx="100" cy="128" rx="5.5" ry="6.5" fill="#8a2c34"/>',
  },
};

const FACES = {
  waves: { shape: "M61 80Q59 110 71 125Q85 145 100 146Q115 145 129 125Q141 110 139 80Q136 38 100 36Q64 38 61 80z", eyes: [78.5, 121.5, 99], ears: 104, pearl: true },
  straight: { shape: "M66 66Q63 104 73 121Q84 140 100 146Q116 140 127 121Q137 104 134 66Q130 34 100 32Q70 34 66 66z", eyes: [79.5, 120.5, 101], ears: 105 },
};
const ear = (look, side, y, pearl) =>
  at(100 + side * 41, y, fill("M-3-15Q9-19 11-6Q12 6 5 14Q0 18-4 12z", look.skin) + line("M1-10Q7-11 7-4Q7 3 1 8M1-3Q4-2 2 4", look.shade, 1.8) + (pearl ? '<circle cx="2" cy="19" r="3.4" fill="#fffaf0"/>' : ""), `scale(${side} 1)`);

let made = 0;
export function animeHead(look, view, face) {
  return `<g stroke-width="1.4">${drawHead(look, view, face)}</g>`;
}

function drawHead(look, view, { turn = 0, up = 0, eyes, mouth }) {
  const hair = HAIR[look.anime];
  const waves = look.anime === "waves";
  const neck = fill("M88 122h24v34q-12 11-24 0z", look.skin) + flat(fill("M89 128h22v18q-11 13-22 0z", look.shade));
  const ticks = (d) => line(d, look.gleam, 1.5);
  if (view === "back") {
    return neck + fill(hair.behind, look.hair) + line(hair.folds, look.fold, 1.3) + line("M100 24Q98 60 100 104M80 56Q72 110 78 176M120 56Q128 110 122 176", look.fold, 1.3) + ticks(hair.ticks);
  }
  if (view === "side") {
    const skin = fill(waves
      ? "M78 60C92 38 128 44 131 72Q130 84 133 94L144 109Q143 113 136 113L136 119L132 122L134 128Q131 141 117 145Q101 146 84 124z"
      : "M76 60C88 28 126 34 131 64Q130 84 133 92L146 113Q144 117 136 116L136 122L132 125L134 131Q130 142 116 146Q100 146 82 124z", look.skin);
    const open = eyes === "open" || eyes === "wink";
    const lips = mouth === "laugh" ? fill("M135 120Q124 121 115 117Q117 134 131 133z", "#8a2c34") : line(waves ? "M134 122Q126 127 117 121" : "M134 125Q126 129 119 125", INK, 1.9);
    return neck + skin + flat(fill("M88 124Q104 138 118 144Q102 147 84 124z", look.shade)) + at(120, waves ? 98 : 100, open ? eye(look, -1) : shut(look, eyes === "happy", -1), "scale(.62 .95)") +
      line(waves ? "M110 78Q119 72 128 78" : "M109 85Q119 82 129 88", look.brow, 1.8) + lips + ear(look, -1, waves ? 104 : 105, waves).replace("translate(59", "translate(92") + fill(hair.side, look.hair) + line(hair.sideFolds, look.fold, 1.3) + ticks(hair.sideTicks);
  }
  const { shape, eyes: [left, right, level], ears, pearl } = FACES[look.anime];
  const two = { open: [eye(look, 1), eye(look, -1)], wink: [eye(look, 1), shut(look, true, -1)], happy: [shut(look, true, 1), shut(look, true, -1)], closed: [shut(look, false, 1), shut(look, false, -1)] }[eyes];
  // One flat shadow beside the nose, and a thin line for the bridge.
  const nose = waves
    ? flat(fill("M89 86L99 91V111Q91 111 91 101z", look.shade, 'opacity=".75"')) + line("M99 93V110M103.5 113h.1", INK, 1.1)
    : flat(fill("M85 93Q95 92 99 101V119Q90 118 88 108z", look.shade, 'opacity=".75"')) + line("M100 99V117l-2.5 2M104 118h.1", INK, 1.1);
  const brows = waves ? "M66 80Q76 74 88 79M112 79Q124 74 134 80" : "M64 91Q78 86 92 92M108 92Q122 86 136 91";
  const blush = waves ? line("M70 116l2-4M74 117l2-4M78 118l2-4M122 118l2-4M126 117l2-4M130 116l2-4", "#fff", 1.5) : "";
  const features = nose + at(left, level, two[0], "scale(.88)") + at(right, level, two[1], "scale(.88)") + line(brows, look.brow, waves ? 1.8 : 1.5) + MOUTHS[look.anime][mouth] + blush;
  // The fringe throws a shadow on the forehead. Nothing of the face goes past its outline.
  const id = `face-${(made += 1)}`;
  const shadow = flat(at(turn / 4, 4, `<path d="${hair.front}" fill="${look.shade}"/>`));
  const face = fill(shape, look.skin) + `<clipPath id="${id}"><path d="${shape}"/></clipPath><g clip-path="url(#${id})">${shadow}${at(turn, -up, features)}</g>`;
  return (turn < 6 ? ear(look, -1, ears, pearl) : "") + (turn > -6 ? ear(look, 1, ears, pearl) : "") + neck + face +
    at(turn / 4, 0, fill(hair.locks, look.hair) + fill(hair.front, look.hair) + line(hair.folds.split("M").slice(1, waves ? 7 : 4).map((d) => `M${d}`).join(""), look.fold, 1.3) + ticks(hair.ticks));
}

export const animeHair = (look) => `<g stroke-width="1.4">${fill(HAIR[look.anime].behind, look.hair)}</g>` + line(HAIR[look.anime].folds.split("M").slice(-4).map((d) => `M${d}`).join(""), look.fold, 1.4);

// Arms, legs and body are longer and slimmer too.
export const SLIM = { arm: 19, leg: 25, hand: 11, shoulder: 35, hip: 31 };
export const slimTorso = (wide, long) => `M${-wide} 24Q${-wide + 5} 6-12 3H12Q${wide - 5} 6 ${wide} 24Q${wide - 4} 52 ${wide - 11} 76Q${wide - 6} 100 ${wide - 3} ${long}H${3 - wide}Q${6 - wide} 100 ${11 - wide} 76Q${4 - wide} 52 ${-wide} 24z`;
