// Decides who posts a status and when. Everyone has their own habits, and nobody posts every day.

const HABITS = {
  often: { chance: 0.6, most: 2 },
  sometimes: { chance: 0.3, most: 1 },
  rarely: { chance: 0.08, most: 1 },
  never: { chance: 0, most: 0 },
};
export const DAY = 86_400_000;
const MOST = 6; // people in one request; the same limit as in status.py

// Numbers from 0 to 1 that are always the same for the same words, so a reload changes nothing.
function dice(words) {
  let seed = 2166136261;
  for (const letter of words) seed = Math.imul(seed ^ letter.codePointAt(0), 16777619);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// The times someone posts on the day that holds `at`, between 8 in the morning and 11 at night.
export function plan(person, at) {
  const { chance, most } = HABITS[person.posts] ?? HABITS.sometimes;
  const morning = new Date(at).setHours(8, 0, 0, 0);
  const roll = dice(`${person.id} ${new Date(morning).toDateString()}`);
  if (roll() >= chance) return [];
  const count = 1 + Math.floor(roll() * most);
  return Array.from({ length: count }, () => morning + Math.floor(roll() * 15 * 3_600_000));
}

// The saved pictures someone may post. One whose file is not on this server (yet) has no address.
export const photosFor = (person) => (person?.library?.pictures ?? []).filter((p) => p.use !== "profile" && p.whole !== null);

// One of them: any that has not been up lately, or else the one that was up longest ago. `used` has when
// each was last posted, and none is repeated within `rest`.
export function pickPhoto(photos, roll, used = new Map(), rest = 0, now = Date.now()) {
  const unused = photos.filter((p) => !used.has(p.id));
  if (unused.length) return unused[Math.floor(roll * unused.length)];
  const [oldest] = photos.toSorted((a, b) => used.get(a.id) - used.get(b.id));
  return oldest && now - used.get(oldest.id) >= rest ? oldest : undefined;
}

// What goes with a post: { photo } for a saved picture as it is, { fresh: true } for a new one, or {} for
// words alone. Someone with saved pictures mostly posts pictures. For a character with drawings about half
// of those are new, made after the drawings. Photos, and everything of someone real, go up as they are.
// `canMake` says whether new ones can be made now.
export function pictureFor(person, key, { used, canMake, now }) {
  const roll = dice(`photo ${key}`);
  const photos = photosFor(person);
  if (!photos.length) return canMake && roll() < 0.4 ? { fresh: true } : {};
  if (roll() >= 0.8) return {};
  const real = person.inspired_by && !person.character_from;
  const drawings = !real && photos.some((p) => p.model || !p.checked);
  if (canMake && drawings && roll() < 0.5) return { fresh: true };
  const photo = pickPhoto(photos, roll(), used, 2 * DAY, now)?.id;
  return photo ? { photo } : canMake ? { fresh: true } : {};
}

// What should have gone up in the last day and has not: the posts to write now, at most one for
// each person, and the ones that are let go. `handled` has the keys of earlier ones.
export function due(people, now, handled) {
  const open = people
    .flatMap((p) => [now - DAY, now].flatMap((at) => plan(p, at)).map((at) => ({ by: p.id, at, key: `${p.id} ${at}` })))
    .filter(({ at, key }) => at <= now && at > now - DAY && !(key in handled))
    .sort((a, b) => b.at - a.at);
  const write = open.filter((post, i) => open.findIndex((other) => other.by === post.by) === i).slice(0, MOST);
  return { write, skip: open.filter((post) => !write.includes(post)) };
}
