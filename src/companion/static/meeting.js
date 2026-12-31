// Discussions, meetings and conferences in a group: runs them, and shows the bar above the chat and the page to
// start one. What happens next is decided in meeting-plan.js. Each turn is written by one character alone
// (meetings.py), so this asks for one turn after another.
//
// A session is saved with its chat as `meeting`, so it can be continued after the page was closed.
import { documentsIn } from "./files.js";
import { el, icon } from "./format.js";
import { groups } from "./groups.js";
import { KINDS, MOST, begin, heard, next, took, wrapUp } from "./meeting-plan.js";
import { toast } from "./panels.js";
import { tidy } from "./manners.js";
import { forModel, playThrough, silence } from "./voice.js";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const QUESTIONS = 20_000; // how long a conference waits for yours after a talk
const BUSY = 20_000; // before another try when the free services need a break
const TRIES = 4;

let app = {};
const runs = {}; // per chat the round that is going on now: { stopped, controller, waiting, note }

// app has chat(id), contact(id), members(id), people(), name(id), current(), draw(node, person), hear(id, signal),
// say(id, message), typing(id, who), voice(text, by, signal), changed(id), save(), writing(id), route(), isLocal(),
// open(id) and yourName().
export function setUpMeetings(all) {
  app = all;
}

const sessionOf = (id) => app.chat(id)?.meeting;
// Whether what you write goes to a session instead of the ordinary group chat.
export const inMeeting = (id) => ["running", "paused"].includes(sessionOf(id)?.state);
export const isRunning = () => Object.values(runs).some((run) => !run.stopped);

const said = (id) => {
  const { at } = sessionOf(id);
  return app.chat(id).log.filter((m) => m.at >= at && !m.deleted && !m.notes).map((m) => ({
    by: m.role === "user" ? "" : (m.by ?? ""),
    to: m.to ?? m.quote?.by ?? "",
    text: forModel(m),
  })).filter((m) => m.text);
};

// Those who still exist. Someone may have been deleted since it was paused.
const present = (id) => app.members(id).filter((p) => sessionOf(id).who.includes(p.id));

async function ask(id, what, more, signal) {
  const { kind, topic } = sessionOf(id);
  const { log } = app.chat(id);
  // What the last lines are about decides which parts of a long document go along.
  const files = await documentsIn(log, `${topic} ${log.slice(-3).map((m) => m.text).join(" ")}`, { lately: 40, room: 4000 });
  const response = await fetch(`/api/meeting/${what}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kind, topic, who: present(id).map((p) => p.id), your_name: app.yourName(), route: app.route(), files, ...more,
    }),
    signal,
  });
  if (response.ok) return response.json();
  const problem = new Error((await response.json().catch(() => ({}))).detail ?? `It could not go on (${response.status}).`);
  problem.busy = response.status === 503;
  throw problem;
}

// The free services allow only so many words a minute, so a refusal is tried again after a while.
async function patiently(id, run, what, more) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask(id, what, more, run.controller.signal);
    } catch (error) {
      if (run.stopped || !error.busy || attempt === TRIES) throw error;
      app.typing(id, false);
      tell(id, run, "The free services need a short break. It goes on by itself.");
      await sleep(BUSY * attempt);
      if (run.stopped) throw error;
      tell(id, run, "");
    }
  }
}

function tell(id, run, note) {
  run.note = note;
  if (id === app.current()) drawMeeting();
}

const reading = (text) => Math.min(9000, 1800 + 32 * text.length);

// Nothing new appears while you are writing or have the app out of sight.
async function whenYouAreReady(id, run) {
  while (!run.stopped && (document.hidden || app.writing(id))) await sleep(500);
}

export async function goOn(id) {
  halt(id);
  const session = sessionOf(id);
  const run = (runs[id] = { stopped: false, controller: new AbortController(), note: "" });
  session.state = "running";
  delete session.problem;
  drawMeeting();
  let free = 0; // when the last message has been read
  try {
    if (present(id).length < 2) throw new Error("At least two people are needed to go on.");
    session.who = present(id).map((p) => p.id);
    await app.hear(id, run.controller.signal);
    if (!Object.keys(session.minds).length) {
      tell(id, run, "Everyone is thinking about it…");
      const { minds } = await patiently(id, run, "prepare", {});
      if (run.stopped) return;
      Object.assign(session, begin({ ...session, minds }));
      tell(id, run, "");
      app.save();
    }
    while (!run.stopped) {
      const people = present(id).map((p) => ({ id: p.id, name: p.name }));
      const step = next(session, said(id), people);
      if (step.act === "pause") {
        session.state = "paused";
        session.waits = true;
        break;
      }
      if (step.act === "wait") {
        tell(id, run, `Any questions for ${app.name(step.by)}? Write one, or the next part starts by itself.`);
        run.skip = null;
        await Promise.race([sleep(QUESTIONS), new Promise((done) => (run.skip = done))]);
        await whenYouAreReady(id, run);
        if (run.stopped) break;
        run.skip = null;
        tell(id, run, "");
        took(session, step);
        continue;
      }
      if (step.act === "notes") {
        tell(id, run, "Writing the notes…");
        const { text } = await patiently(id, run, "notes", { said: said(id) });
        if (run.stopped) break;
        session.state = "done";
        app.say(id, { role: "assistant", text, notes: KINDS[session.kind].name });
        break;
      }
      app.typing(id, step.by);
      const turn = await patiently(id, run, "turn", {
        act: step.act,
        by: step.by,
        lead: session.lead,
        speakers: session.speakers,
        minds: Object.fromEntries(
          session.who.map((who) => {
            const { stance = "", why = "", thought = "", firm = 3, title = "" } = session.minds[who] ?? {};
            return [who, { stance, why, thought, firm, title }];
          }),
        ),
        said: said(id),
      });
      const voice = session.aloud && !app.isLocal() && (await app.voice(tidy(turn.text, { voice: true }), step.by, run.controller.signal));
      await sleep(Math.max(0, free - Date.now()));
      await whenYouAreReady(id, run);
      if (run.stopped) break;
      app.typing(id, false);
      took(session, step, turn);
      const message = {
        role: "assistant", by: step.by, text: tidy(turn.text, { voice: Boolean(voice) }),
        ...(turn.to && { to: turn.to }), ...(voice && { voice }),
        ...(step.act === "speech" && { talk: session.minds[step.by]?.title || session.topic }),
      };
      app.say(id, message);
      drawMeeting();
      const from = Date.now();
      if (voice && id === app.current()) await playThrough(message);
      // Also when there is no sound, or it ended at once.
      free = Math.max(Date.now() + 700, from + reading(turn.text));
    }
  } catch (error) {
    if (!run.stopped) {
      session.state = "paused";
      session.problem = error instanceof TypeError ? "No connection. Press Continue to go on." : error.message;
    }
  }
  if (run.stopped) return;
  run.stopped = true;
  app.typing(id, false);
  app.save();
  drawMeeting();
}

// Stops what is going on now without changing the session.
export function halt(id) {
  const run = runs[id];
  if (!run || run.stopped) return;
  run.stopped = true;
  run.controller.abort();
  run.skip?.();
  app.typing(id, false);
}

export function pause(id) {
  if (sessionOf(id)?.state !== "running") return;
  halt(id);
  silence();
  sessionOf(id).state = "paused";
  app.save();
  drawMeeting();
}

// You wrote something during a session.
export function youSaid(id) {
  const session = sessionOf(id);
  const last = app.chat(id).log.at(-1);
  delete session.waits;
  if (Object.keys(session.minds).length) {
    heard(session, { text: last.text, to: last.quote?.by }, present(id).map((p) => ({ id: p.id, name: p.name })));
  }
  return goOn(id);
}

// ---- The bar above the chat ----

const button = (label, act, main = false) => {
  const node = el("button", main ? "main" : "plain", label);
  node.type = "button";
  node.addEventListener("click", act);
  return node;
};

let opened = false; // whether everyone's position is shown

function position(session, who) {
  const mind = session.minds[who] ?? {};
  const row = el("li");
  const face = el("span", "avatar");
  face.setAttribute("aria-hidden", "true");
  app.draw(face, app.person(who));
  const words = el("div");
  const name = el("strong", "", app.name(who));
  if (who === session.lead) name.append(el("small", "", session.kind === "conference" ? " hosts" : " leads"));
  if (mind.moved) name.append(el("small", "moved", " less sure than before"));
  words.append(name, el("p", "", mind.stance || "Hasn't said what they think"));
  if (mind.thought) words.append(el("p", "thought", mind.thought));
  const firm = el("span", "firm");
  firm.title = `How firm: ${mind.firm ?? 3} of 5`;
  firm.setAttribute("role", "img");
  firm.setAttribute("aria-label", firm.title);
  for (let i = 1; i <= 5; i++) firm.append(el("i", i <= (mind.firm ?? 3) ? "on" : ""));
  row.append(face, words, firm);
  return row;
}

function state(session, run) {
  if (session.problem) return session.problem;
  if (run && !run.stopped && run.note) return run.note;
  if (session.waits) return "They are waiting for you. Say something, or let them go on.";
  if (session.state === "paused") return "Paused";
  if (session.ending) return session.kind === "meeting" ? "Deciding" : "Closing";
  if (session.kind === "conference") {
    const left = session.queue.filter((s) => s.act === "speech").length;
    const now = Math.min(session.speakers.length, session.speakers.length - left);
    return now ? `Talk ${now} of ${session.speakers.length}` : "Opening";
  }
  return "Join in whenever you like";
}

export function drawMeeting() {
  const id = app.current();
  const session = id && sessionOf(id);
  const bar = $("meeting-bar");
  bar.hidden = !session || session.state === "done";
  if (bar.hidden) return bar.replaceChildren();
  const run = runs[id];
  const running = session.state === "running" && Boolean(run); // without a round the page was opened again
  const about = el("button", "about-meeting");
  about.type = "button";
  about.setAttribute("aria-expanded", String(opened));
  about.title = "What everyone thinks";
  const words = el("span");
  words.append(el("strong", "", `${KINDS[session.kind].name}: ${session.topic}`), el("small", "", state(session, run)));
  about.append(icon("podium"), words, icon("down", opened ? "up" : ""));
  about.addEventListener("click", () => {
    opened = !opened;
    drawMeeting();
  });
  const acts = el("div", "acts");
  if (running && run.skip) acts.append(button("No questions", () => run.skip?.()));
  acts.append(running ? button("Pause", () => pause(id)) : button("Continue", () => {
    delete session.waits;
    session.left = Math.max(session.left, 12);
    goOn(id);
  }, true));
  if (!session.ending) {
    acts.append(button(KINDS[session.kind].end, () => {
      if (!said(id).some((m) => m.by)) return forget(id);
      delete session.waits;
      wrapUp(session);
      goOn(id);
    }));
  } else {
    acts.append(button("Stop", () => forget(id)));
  }
  const parts = [about, acts];
  if (opened && Object.keys(session.minds).length) {
    const list = el("ul");
    list.append(...session.who.filter((who) => app.person(who)).map((who) => position(session, who)));
    parts.push(list);
  }
  bar.replaceChildren(...parts);
}

// Ends it at once, without notes. What was said stays.
function forget(id) {
  halt(id);
  silence();
  sessionOf(id).state = "done";
  app.save();
  drawMeeting();
}

// ---- Starting one ----

let group = null; // the group it is for, or null to bring people together for it

const picked = () => [...$("meeting-people").querySelectorAll(":checked")].map((box) => box.value);
const kindNow = () => $("meeting-kinds").querySelector(":checked").value;

function check() {
  const kind = KINDS[kindNow()];
  const who = picked();
  for (const box of $("meeting-people").querySelectorAll("input")) box.disabled = !box.checked && who.length >= MOST;
  $("meeting-topic-label").textContent = kind.topic;
  $("meeting-topic").placeholder = kind.hint;
  $("meeting-lead-row").hidden = !kind.lead;
  $("meeting-lead-label").textContent = kind.lead;
  const lead = $("meeting-lead").value;
  $("meeting-lead").replaceChildren(
    new Option("Whoever cares most", ""), ...who.map((id) => new Option(app.name(id), id, false, id === lead)),
  );
  $("meeting-hint").textContent = who.length < 2 ? "Pick at least two" : `${who.length} of up to ${MOST} take part`;
  $("meeting-go").disabled = who.length < 2 || !$("meeting-topic").value.trim();
}

function drawKinds() {
  $("meeting-kinds").replaceChildren(
    ...Object.entries(KINDS).map(([id, kind], i) => {
      const label = el("label");
      const radio = el("input");
      Object.assign(radio, { type: "radio", name: "kind", value: id, checked: !i });
      const words = el("span");
      words.append(el("strong", "", kind.name), el("small", "", kind.what));
      label.append(radio, words);
      return label;
    }),
  );
}

// Without a group everyone can be picked, and a new group is made for it.
export function planMeeting(contact = null) {
  group = contact;
  if (group && inMeeting(group.id)) return toast("End the one that is going on first");
  drawKinds();
  const all = group ? app.members(group.id) : app.people();
  $("meeting-people").replaceChildren(
    ...all.map((person, i) => {
      const row = el("label");
      const box = el("input");
      Object.assign(box, { type: "checkbox", value: person.id, checked: Boolean(group) && i < MOST });
      const face = el("span", "avatar");
      face.setAttribute("aria-hidden", "true");
      app.draw(face, person);
      const words = el("span", "", person.name);
      words.append(el("small", "", person.summary));
      row.append(box, face, words);
      row.dataset.known = `${person.name} ${person.inspired_by ?? ""} ${person.character_from ?? ""} ${person.summary}`.toLowerCase();
      return row;
    }),
  );
  $("meeting-topic").value = $("meeting-search").value = "";
  $("meeting-aloud").checked = false;
  $("meeting-aloud").closest("label").hidden = app.isLocal();
  check();
  $("meeting").showModal();
  $("meeting-topic").focus();
}

for (const what of ["input", "change"]) $("meeting-form").addEventListener(what, (event) => {
  if (event.target.id !== "meeting-search") return check();
  const wanted = event.target.value.trim().toLowerCase();
  for (const row of $("meeting-people").children) row.hidden = !row.dataset.known.includes(wanted);
});
$("meeting-form").addEventListener("keydown", (event) => {
  // Enter would start it, or press Cancel, before everything is filled in.
  if (event.key === "Enter" && event.target.tagName === "INPUT") event.preventDefault();
});
$("meeting-cancel").addEventListener("click", () => $("meeting").close());
$("meeting-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const topic = $("meeting-topic").value.trim();
  const who = picked();
  if (who.length < 2 || !topic) return;
  $("meeting").close();
  if (!group) {
    group = { id: `group-${crypto.randomUUID()}`, made: Date.now(), name: topic.slice(0, 60), members: who };
    groups.push(group);
    localStorage.setItem("groups", JSON.stringify(groups));
  }
  const { id } = group;
  app.open(id);
  app.chat(id).meeting = {
    kind: kindNow(), topic, at: Date.now(), who, lead: $("meeting-lead").value, aloud: $("meeting-aloud").checked,
    speakers: [], minds: {}, state: "running", turns: 0, left: 12, queue: [],
  };
  opened = false;
  app.save();
  goOn(id);
});
