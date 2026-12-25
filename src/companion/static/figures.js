// The drawn people: each card shows another moment, from another angle, in another place.
// A person is a set of colours and hair (LOOKS). A pose says where the head looks and where hands and
// feet are. DEALS says which pose and place each card gets, so that no two cards are the same. Only fixed drawings from this file go into the markup.

import { SLIM, animeHair, animeHead, slimTorso } from "./anime.js";

const LOOKS_FROM = {
  amy: {
    skin: "#f1ccb0", shade: "#d8b79e", hair: "#6b4a33", eye: "#23303f", brow: "#6b4a33", lip: "#a5553f",
    lash: false, top: "#6f7f5c", legs: "#4f4a63", shoes: "#33302c", cut: "long", thing: "flask",
    behind: '<path d="M100 32c-36 0-46 26-45 56 1 22-2 38-5 54h100c-3-16-6-32-5-54 1-30-9-56-45-56z"/>',
    front: '<path d="M64 92c-6-40 12-60 38-59 26 1 42 20 34 59-3-14-10-26-32-36-12 10-28 14-40 36z"/>',
    collar: '<path d="M80 148c4 14 8 24 12 52v90h16v-90c4-28 8-38 12-52l-8-2c-4 8-20 8-24 0z" fill="#e9e2cf"/>',
    worn: '<g fill="none" stroke="#4c4138" stroke-width="4"><rect x="72" y="85" width="26" height="20" rx="6"/><rect x="102" y="85" width="26" height="20" rx="6"/><path d="M98 94h4"/></g>',
  },
  bernadette: {
    skin: "#f8d3b8", shade: "#dfbda5", hair: "#e6bd62", eye: "#3b6ea5", brow: "#b58c3c", lip: "#c23a52",
    lash: false, top: "#c9455f", legs: "#5b3a55", shoes: "#3a2433", cut: "long", thing: "flask",
    behind: '<path d="M100 30c-40 0-56 28-48 58-14 14-10 34 0 44-6 12 0 24 8 30h80c10-8 14-18 8-30 10-12 12-30 0-44 8-30-8-58-48-58z"/>',
    front: '<path d="M64 92c-6-40 12-60 38-59 26 1 42 20 34 59-3-14-10-26-32-36-12 10-28 14-40 36z"/>',
    collar: '<circle cx="100" cy="164" r="4" fill="#fff"/><circle cx="100" cy="182" r="4" fill="#fff"/>',
    worn: '<g fill="none" stroke="#8a3d55" stroke-width="4"><rect x="72" y="84" width="26" height="22" rx="6"/><rect x="102" y="84" width="26" height="22" rx="6"/><path d="M98 94h4"/></g>',
  },
  bruce: {
    skin: "#e8bf9f", shade: "#d0ab8f", hair: "#3a2f2b", eye: "#23303f", brow: "#3a2f2b", lip: "#a5553f",
    lash: false, top: "#6a4f7a", legs: "#3b3f4c", shoes: "#26272e", cut: "short", thing: "tube",
    behind: '<path d="M60 58c6-34 76-34 80 0v34H60z"/>',
    front: '<path d="M60 92c-10-30 2-50 14-52 6-12 26-14 34-6 18-4 36 14 33 30 3 10 2 20-1 28-3-10-6-16-9-20-8 0-10-6-16-10-8 10-22 0-30 10-6 0-12 0-15 4-5 5-8 10-10 16z"/>',
    collar: '<path d="M80 148c6 16 12 30 14 52v90h12v-90c2-22 8-36 14-52l-8-2c-4 8-20 8-24 0z" fill="#d9d3c4"/>',
    worn: '<g fill="none" stroke="#77706a" stroke-width="4"><rect x="73" y="86" width="24" height="18" rx="6"/><rect x="103" y="86" width="24" height="18" rx="6"/><path d="M98 94h4"/></g>',
  },
  dafne: {
    skin: "#eec3a0", shade: "#d6af90", hair: "#4a2f22", eye: "#3b2417", brow: "#3a241a", lip: "#a5553f",
    lash: true, top: "#2f4a6d", legs: "#3a4a63", shoes: "#f1ede2", cut: "long", thing: "camera",
    behind: '<path d="M100 28c-34 0-48 26-46 60 1 30-4 52-16 82h124c-8-30-11-52-10-82 2-34-12-60-46-60z"/>',
    front: '<path d="M64 92c-6-40 12-60 38-59 26 1 42 20 34 59-3-14-10-26-32-36-12 10-28 14-40 36z"/>',
    collar: '<path d="M80 149l10 20-14 6-12-20zM120 149l-10 20 14 6 12-20z" fill="#3f618d"/>',
    worn: '',
  },
  gitanjali: {
    skin: "#a9704b", shade: "#986443", hair: "#1d1512", eye: "#23150f", brow: "#1d1512", lip: "#a5553f",
    lash: true, top: "#f1efe8", legs: "#2f4a55", shoes: "#f1ede2", cut: "long", thing: "sensor",
    behind: '<path d="M100 28c-34 0-48 26-46 60 1 30-4 52-12 82h116c-8-30-11-52-10-82 2-34-12-60-46-60z"/>',
    front: '<path d="M64 92c-6-40 12-60 38-59 26 1 42 20 34 59-3-14-10-26-32-36-12 10-28 14-40 36z"/>',
    collar: '<path d="M82 149l18 24 18-24 10 3-22 48v60H94v-60L72 152z" fill="#e58a3c"/>',
    worn: '',
  },
  howard: {
    skin: "#efc4a3", shade: "#d7b092", hair: "#2a1c17", eye: "#23303f", brow: "#2a1c17", lip: "#a5553f",
    lash: false, top: "#b5342f", legs: "#2f3140", shoes: "#1d1d24", cut: "short", thing: "rocket",
    behind: '<path d="M56 58h88v44H56z"/>',
    front: '<path d="M58 104c-8-52 12-72 42-72s50 20 42 72c-4-6-6-14-6-24H64c0 10-2 18-6 24z"/>',
    collar: '<path d="M80 146l8-8h24l8 8c-2 16-38 16-40 0z" fill="#e7b93c"/>',
    worn: '',
  },
  leonard: {
    skin: "#f0c8a8", shade: "#d8b497", hair: "#33251f", eye: "#23303f", brow: "#33251f", lip: "#a5553f",
    lash: false, top: "#5c4a36", legs: "#4d5566", shoes: "#2b2b30", cut: "short", thing: "lens",
    behind: '<path d="M62 60c4-34 74-36 78 0l2 34H60z"/>',
    front: '<path d="M61 88c-10-36 6-54 16-52 8-10 22-10 28-4 14-6 34 8 33 24 4 10 3 22 0 32-3-9-5-14-8-19-8-2-10-6-14-8-8 8-34 6-44 8-6 5-9 11-11 19z"/>',
    collar: '<path d="M74 152c4 20 10 34 14 48v90h24v-90c4-14 10-28 14-48l-14-5c-4 8-20 8-24 0z" fill="#c9b37e"/>',
    worn: '<g fill="none" stroke="#1d1a18" stroke-width="4"><rect x="72" y="84" width="26" height="22" rx="6"/><rect x="102" y="84" width="26" height="22" rx="6"/><path d="M98 94h4"/></g>',
  },
  liora: {
    skin: "#c78d63", shade: "#a9744f", hair: "#3a2418", eye: "#4a2c17", brow: "#3a2418", lip: "#8d3f35",
    lash: true, top: "#e2a03f", legs: "#364063", shoes: "#f1ede2", cut: "curls", thing: "mic",
    behind: '<circle cx="62" cy="76" r="30"/><circle cx="138" cy="76" r="30"/><circle cx="54" cy="112" r="26"/><circle cx="146" cy="112" r="26"/><circle cx="100" cy="50" r="34"/><circle cx="60" cy="142" r="20"/><circle cx="140" cy="142" r="20"/>',
    front: '<circle cx="76" cy="60" r="15"/><circle cx="96" cy="52" r="16"/><circle cx="118" cy="55" r="15"/><circle cx="131" cy="68" r="10"/><circle cx="67" cy="72" r="9"/>',
    collar: '',
    worn: '<path d="M56 92c-4-68 92-68 88 0" fill="none" stroke="#e8ecff" stroke-width="7"/><rect x="48" y="82" width="15" height="30" rx="7" fill="#e8ecff"/><rect x="137" y="82" width="15" height="30" rx="7" fill="#e8ecff"/>',
  },
  nami: {
    skin: "#fbe0c6", shade: "#cf9a80", hair: "#f5820c", fold: "#a84a08", gleam: "#ffd98c", eye: "#9a3d14", brow: "#5a2c12", lip: "#a5553f",
    anime: "waves", tattoo: true, bare: true, top: "#ffffff", legs: "#3f6fb5", shoes: "#d98a3d", cut: "long", thing: "map",
    behind: "", front: "", worn: "",
    collar: '<path d="M56 168h88v9H56zM56 188h88v9H56zM56 208h88v9H56zM56 228h88v9H56zM56 248h88v9H56z" fill="#2d6fc4"/>',
  },
  penny: {
    skin: "#f6cfae", shade: "#ddba9c", hair: "#edc766", eye: "#3e7a4e", brow: "#b08a3a", lip: "#a5553f",
    lash: true, top: "#3f8f8a", legs: "#3f5678", shoes: "#7a4a34", cut: "long", thing: "mug",
    behind: '<path d="M100 28c-34 0-48 26-46 60 1 30-4 52-12 82h116c-8-30-11-52-10-82 2-34-12-60-46-60z"/>',
    front: '<path d="M64 92c-6-40 12-60 38-59 26 1 42 20 34 59-3-14-10-26-32-36-12 10-28 14-40 36z"/>',
    collar: '',
    worn: '',
  },
  raj: {
    skin: "#b57a52", shade: "#a26d49", hair: "#17120f", eye: "#23303f", brow: "#17120f", lip: "#a5553f",
    lash: false, top: "#7a4a7d", legs: "#3a3f55", shoes: "#5b3b2a", cut: "short", thing: "scope",
    behind: '<path d="M62 60c4-32 72-32 76 0v30H62z"/>',
    front: '<path d="M62 90c-8-42 14-60 40-58 28 1 42 20 36 58-3-10-5-16-8-22-18 5-42 5-58 0-5 6-8 12-10 22z"/>',
    collar: '<path d="M78 149c6 18 14 30 22 51 8-21 16-33 22-51l-10-3c-4 8-20 8-24 0z" fill="#e8d08a"/>',
    worn: '',
  },
  robin: {
    skin: "#fdeadb", shade: "#eb9f8b", hair: "#12163f", fold: "#05071c", gleam: "#6560d0", eye: "#22a7c6", brow: "#12163f", lip: "#a5553f",
    anime: "straight", top: "#7b3fa0", legs: "#e08fae", shoes: "#4b2a3c", cut: "long", thing: "book",
    behind: "", front: "", worn: "",
    collar: '<path d="M88 146l12 24 12-24z" fill="#fdeadb"/><path d="M88 146l12 24 12-24 8 4-20 32-20-32z" fill="#e9c64f"/><path d="M100 178v100" stroke="#e9c64f" stroke-width="4"/>',
  },
  sheldon: {
    skin: "#f1c6a8", shade: "#dba98a", hair: "#3e2a20", eye: "#23303f", brow: "#3e2a20", lip: "#a5553f",
    lash: false, top: "#5a4b9a", sleeve: "#e8d9a8", legs: "#6d6048", shoes: "#4a3a2c", cut: "short", thing: "chalk",
    behind: '',
    front: '<path d="M63 86c-6-40 14-56 40-55 27 1 40 18 34 55-4-10-5-18-9-24-18 6-38 6-54 1-6 6-8 13-11 23z"/>',
    collar: '<path d="M80 172l8-12h24l8 12-20 20z" fill="#e7b93c"/>',
    worn: '',
  },
  shuri: {
    skin: "#7a4a30", shade: "#6d422b", hair: "#17110f", eye: "#1b120e", brow: "#17110f", lip: "#7c2f35",
    lash: true, top: "#e9e4f2", legs: "#4b3a78", shoes: "#e9e4f2", cut: "bun", thing: "tablet",
    behind: '<circle cx="100" cy="34" r="19"/><path d="M62 62c4-34 72-34 76 0l3 40H59z"/>',
    front: '<path d="M62 86c-6-38 12-54 38-54s44 16 38 54c-5-14-12-24-22-28-12 5-22 5-32 0-10 4-17 14-22 28z"/>',
    collar: '<path d="M76 151c8 14 40 14 48 0l8 2c-8 24-56 24-64 0z" fill="#8f6fd0"/>',
    worn: '',
  },
  tony: {
    skin: "#e9bb97", shade: "#d1a887", hair: "#2a1d18", eye: "#23303f", brow: "#2a1d18", lip: "#a5553f",
    lash: false, top: "#23242c", legs: "#23242c", shoes: "#7a2b26", cut: "short", thing: "gear",
    behind: '<path d="M62 60c4-32 72-32 76 0v28H62z"/>',
    front: '<path d="M62 88c-6-40 10-58 28-56 22-10 54 4 48 56-3-9-5-15-8-20-10-8-20-12-28-10-10 2-22 4-30 10-5 6-8 12-10 20z"/>',
    collar: '<path d="M80 148l20 26 20-26 14 4-26 48H92L66 152z" fill="#e8e6e0"/>',
    worn: '<path d="M84 117c6-5 26-5 32 0" fill="none" stroke="#2a1d18" stroke-width="4" stroke-linecap="round"/><path d="M92 134h16l-8 9z" fill="#2a1d18"/><path d="M72 88h26l-3 14H77zM102 88h26l-5 14h-18z" fill="#d98a2b" opacity=".75"/>',
  },
  vesna: {
    skin: "#edc9b1", shade: "#d3ab93", hair: "#1f2228", eye: "#4d6a72", brow: "#1f2228", lip: "#93423f",
    lash: true, top: "#2b3440", legs: "#20262f", shoes: "#5a3a2c", cut: "bob", thing: "clock",
    behind: '<path d="M100 30c-36 0-46 26-44 56l2 32h84l2-32c2-30-8-56-44-56z"/>',
    front: '<path d="M62 96c-4-42 14-60 40-60 26 1 40 20 36 60-4-10-6-20-8-30H68c-2 10-4 20-6 30z"/>',
    collar: '<path d="M84 147l16 22 16-22 8 4-24 34-24-34z" fill="#e9e4da"/>',
    worn: '<g fill="none" stroke="#c9a24a" stroke-width="2.5"><circle cx="85" cy="96" r="12"/><circle cx="115" cy="96" r="12"/><path d="M97 95q3-3 6 0"/></g>',
  },
  holmes: {
    skin: "#f0cfb0", shade: "#d3ae8f", hair: "#2b2320", eye: "#4a5a66", brow: "#2b2320", lip: "#a5553f",
    lash: false, top: "#6b4b34", legs: "#3a302b", shoes: "#241c18", cut: "short", thing: "lens",
    behind: '<path d="M62 60c4-32 72-32 76 0v34H62z"/>',
    front: '<path d="M62 92c-4-30 0-44 38-44s42 14 38 44c-3-6-5-12-6-20H68c-1 8-3 14-6 20z"/>',
    collar: '<path d="M52 158l48 14 48-14 14 30-62 14-62-14z" fill="#8a6446"/><path d="M84 148l16 18 16-18 6 6-22 24-22-24z" fill="#efe6d6"/>',
    worn: '<path d="M54 66c0-54 92-54 92 0-12 9-80 9-92 0z" fill="#a9834f"/><path d="M52 66c30 12 66 12 96 0l8 9c-34 13-78 13-112 0z" fill="#7d5c33"/><circle cx="100" cy="24" r="6" fill="#7d5c33"/><path d="M76 34l-4 32M124 34l4 32M100 26v44" stroke="#8d6a3d" stroke-width="3"/>',
  },
  companion: {
    skin: "#f0a81c", shade: "#d98f0c", hair: "#f0a81c", eye: "#1d2352", brow: "#f0a81c", lip: "#1d2352",
    lash: false, top: "#39438f", legs: "#2a3270", shoes: "#f0a81c", cut: "bubble", thing: "star",
    behind: "", front: "", collar: "", worn: "",
  },
};
// The real people are drawn as plain cartoons, next to their photos.
const LOOKS = {
  ...LOOKS_FROM,
  musk: {
    skin: "#f0c8ab", shade: "#d5a88b", hair: "#3b2c25", eye: "#4d6a5a", brow: "#3b2c25", lip: "#a5553f",
    lash: false, top: "#1f2126", legs: "#2c3140", shoes: "#17181c", cut: "short", thing: "rocket",
    behind: LOOKS_FROM.sheldon.behind, front: LOOKS_FROM.sheldon.front,
    collar: '<path d="M80 148l20 40 20-40-8-2c-4 8-20 8-24 0z" fill="#3a3d46"/><path d="M80 148l20 44-8 90M120 148l-20 44" fill="none" stroke="#000" stroke-width="4"/>', worn: '',
  },
  sadie: {
    skin: "#f8d8c4", shade: "#dfb7a1", hair: "#b4532a", eye: "#4b7196", brow: "#b4532a", lip: "#a5553f",
    lash: true, top: "#3f5a4a", legs: "#3d4a63", shoes: "#f1ede2", cut: "long", thing: "clapper",
    behind: LOOKS_FROM.dafne.behind, front: LOOKS_FROM.dafne.front,
    collar: '', worn: '',
  },
  alexandra: {
    skin: "#f4cfb4", shade: "#d9b094", hair: "#2c1f1c", eye: "#4f9fc4", brow: "#2c1f1c", lip: "#b04a4a",
    lash: true, top: "#e9e1d3", legs: "#43587a", shoes: "#7a4a34", cut: "long", thing: "plant",
    behind: LOOKS_FROM.nami.behind, front: LOOKS_FROM.nami.front,
    collar: '', worn: '',
  },
  spader: {
    skin: "#efc5a8", shade: "#d3a586", hair: "#8d8580", eye: "#5b6b74", brow: "#8d8580", lip: "#a5553f",
    lash: false, top: "#3a3f4a", legs: "#2c2f38", shoes: "#1b1b20", cut: "short", thing: "hat",
    behind: LOOKS_FROM.raj.behind, front: LOOKS_FROM.raj.front,
    collar: '<path d="M80 148l20 40 20-40-8-2c-4 8-20 8-24 0z" fill="#dfe4ea"/><path d="M80 148l20 44-8 90M120 148l-20 44" fill="none" stroke="#1f222a" stroke-width="4"/>', worn: '<g fill="none" stroke="#2b2b30" stroke-width="4"><rect x="72" y="85" width="26" height="20" rx="8"/><rect x="102" y="85" width="26" height="20" rx="8"/><path d="M98 94h4"/></g>',
  },
  divya: {
    skin: "#b98058", shade: "#9c6845", hair: "#1c1412", eye: "#2a1912", brow: "#1c1412", lip: "#a5553f",
    lash: true, top: "#2c4a78", legs: "#2a3040", shoes: "#f1ede2", cut: "long", thing: "knight",
    behind: LOOKS_FROM.gitanjali.behind, front: LOOKS_FROM.gitanjali.front,
    collar: '<path d="M80 148l20 40 20-40-8-2c-4 8-20 8-24 0z" fill="#f1efe8"/><path d="M80 148l20 44-8 90M120 148l-20 44" fill="none" stroke="#1c3354" stroke-width="4"/>', worn: '',
  },
  sara: {
    skin: "#d9a57f", shade: "#bb8762", hair: "#2a1a15", eye: "#3a2217", brow: "#2a1a15", lip: "#a5553f",
    lash: true, top: "#b3476a", legs: "#f0e6d6", shoes: "#8a5a3c", cut: "long", thing: "camera",
    behind: LOOKS_FROM.robin.behind, front: LOOKS_FROM.robin.front,
    collar: '', worn: '',
  },
  alysa: {
    skin: "#f0c9a6", shade: "#d2a681", hair: "#2b1d19", eye: "#2d1b14", brow: "#2b1d19", lip: "#a5553f",
    lash: true, top: "#5b8fd0", legs: "#22252e", shoes: "#fbfaf6", cut: "long", thing: "skate",
    behind: LOOKS_FROM.amy.behind, front: '<path d="M64 92c-6-40 12-60 38-59 26 1 42 20 34 59-3-14-10-26-32-36-12 10-28 14-40 36z"/><path d="M63 74q37-40 74 0l-1 9q-36-38-72 0z" fill="#e2c07a"/>',
    collar: '', worn: '',
  },
  jannat: {
    skin: "#e0b08b", shade: "#c18f6b", hair: "#3a231b", eye: "#3b2317", brow: "#3a231b", lip: "#a5553f",
    lash: true, top: "#e6b84f", legs: "#3f5b7f", shoes: "#f1ede2", cut: "long", thing: "phone",
    behind: LOOKS_FROM.penny.behind, front: LOOKS_FROM.penny.front,
    collar: '', worn: '',
  },
  isabel: {
    skin: "#f6d1b3", shade: "#dcb294", hair: "#d9b064", eye: "#5b8bb0", brow: "#d9b064", lip: "#a5553f",
    lash: true, top: "#7a5638", legs: "#4a648c", shoes: "#6b4630", cut: "long", thing: "map",
    behind: LOOKS_FROM.penny.behind, front: LOOKS_FROM.penny.front,
    collar: '', worn: '',
  },
  rachel: {
    skin: "#e3b48f", shade: "#c6946f", hair: "#2b1c18", eye: "#38211a", brow: "#2b1c18", lip: "#a5553f",
    lash: true, top: "#c8434f", legs: "#2f3650", shoes: "#f1ede2", cut: "long", thing: "mic",
    behind: LOOKS_FROM.dafne.behind, front: LOOKS_FROM.dafne.front,
    collar: '', worn: '',
  },
  millie: {
    skin: "#f5cfb5", shade: "#dbb096", hair: "#a87443", eye: "#7a5434", brow: "#a87443", lip: "#a5553f",
    lash: true, top: "#8fb4a0", legs: "#e9e1d3", shoes: "#7a5638", cut: "long", thing: "mug",
    behind: LOOKS_FROM.amy.behind, front: LOOKS_FROM.amy.front,
    collar: '', worn: '',
  },
  emma: {
    skin: "#f8d9c6", shade: "#e0b9a5", hair: "#7d4a30", eye: "#5e7a5a", brow: "#7d4a30", lip: "#a5553f",
    lash: true, top: "#6f5aa8", legs: "#33364a", shoes: "#f1ede2", cut: "bob", thing: "book",
    behind: '<path d="M100 30c-36 0-48 26-46 56l0 48q46 14 92 0l0-48c2-30-10-56-46-56z"/>', front: '<path d="M62 92c-6-40 14-60 40-60 26 1 42 20 36 60-2-10-4-14-7-19q-31 9-62 0c-3 5-5 9-7 19z"/>',
    collar: '', worn: '',
  },
};
export const isDrawn = (id) => id in LOOKS;

const stroke = (d, colour, width) => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const fill = (d, colour) => `<path d="${d}" fill="${colour}"/>`;
const dot = (x, y, r, colour) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${colour}"/>`;
const moved = (x, y, inner, more = "") => `<g transform="translate(${x} ${y}) ${more}">${inner}</g>`;

// What people hold, drawn around the hand.
const THINGS = {
  flask: stroke("M0-34v18L-20 14h40L0-16", "#eaf7f5", 9) + fill("M-7-40H7v24L24 16q0 6-6 6h-36q-6 0-6-6L-7-16z", "#eaf7f5") + fill("M-13-2h26l10 18q-2 3-5 3h-36q-3 0-5-3z", "#e0567a") + dot(-4, 6, 3, "#ffc7d6"),
  tube: fill("M-8-40H8v52a8 8 0 0 1-16 0z", "#eaf7f5") + fill("M-8-14H8v26a8 8 0 0 1-16 0z", "#5fce6d") + fill("M-11-44h22v7h-22z", "#c5d8d5"),
  camera: fill("M-28-18h14l5-8H9l5 8h14v36h-56z", "#2b2d36") + dot(0, 0, 13, "#8fa3b8") + dot(0, 0, 8, "#20344d") + dot(20, -11, 3, "#ffcf4a"),
  sensor: fill("M-20-26q0-6 6-6h28q6 0 6 6v44q0 6-6 6h-28q-6 0-6-6z", "#f4f7f5") + fill("M-14-24h28v18h-28z", "#1f3f4a") + stroke("M-11-14l6-4 5 6 5-8 6 5", "#69e2bd", 2.5) + dot(0, 8, 7, "#e58a3c"),
  rocket: fill("M0-46q18 18 14 48h-28q-4-30 14-48z", "#f4f1ea") + dot(0, -18, 6, "#3f7fb5") + fill("M-14-6l-12 18 13-4zM14-6l12 18-13-4z", "#c5372f") + fill("M-8 4H8L0 26z", "#ffb13d"),
  lens: stroke("M8 12l14 22", "#6b4630", 9) + '<circle cx="-4" cy="-10" r="22" fill="#cfeaf2" fill-opacity=".55" stroke="#d9a441" stroke-width="6"/>' + stroke("M-16-14q3-8 11-9", "#fff", 3),
  mic: stroke("M0-4v34", "#2b2d3c", 11) + dot(0, -16, 15, "#c9cfe4") + stroke("M-13-20h26M-14-13h28M-6-29v26M6-29v26", "#8b93b5", 2) + fill("M-11-4h22v7h-22z", "#e2a03f"),
  map: fill("M-36-24l24 7 24-7 24 7v42l-24-7-24 7-24-7z", "#f6e3b4") + stroke("M-12-17v42M12-24v42", "#d9b978", 2) + stroke("M-28 6q10-16 20-4t18-8", "#c0503a", 3) + stroke("M20-8l9 9M29-8l-9 9", "#c0503a", 4),
  mug: fill("M-17-18h32v34q0 7-7 7h-18q-7 0-7-7z", "#fff7e8") + stroke("M16-10q14-1 13 10t-14 10", "#fff7e8", 6) + fill("M-17-6h32v9h-32z", "#e0674f") + stroke("M-8-26q-5-8 0-14M4-26q-5-8 0-14", "#ffffff99", 3),
  scope: '<g transform="rotate(-24)">' + fill("M-40-9h46v18h-46z", "#e8e4d8") + fill("M4-12h34v24H4z", "#7a4a7d") + fill("M34-14h8v28h-8zM-46-7h8v14h-8z", "#e8c05b") + "</g>",
  book: fill("M-34-22q18-8 34 2 16-10 34-2v42q-18-8-34 2-16-10-34-2z", "#fbf4e2") + stroke("M0-20v42", "#c9b48b", 2) + stroke("M-27-11q11-4 21 1M-27-1q11-4 21 1M6-10q10-5 21-1M6 0q10-5 21-1", "#b7a78a", 2) + stroke("M-34 20q18-8 34 2 16-10 34-2", "#8c3a4a", 4),
  chalk: fill("M-40-34h80v54h-80z", "#2f5d50") + stroke("M-40-34h80v54h-80z", "#b98a55", 5) + stroke("M-28-18q8-10 12 0t-10 14h12M2-14h12M2-8h12M22-20l8 14-14 0z", "#f4f8ee", 2.5),
  tablet: '<g opacity=".95">' + fill("M-34-26h68v44h-68z", "#6b4fd0") + stroke("M-34-26h68v44h-68z", "#c9b6ff", 3) + '<circle cx="-10" cy="-4" r="11" fill="none" stroke="#9ff3ff" stroke-width="3"/>' + stroke("M10-14h14M10-4h16M10 6h9", "#e6dcff", 3) + "</g>",
  gear: Array.from({ length: 8 }, (_, i) => `<rect x="-6" y="-31" width="12" height="14" rx="2" fill="#ffcf5c" transform="rotate(${i * 45})"/>`).join("") + dot(0, 0, 23, "#ffcf5c") + dot(0, 0, 11, "#d7f6ff") + dot(0, 0, 6, "#6fd3f2"),
  clock: dot(0, -4, 25, "#c9a24a") + dot(0, -4, 20, "#fbf6e8") + stroke("M0-17v13l9 6", "#2b3440", 3) + fill("M-5-37H5v8H-5z", "#c9a24a") + '<circle cx="0" cy="-40" r="6" fill="none" stroke="#c9a24a" stroke-width="3"/>',
  knight: fill("M-20 18h38v-9h-5q4-26-12-36l-3-9-8 7q-14 7-16 24l8 5 11-6q0 10-9 15h-4z", "#fbf3df") + dot(-7, -13, 2.5, "#2b2320"),
  clapper: fill("M-30-12h60v36h-60z", "#2b2d36") + fill("M-31-22l58-13 3 11-58 13z", "#f4f1ea") + stroke("M-20-22l4 8M-4-26l4 8M12-30l4 8", "#2b2d36", 6) + stroke("M-20 0h40M-20 11h24", "#c9cfd8", 3),
  skate: fill("M-14-32h20v24q18 3 20 16v6h-40z", "#fbfaf6") + stroke("M-17 22h42q7 0 7-6M-8 14v8M18 14v8", "#aeb9c6", 4) + stroke("M-6-24h11M-6-15h11", "#7fa6d6", 3),
  plant: fill("M-15-2h30l-5 26h-20z", "#c4633f") + fill("M0 0q-26-6-22-32 20 6 22 32 0-28 22-34 4 26-22 34z", "#4f9a58") + stroke("M0 0v-34", "#35693f", 3),
  phone: fill("M-14-30q0-5 5-5H9q5 0 5 5v46q0 5-5 5H-9q-5 0-5-5z", "#23252f") + fill("M-10-29h20v42h-20z", "#8fd3e8") + fill("M-10 1l7-9 6 6 7-10v25h-20z", "#4a9f8c"),
  hat: '<ellipse cx="0" cy="8" rx="36" ry="9" fill="#2f2a2a"/>' + fill("M-21 7q-3-32 7-35l14 5 14-5q10 3 7 35-21 6-42 0z", "#3d3635") + stroke("M-20 3q20 6 40 0", "#8c3a32", 5),
  star: fill("M0-32l9 20 22 2-17 15 5 22-19-12-19 12 5-22-17-15 22-2z", "#ffe08a"),
};

const EYES = {
  open: (l) => dot(85, 95, 4.5, l.eye) + dot(115, 95, 4.5, l.eye) + (l.lash ? stroke("M77 91c4-5 11-5 15-1M108 90c4-4 11-4 15 1", "#2a1d1a", 3) : ""),
  happy: (l) => stroke("M78 97q7-9 14 0M108 97q7-9 14 0", l.eye, 4),
  closed: (l) => stroke("M78 94q7 6 14 0M108 94q7 6 14 0", l.eye, 3.5),
  wink: (l) => dot(85, 95, 4.5, l.eye) + stroke("M108 96q7-7 14 0", l.eye, 4),
};
const MOUTHS = {
  smile: (l) => stroke("M86 121c8 8 20 8 28 0", l.lip, 4),
  calm: (l) => stroke("M90 123c7 2 13 2 20-1", l.lip, 4),
  laugh: (l) => `<path d="M84 118q16 5 32 0-2 17-16 17t-16-17z" fill="#7b2b2b" stroke="${l.lip}" stroke-width="3" stroke-linejoin="round"/>` + fill("M88 121q12 3 24 0l-1 4q-11 3-22 0z", "#fff"),
  wow: () => '<ellipse cx="100" cy="126" rx="7" ry="8" fill="#7b2b2b"/>',
};

function bubbleHead(look, view, { turn = 0, eyes, mouth }) {
  const face = { front: turn, side: 26 }[view];
  const ball = dot(100, 90, 54, look.skin) + fill("M64 128l-10 24 29-13z", look.skin);
  if (view === "back") return ball;
  return ball + moved(face, -4, EYES[eyes](look) + MOUTHS[mouth](look));
}

// The head, with the chin at 100, 144. `turn` slides the features to one side, for a face seen at an angle.
function head(look, view, face) {
  if (look.cut === "bubble") return bubbleHead(look, view, face);
  if (look.anime) return animeHead(look, view, face);
  const hair = (d) => `<g fill="${look.hair}">${d}</g>`;
  const neck = fill("M84 126h32v28c-6 12-26 12-32 0z", look.shade);
  if (view === "back") {
    const long = look.cut === "long" || look.cut === "curls";
    const lumpy = look.cut === "curls" ? hair(look.front) : "";
    return neck + `<ellipse cx="65" cy="98" rx="6" ry="10" fill="${look.shade}"/><ellipse cx="135" cy="98" rx="6" ry="10" fill="${look.shade}"/>` +
      hair(look.behind + `<path d="M61 90c-5-44 13-58 39-58s44 14 39 58c-1 22-8 ${long ? 52 : 36}-39 ${long ? 52 : 36}s-38-${long ? 30 : 14}-39-36z"/>`) + lumpy + backOf(look.worn);
  }
  if (view === "side") return neck + sideHead(look, face, hair);
  const { turn = 0, eyes, mouth, up = 0 } = face;
  const ears = [[65, turn < 6], [135, turn > -6]].map(([x, shown]) => (shown ? `<ellipse cx="${x}" cy="96" rx="6" ry="10" fill="${look.shade}"/>` : "")).join("");
  const features = EYES[eyes](look) + stroke("M76 82c5-3 11-3 16-1M108 81c5-2 11-2 16 1", look.brow, 4) + stroke(turn < 0 ? "M100 98l-4 11h6" : "M100 98l4 11h-6", look.shade, 3) + MOUTHS[mouth](look);
  // Hats and headphones stay on the head. Glasses and beards move with the face.
  const onHead = /M56 92c-4|M54 66c0/.test(look.worn);
  return neck + ears + fill("M66 78c0-38 68-38 68 0v22c0 28-18 44-34 44s-34-16-34-44z", look.skin) +
    moved(turn, -up, features + (onHead ? "" : look.worn)) + moved(turn / 4, 0, hair(look.front)) + (onHead ? look.worn : "");
}
const backOf = (worn) => (/M56 92c-4|M54 66c0/.test(worn) ? worn : "");

// Looking to the right.
function sideHead(look, { eyes, mouth }, hair) {
  const skin = fill("M80 56c16-20 50-14 52 14l2 14 9 17q2 6-6 7l0 8-3 5 2 7c-2 14-14 16-24 15-18 0-32-16-32-40z", look.skin);
  const eye = eyes === "open" || eyes === "wink" ? dot(121, 94, 4.5, look.eye) + (look.lash ? stroke("M115 89q7-4 12 1", "#2a1d1a", 3) : "") : stroke("M114 95q6 5 12 0", look.eye, 3.5);
  const lips = mouth === "laugh" ? fill("M136 119q-10 1-16-1 2 12 13 10z", "#7b2b2b") : stroke("M134 122q-8 4-14-1", look.lip, 4);
  const cap = "M133 72C136 32 100 24 80 33 56 44 54 78 62 106l8 18h16c6-10-2-22 2-32 10-4 16-12 17-24 10 5 20 6 28 4z";
  const styles = {
    short: `<path d="${cap}"/>`,
    bob: `<path d="${cap}"/><path d="M60 80q-8 34 0 50h28q6-20 2-44z"/>`,
    long: `<path d="M74 40C44 58 56 110 42 176h50c4-28-4-56 0-86z"/><path d="${cap}"/>`,
    bun: `<circle cx="66" cy="38" r="19"/><path d="${cap}"/>`,
    curls: `<circle cx="66" cy="60" r="28"/><circle cx="58" cy="94" r="27"/><circle cx="66" cy="126" r="24"/><circle cx="92" cy="42" r="26"/><circle cx="116" cy="50" r="17"/><circle cx="82" cy="78" r="20"/>`,
  };
  const ear = `<ellipse cx="90" cy="98" rx="6" ry="10" fill="${look.shade}"/>`;
  let worn = "";
  if (/M98 9[34]h4|M97 95q/.test(look.worn)) {
    const colour = /stroke="(#\w+)"/.exec(look.worn)[1];
    worn = `<rect x="111" y="85" width="21" height="20" rx="6" fill="none" stroke="${colour}" stroke-width="4"/>` + stroke("M111 93H92", colour, 4);
  } else if (/M72 88h26/.test(look.worn)) worn = '<path d="M112 88h22l-4 14h-14z" fill="#d98a2b" opacity=".8"/>' + stroke("M112 91H92M135 116q-8-1-13 2", look.hair, 3) + fill("M134 131q-12 2-16 0 4 13 13 11z", look.hair);
  else if (/M56 92c-4/.test(look.worn)) worn = stroke("M88 90C84 60 88 40 98 28", "#e8ecff", 7) + '<rect x="78" y="80" width="22" height="32" rx="10" fill="#e8ecff"/>';
  else if (/M54 66c0/.test(look.worn)) worn = fill("M58 68c-2-54 78-56 80-4-20 10-60 12-80 4z", "#a9834f") + fill("M126 60q26 4 34 16-20 2-40-6zM66 62Q48 68 42 80q18 2 34-8z", "#7d5c33") + dot(98, 22, 6, "#7d5c33");
  return skin + eye + stroke("M113 82q7-4 13-1", look.brow, 4) + lips + hair(styles[look.cut] ?? styles.short) + (look.cut === "short" ? ear : "") + worn;
}

// ---- Poses ----
// Hands, elbows, knees and feet are measured from the bottom of the neck. The first arm and leg are
// on the left of the picture. `at` puts the person on the 300 by 312 sheet: x, y, size and angle.
// `before` and `after` name things behind and in front of the person.

export const POSES = {
  wave: { at: [142, 176, 1.12, -3], tilt: 6, eyes: "happy", mouth: "laugh", arms: [[[-70, 74], [-58, 130]], [[92, 34], [98, -52]]], open: 1 },
  table: { at: [168, 170, 1.08, 0], turn: -10, tilt: -8, mouth: "smile", arms: [[[-64, 84], [-34, 6]], [[72, 92], [22, 104]]], after: "table" },
  study: { at: [112, 172, 1.14, 0], view: "side", tilt: 5, arms: [[[-26, 76], [52, 66]], [[44, 88], [92, 40]]], holds: 1 },
  jump: { at: [150, 118, 0.66, 5], tilt: -5, up: 5, eyes: "happy", mouth: "laugh", arms: [[[-84, -22], [-104, -104]], [[84, -22], [112, -98]]], legs: [[[-62, 164], [-30, 226]], [[54, 172], [104, 226]]], open: 2, before: "low" },
  walk: { at: [150, 108, 0.62, 0], turn: 11, tilt: 3, mouth: "smile", arms: [[[-68, 62], [-86, 118]], [[72, 60], [104, 30]]], legs: [[[-30, 186], [-66, 250]], [[34, 184], [52, 256]]], holds: 1, before: "floor", bag: true },
  music: { at: [150, 254, 1.95, -9], turn: 5, tilt: -5, eyes: "closed", mouth: "smile", before: "notes" },
  view: { at: [112, 158, 0.94, 0], view: "back", tilt: 7, arms: [[[-66, 62], [-62, 116]], [[62, 62], [86, 112]]], after: "ledge" },
  float: { at: [162, 132, 0.66, -34], turn: 6, tilt: 10, up: 3, mouth: "wow", arms: [[[-82, 28], [-128, -14]], [[80, 42], [132, 62]]], legs: [[[-46, 178], [-86, 214]], [[42, 184], [30, 252]]], open: 2, before: "drift" },
  reach: { at: [172, 158, 0.98, 9], turn: -7, tilt: -7, eyes: "wink", mouth: "laugh", arms: [[[92, 70], [66, 128]]], right: true, after: "reach" },
  summit: { at: [150, 122, 0.66, 0], up: 4, tilt: -3, mouth: "smile", arms: [[[-82, 58], [-32, 104]], [[76, -26], [70, -112]]], legs: [[[-36, 186], [-52, 262]], [[36, 186], [54, 262]]], holds: 1, before: "shine", after: "peak", cape: true },
  cosy: { at: [150, 126, 0.78, 0], up: -7, mouth: "calm", arms: [[[-66, 62], [-18, 84]], [[66, 62], [20, 84]]], legs: [[[-84, 142], [22, 158]], [[84, 142], [-22, 164]]], holds: 1, before: "rug" },
  run: { at: [146, 112, 0.64, 9], view: "side", tilt: -4, mouth: "laugh", arms: [[[-34, 78], [30, 96]], [[-20, 84], [56, 56]]], legs: [[[-34, 176], [-98, 190]], [[56, 158], [42, 228]]], before: "wind" },
  selfie: { at: [122, 208, 1.42, 7], turn: 7, tilt: -9, up: 5, eyes: "wink", mouth: "laugh", arms: [[[78, 40], [128, -44]]], right: true, after: "lens" },
  peek: { at: [258, 214, 1.42, -24], turn: -10, tilt: -4, mouth: "smile", after: "wall" },
  nap: { at: [84, 232, 1.05, 74], eyes: "closed", mouth: "calm", alone: true, before: "sleep", after: "desk" },
  meadow: { at: [84, 134, 0.62, -84], eyes: "closed", mouth: "smile", arms: [[[-84, -14], [-38, -74]], [[84, -14], [38, -74]]], legs: [[[-30, 186], [-34, 262]], [[40, 176], [-22, 250]]], under: true, before: "blanket" },
  dance: { at: [146, 120, 0.64, -7], turn: -6, tilt: 9, eyes: "happy", mouth: "laugh", arms: [[[-80, 6], [-58, -80]], [[84, 48], [124, 8]]], legs: [[[-28, 184], [-22, 256]], [[78, 150], [46, 212]]], open: 2, before: "disco" },
  above: { at: [150, 162, 0.84, 0], big: 1.42, up: 9, mouth: "smile", arms: [[[-60, 54], [-44, 92]], [[62, 50], [58, 6]]], legs: [[[-18, 128], [-17, 142]], [[18, 128], [17, 142]]], open: 1, before: "ring" },
  rain: { at: [142, 134, 0.7, 0], turn: 6, tilt: 4, mouth: "smile", arms: [[[-64, 62], [-54, 112]], [[72, 62], [58, 12]]], legs: [[[-24, 184], [-28, 240]], [[24, 184], [30, 240]]], before: "rain", umbrella: true },
  swing: { at: [146, 106, 0.66, 11], tilt: -6, up: 3, eyes: "happy", mouth: "laugh", arms: [[[-74, 52], [-66, -10]], [[74, 52], [66, -10]]], legs: [[[-32, 158], [-54, 218]], [[32, 158], [6, 224]]], ropes: true },
  stretch: { at: [150, 190, 1.08, 4], view: "back", tilt: -10, arms: [[[-84, 4], [-62, -100]], [[84, 4], [70, -104]]], open: 2 },
  // The level is in the right corner, so the thought goes to the left.
  think: { flipped: true, at: [186, 176, 1.12, 0], view: "side", tilt: -12, up: 4, mouth: "calm", arms: [[[-26, 78], [30, 100]], [[34, 88], [40, 6]]], before: "thought" },
};

const mug = (x, y, colour) => moved(x, y, fill("M-17-18h32v34q0 6-6 6h-20q-6 0-6-6z", colour) + stroke("M16-9q13-1 12 9t-13 9", colour, 6) + stroke("M-7-26q-5-7 0-13M5-26q-5-7 0-13", "#ffffff88", 3));
const rays = (x, y, count, width, colour) => Array.from({ length: count }, (_, i) => {
  const turn = (i / count) * 2 * Math.PI;
  const end = (a) => `${(x + 400 * Math.cos(a)).toFixed(1)} ${(y + 400 * Math.sin(a)).toFixed(1)}`;
  return fill(`M${x} ${y}L${end(turn)}L${end(turn + width)}z`, colour);
}).join("");
const EXTRAS = {
  table: () => fill("M0 262h300v60H0z", "#7a4a34") + fill("M0 262h300v7H0z", "#a56a4a") + mug(92, 246, "#fff4e0") + mug(38, 252, "#ffcf6b"),
  low: () => stroke("M66 300l16-56M112 306l8-40M190 306l-8-40M236 300l-16-56", "#ffffff66", 7),
  floor: () => '<ellipse cx="150" cy="272" rx="84" ry="11" fill="#000" opacity=".25"/>',
  notes: () => [[34, 70, 1], [262, 96, 1.2], [40, 160, 0.8], [270, 36, 0.8]].map(([x, y, s]) => moved(x, y, stroke("M-6 12V-18l20-6V6", "#fff6d8", 4) + dot(-11, 13, 7, "#fff6d8") + dot(9, 7, 7, "#fff6d8"), `scale(${s})`)).join(""),
  ledge: () => fill("M0 258h300v60H0z", "#2a2440") + fill("M0 258h300v6H0z", "#5a4d78") + mug(204, 240, "#ffcf6b") + mug(248, 242, "#fff4e0"),
  drift: () => Array.from({ length: 18 }, (_, i) => dot((i * 83) % 300, (i * 57 + 20) % 250, 1.5 + (i % 3), "#fff8dc")).join(""),
  shine: () => "",
  peak: () => fill("M40 320l64-36 30 8 36-8 30 6 70 30z", "#4a3a2c") + fill("M104 284l30 8 36-8 30 6-24 9-24-4-22 6z", "#fff3cf"),
  rug: () => '<ellipse cx="150" cy="250" rx="124" ry="26" fill="#a83f4b"/><ellipse cx="150" cy="250" rx="104" ry="20" fill="none" stroke="#f3c97a" stroke-width="4"/>',
  wind: () => stroke("M6 96h54M22 132h40M2 168h58M20 204h36", "#ffffffaa", 6) + '<ellipse cx="150" cy="268" rx="70" ry="9" fill="#000" opacity=".25"/>',
  lens: () => stroke("M22 56V28h30M278 56V28h-30M22 206v28h30M278 206v28h-30", "#fff", 5) + dot(36, 46, 6, "#ff4d4d"),
  wall: (look) => fill("M236 0h70v320h-70z", "#5b4a6e") + fill("M236 0h9v320h-9z", "#8a76a3") + inked("M250 172h-20M250 188h-23M250 204h-22M250 219h-18", look.skin, 14),
  sleep: () => [[196, 118, 1], [226, 84, 1.4], [262, 46, 1.9]].map(([x, y, s]) => moved(x, y, stroke("M-6-7H6L-6 7H6", "#fff6d8", 3.5), `scale(${s})`)).join(""),
  desk: (look) => inked("M-10 300Q30 236 120 254H226", look.bare ? look.skin : (look.sleeve ?? look.top), 40) + dot(240, 254, 18, look.skin) + fill("M0 268h300v54H0z", "#7a4a34") + fill("M0 268h300v7H0z", "#a56a4a") + mug(276, 250, "#ffcf6b"),
  blanket: () => '<g transform="rotate(-6 150 140)">' + fill("M16 52h272v168H16z", "#e9e2cf") + stroke("M58 52v168M104 52v168M150 52v168M196 52v168M242 52v168", "#d9576166", 15) + stroke("M16 86h272M16 136h272M16 186h272", "#d9576166", 15) + "</g>",
  disco: () => stroke("M242 0v26", "#e8ecff", 3) + dot(242, 48, 23, "#cfd6ee") + stroke("M221 40q21 8 42 0M220 54q22 8 44 0M234 27q-7 20 0 42M250 27q7 20 0 42", "#8b93b5", 2.5) + [[40, 60, "#ff7ab8"], [80, 160, "#7ad7ff"], [34, 210, "#ffd86b"], [262, 130, "#9dff9a"], [210, 220, "#ff7ab8"], [110, 30, "#ffd86b"]].map(([x, y, c]) => dot(x, y, 12, `${c}aa`)).join("") + '<ellipse cx="146" cy="280" rx="80" ry="10" fill="#000" opacity=".25"/>',
  ring: () => '<ellipse cx="150" cy="276" rx="96" ry="30" fill="#ffffff" opacity=".22"/><ellipse cx="150" cy="276" rx="58" ry="17" fill="#000" opacity=".28"/>',
  rain: () => fill("M0 0h300v320H0z", "#24385a66") + stroke(Array.from({ length: 34 }, (_, i) => `M${(i * 67) % 310} ${(i * 41) % 290}l-7 20`).join(""), "#d8ecffbb", 3) + '<ellipse cx="146" cy="302" rx="80" ry="10" fill="#d8ecff" opacity=".4"/>',
  thought: () => dot(250, 150, 6, "#fff") + dot(262, 124, 9, "#fff") + fill("M206 82a22 22 0 0 1 14-38 28 28 0 0 1 50-2 21 21 0 0 1 14 38 20 20 0 0 1-30 14 22 22 0 0 1-32 0 16 16 0 0 1-16-12z", "#fff"),
};

// Arms, legs and fingers are thick lines with a thin dark edge, like the outlines of everything else.
const inked = (d, colour, width) => stroke(d, "#1a1410", width + 3) + stroke(d, colour, width);
const limb = (from, [mid, to], colour, width) => inked(`M${from}L${mid}L${to}`, colour, width);
// Open fingers for a wave, or a closed hand.
const hand = ([x, y], colour, size, open, side) =>
  open ? moved(x, y, inked("M-9-6l-6-17M-3-9l-2-20M4-9l3-20M10-5l9-15M-10 4l-13-5", colour, 7.5) + dot(0, 0, size, colour), `scale(${side} 1)`) : dot(x, y, size, colour);

// A short sleeve, and on one arm the mark that Nami has there.
function shortSleeve(look, [x, y], [a, b], marked) {
  const part = (share) => [x + (a - x) * share, y + (b - y) * share];
  const mark = marked && look.tattoo ? moved(...part(0.86), stroke("M0-7V6M-5-2Q0 3 5-2", "#2456a8", 2.6) + dot(0, 0, 2.5, "#2456a8")) : "";
  return inked(`M${x} ${y}L${part(0.42)}`, look.top, SLIM.arm + 5) + mark;
}

let made = 0;
// The body without its head: what is behind the head, and the arms in front.
function body(look, pose, flip) {
  const { view = "front", arms = [], legs, open = 0, holds, cape, bag, right, ropes, umbrella, alone } = pose;
  if (alone) return ["", ""];
  const slim = look.anime ? SLIM : { arm: 27, leg: 31, hand: 13, shoulder: 44 };
  const wide = view === "side" ? (look.anime ? 25 : 30) : slim.shoulder;
  let out = "";
  if (cape) out += fill("M-34 14Q-86 120-122 214q46-16 74 4 30-22 62-4 36-22 78-2Q66 104 34 14z", "#a82f3a");
  if (ropes) out += stroke("M-66-420V130M66-420V130", "#d9b978", 5) + fill("M-78 126H78v13H-78z", "#8a5a3c");
  if (umbrella) out += stroke("M58 24V-158", "#4b3d34", 6) + fill("M-66-116Q-52-206 58-210 168-206 182-116q-20-14-41 0-20-14-41 0-21-14-42 0-21-14-42 0-20-14-41 0-20-14-41 0z", "#e0567a") + stroke("M58-208Q18-180 16-116M58-208Q98-180 100-116", "#00000033", 3);
  legs?.forEach((leg, i) => {
    const [x, y] = leg[1];
    out += limb([i ? 17 : -17, 112], leg, look.legs, slim.leg) + inked(`M${x} ${y + 5}h${i || view === "side" ? 14 : -14}`, look.shoes, 19);
  });
  const torso = look.anime ? slimTorso(wide, legs ? 122 : 190) : `M${-wide} 26Q${-wide + 4} 6-18 2H18Q${wide - 4} 6 ${wide} 26L${legs ? 34 : wide + 6} ${legs ? 122 : 190}H${legs ? -34 : -wide - 6}z`;
  const cloth = look.bare ? look.skin : (look.sleeve ?? look.top);
  if (view === "side") out += limb([-4, 28], arms[0], look.shade, slim.arm - 2);
  out += fill(torso, look.top);
  // The neckline of the profile picture, cut to the shape of this body.
  if (view === "front") {
    const id = `cut-${(made += 1)}`;
    out += `<clipPath id="${id}"><path d="${torso}"/></clipPath><g clip-path="url(#${id})">${moved(-100, -146, look.collar)}</g>`;
  }
  if (bag) out += stroke("M-30 8L32 108", "#6b4630", 7) + fill("M18 92h40v34q0 6-6 6H24q-6 0-6-6z", "#8a5a3c") + fill("M18 92h40v13H18z", "#6b4630");
  const front = arms.map((arm, i) => {
    if (view === "side" && !i) return "";
    const isRight = i || right;
    const sleeve = limb([isRight ? wide - 10 : 10 - wide, 26], arm, cloth, slim.arm) + (look.bare ? shortSleeve(look, [isRight ? wide - 8 : 8 - wide, 24], arm[0], !isRight !== (flip < 0)) : "") + `<g opacity=".16">${stroke(`M${isRight ? wide - 10 : 10 - wide} 30L${arm[0]}L${arm[1]}`, "#000", 3)}</g>`;
    const thing = holds === i ? moved(arm[1][0], arm[1][1] - 16, THINGS[look.thing], `scale(${flip} 1)`) : "";
    return sleeve + thing + hand(arm[1], look.skin, slim.hand, open === 2 || (open === 1 && i === 1), i ? 1 : -1);
  }).join("");
  return [out, front];
}

// The markup of one pose on a sheet of 300 by 312, without a background.
export function figure(id, name, { mirrored = false, golden = false } = {}) {
  const look = LOOKS[id];
  const pose = { view: "front", turn: 0, eyes: "open", mouth: "smile", ...POSES[name] };
  const [x, y, size, angle] = pose.at;
  mirrored = mirrored !== Boolean(pose.flipped);
  const flip = mirrored ? -1 : 1;
  const [trunk, arms] = body(look, pose, flip);
  const { view, tilt = 0, big = 1, after, before, under } = pose;
  const hatOrPhones = /M56 92c-4|M54 66c0/.test(look.worn);
  const phones = name === "music" && look.cut !== "bubble" && !hatOrPhones
    ? stroke("M58 94C52 14 148 14 142 94", "#2b2d3c", 8) + '<rect x="46" y="78" width="19" height="38" rx="9" fill="#e0567a"/><rect x="135" y="78" width="19" height="38" rx="9" fill="#e0567a"/>' : "";
  const turned = (inner, more = "") => `<g transform="scale(${big}) translate(-100 -146) rotate(${tilt} 100 140)" ${more}>${inner}</g>`;
  const top = turned(head(look, view, pose) + phones);
  const locks = look.anime ? animeHair(look) : look.behind;
  const behind = view === "front" && locks ? turned(locks, `fill="${look.hair}"`) : "";
  // A big open hand, close to the viewer.
  const reach = name === "reach" ? limb([128, 184], [[92, 214], [74, 218]], look.bare ? look.skin : (look.sleeve ?? look.top), 44) + moved(66, 204, inked("M-16-10l-10-32M-5-15l-3-38M8-15l6-36M19-8l18-27M-18 10l-26-10", look.skin, 15) + dot(0, 0, 27, look.skin), "rotate(-14)") : "";
  // The clouds of a thought hold what this person loves.
  const thought = name === "think" ? moved(246, 72, THINGS[look.thing], `scale(${0.72 * flip} .72)`) : "";
  const person = `<g class="inked" transform="translate(${x} ${y}) rotate(${angle}) scale(${size})">${behind}${under ? arms : ""}${trunk}${top}${under ? "" : arms}</g>`;
  const all = (EXTRAS[before]?.(look) ?? "") + thought + person + (reach && `<g class="inked">${reach}</g>`) + (EXTRAS[after]?.(look) ?? "");
  return (golden ? `<g opacity=".55">${rays(150, 120, 20, 0.15, "#ffe28a")}</g>` : "") + (mirrored ? `<g transform="translate(300 0) scale(-1 1)">${all}</g>` : all);
}
