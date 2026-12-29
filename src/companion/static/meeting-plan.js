// Decides what happens next in a discussion, meeting or conference, and who speaks. Nothing here
// touches the page, so all of it can be tested.
//
// A session is { kind, topic, at, who, lead, speakers, minds, state, turns, limit, left, queue, next }:
//   who       ids of those who take part. `lead` is one of them, for a meeting or conference.
//   minds     per id { stance, why, firm, eager, clash, title, thought }. Only the person at the screen sees them all.
//   state     "running", "paused" or "done"
//   turns     how many turns the characters took
//   limit     after how many turns a meeting comes to its decision
//   left      turns left before a discussion waits for you
//   queue     steps that are already fixed, as { act, by }
//   next      who the last speaker wants to hear

export const MOST = 8; // the same limit as in meetings.py
export const ALONE = 12; // turns a discussion goes on without you
const MOST_TALKS = 5;
const LONGEST = 30; // turns of a meeting, however much you say

export const KINDS = {
  discussion: { name: "Discussion", topic: "What is it about?", hint: "Is it ever right to lie?", lead: "", end: "End discussion", what: "Everyone argues freely. Join in whenever you like." },
  meeting: { name: "Meeting", topic: "What should it decide?", hint: "Pick a name for my shop", lead: "Who leads it", end: "Decide now", what: "Works towards a goal and ends with decisions and who does what." },
  conference: { name: "Conference", topic: "What is it about?", hint: "The future of cities", lead: "Who hosts it", end: "End conference", what: "One short talk after another, with questions after each." },
};

const mindOf = (session, id) => session.minds[id] ?? {};

export function begin({ kind, topic, who, lead, minds, at = Date.now(), aloud = false }) {
  const session = { kind, topic, at, who, lead: lead ?? "", speakers: [], minds, state: "running", turns: 0, left: ALONE, queue: [], next: null, aloud };
  const keen = [...who].sort((a, b) => (minds[b]?.eager ?? 3) - (minds[a]?.eager ?? 3));
  if (kind !== "discussion") session.lead ||= keen[0];
  if (kind === "discussion") session.queue = [{ act: "open", by: keen[0] }];
  if (kind === "meeting") {
    session.limit = Math.min(18, Math.max(9, who.length * 3));
    session.queue = [{ act: "open", by: session.lead }];
  }
  if (kind === "conference") {
    // With only two people the host gives a talk as well.
    session.speakers = keen.filter((id) => who.length < 3 || id !== session.lead).slice(0, MOST_TALKS);
    session.queue = [
      { act: "open", by: session.lead },
      ...session.speakers.flatMap((by) => [{ act: "speech", by }, { act: "ask", to: by }, { act: "answer", by }, { act: "wait", by }]),
      { act: "end", by: session.lead },
    ];
  }
  return session;
}

// ---- Who speaks ----

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The ids of those whose name is in a text, in the order they are named.
export function named(text, people) {
  return people
    .map(({ id, name }) => [text.search(new RegExp(`(?<!\\p{L})${escape(name)}(?!\\p{L})`, "iu")), id])
    .filter(([at]) => at >= 0)
    .sort(([a], [b]) => a - b)
    .map(([, id]) => id);
}

// How much someone wants the floor now. Their personality decides most of it: how eager they are about the
// subject, how firm they stand, and whom they clash with.
function urge(id, session, said, people) {
  const mind = mindOf(session, id);
  const last = said.at(-1);
  const before = said.findLastIndex((m) => m.by === id);
  const quiet = before < 0 ? Math.min(said.length, 6) * 1.5 + 3 : Math.min(said.length - 1 - before, 6);
  let want = (mind.eager ?? 3) * 0.7 + quiet * 0.5;
  if (!last) return want;
  if (last.by === id) return -100;
  if (last.to === id) want += 5;
  if (session.next === id) want += 3;
  if (!last.to && named(last.text, people)[0] === id) want += 3;
  if (last.by) {
    const other = mindOf(session, last.by);
    if (mind.clash === last.by || other.clash === id) want += 1 + (mind.firm ?? 3) * 0.4;
  }
  // Two people who only answer each other let the others in after a while.
  const lately = said.slice(-3).map((m) => m.by);
  if (lately.length === 3 && new Set(lately).size === 2 && lately.includes(id)) want -= 6;
  return want;
}

export function speaker(session, said, people, random = Math.random, but = []) {
  const free = session.who.filter((id) => !but.includes(id));
  const last = said.at(-1);
  if (last && !last.by) {
    // You spoke. Whoever you name or answer goes first.
    const [first] = [...named(last.text, people), last.to].filter((id) => free.includes(id));
    if (first) return first;
  }
  return free
    .map((id) => [urge(id, session, said, people) + random() * 2, id])
    .reduce((best, one) => (one[0] > best[0] ? one : best))[1];
}

// ---- What happens ----

// The next step: { act, by }, { act: "wait", by } for your questions after a talk, { act: "pause" } when they wait for
// you, or { act: "notes" } when it is over. `said` is what was said in this session, `people` are { id, name }.
export function next(session, said, people, random = Math.random) {
  const [step] = session.queue;
  if (!step && session.ending) return { act: "notes" };
  if (step) {
    if (step.act !== "ask") return step;
    return { act: "ask", by: speaker({ ...session, next: null }, said, people, random, [step.to]), to: step.to };
  }
  if (session.kind === "conference") return { act: "notes" };
  if (session.kind === "discussion") {
    return session.left > 0 ? { act: "talk", by: speaker(session, said, people, random) } : { act: "pause" };
  }
  if (session.turns >= session.limit) return { act: "propose", by: session.lead };
  // The lead brings it back to the goal now and then, unless they just spoke.
  if (session.turns % 5 === 0 && said.at(-1)?.by && said.at(-1).by !== session.lead) return { act: "steer", by: session.lead };
  return { act: "talk", by: speaker(session, said, people, random) };
}

// Keeps count after a step. `turn` is what the server gave back for it.
export function took(session, step, turn = {}) {
  if (session.queue.length) session.queue.shift();
  if (step.act === "wait") return;
  session.turns += 1;
  session.left -= 1;
  session.next = turn.next && turn.next !== "you" ? turn.next : null;
  const mind = (session.minds[step.by] ??= {});
  if (turn.stance) {
    if (mind.stance && mind.firm && turn.firm < mind.firm) mind.moved = true;
    Object.assign(mind, { stance: turn.stance, firm: turn.firm });
  }
  if (turn.thought) mind.thought = turn.thought;
  if (step.act === "propose") {
    session.ending = true;
    const others = session.who.filter((id) => id !== session.lead);
    session.queue = others.map((by) => ({ act: "vote", by }));
  }
}

// You said something. A discussion goes on for longer, a meeting gives it time, and at a conference the one who is
// asked answers before anything else happens.
export function heard(session, message, people) {
  session.left = ALONE;
  session.next = null;
  if (session.kind === "meeting" && !session.ending) {
    session.limit = Math.min(LONGEST, Math.max(session.limit, session.turns + 3));
  }
  // An objection to the plan is answered by the lead, before the others go on.
  if (session.kind === "meeting" && session.ending) session.queue.unshift({ act: "answer", by: session.lead });
  if (session.kind === "conference") {
    const [step] = session.queue;
    const asked = [...named(message.text, people), message.to].find((id) => session.who.includes(id));
    const spoke = session.speakers.findLast((id) => !session.queue.some((s) => s.act === "speech" && s.by === id));
    const by = asked ?? spoke ?? session.lead;
    if (step?.act === "answer" && step.by === by) return; // they answer you and the other question together
    session.queue.unshift({ act: "answer", by });
  }
}

// Brings it to an end: a meeting still makes its decision, the others go to the notes.
export function wrapUp(session) {
  session.state = "running";
  if (session.kind === "meeting" && !session.ending) {
    session.queue = [];
    session.limit = 0;
    return;
  }
  session.queue = [];
  session.ending = true;
}
