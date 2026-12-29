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

// The saved pictures someone may post, and which one goes with a post. Most posts stay text only.
export const photosFor = (person) => (person?.library?.pictures ?? []).filter((p) => p.use !== "profile");
export function pickPhoto(photos, key) {
  const roll = dice(`photo ${key}`);
  return roll() < 0.35 ? photos[Math.floor(roll() * photos.length)] : undefined;
}

// Whether a post without a saved picture gets a new one.
export const wantsNew = (key) => dice(`new picture ${key}`)() < 0.4;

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
