// Run with `node --test tests/call.test.mjs`. pytest runs it too when Node is installed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { captions, edges, getSpeech, naturalSeconds, playSpeed, soFar, takeSentences, withFeeling } from "../src/companion/static/speech.js";
import { Turns } from "../src/companion/static/turns.js";
import { TurnDetector, wav } from "../src/companion/static/vad.js";

const FRAME = 512; // 32 ms at 16 kHz
const frame = (level) => new Float32Array(FRAME).fill(level);
const QUIET = 0.001;
const VOICE = 0.1;

function run(detector, ...parts) {
  const heard = [];
  for (const [level, ms, guarded] of parts) {
    for (let i = 0; i < ms / 32; i++) {
      const event = detector.hear(frame(level), guarded);
      if (event) heard.push(event);
    }
  }
  return heard;
}

test("a turn ends after the pause and keeps the moment before it was noticed", () => {
  const heard = run(new TurnDetector({ pauseMs: 700 }), [QUIET, 1000], [VOICE, 1000], [QUIET, 1000]);
  assert.deepEqual(heard.map((e) => e.type), ["start", "end"]);
  const ms = heard[1].samples.length / 16;
  assert.ok(ms > 1900 && ms < 2300, `${ms} ms`);
});

test("a short pause does not end the turn", () => {
  const heard = run(
    new TurnDetector({ pauseMs: 700 }), [QUIET, 500], [VOICE, 500], [QUIET, 400], [VOICE, 500], [QUIET, 900],
  );
  assert.deepEqual(heard.map((e) => e.type), ["start", "end"]);
});

test("a click is not a turn", () => {
  assert.deepEqual(run(new TurnDetector(), [QUIET, 500], [VOICE, 60], [QUIET, 1000]), []);
});

test("interrupting takes a longer sound than starting a turn", () => {
  const cough = 160;
  assert.equal(run(new TurnDetector(), [QUIET, 500], [VOICE, cough]).length, 1);
  assert.equal(run(new TurnDetector(), [QUIET, 500, true], [VOICE, cough, true], [QUIET, 900, true]).length, 0);
  assert.equal(run(new TurnDetector(), [QUIET, 500, true], [VOICE, 500, true]).length, 1);
});

test("steady background noise is learned", () => {
  const detector = new TurnDetector();
  run(detector, [0.03, 30000]);
  assert.deepEqual(run(detector, [0.03, 5000]), []);
  assert.equal(run(detector, [0.3, 500])[0].type, "start");
});

test("wav has a correct header and samples", () => {
  const view = new DataView(wav(new Float32Array([0, 1, -1])));
  assert.equal(view.byteLength, 44 + 6);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getInt16(46, true), 32767);
});

test("sentences come out as soon as they are complete", () => {
  assert.deepEqual(takeSentences("Oh no. Really? I th"), [["Oh no.", "Really?"], "I th"]);
  assert.deepEqual(takeSentences("Wait."), [[], "Wait."]);
  assert.deepEqual(takeSentences("Wait.", true), [["Wait."], ""]);
  assert.deepEqual(takeSentences("Dr. Rao paid 3.5 lakh. Ok"), [["Dr. Rao paid 3.5 lakh."], "Ok"]);
  assert.deepEqual(takeSentences("  ", true), [[], ""]);
});

test("captions leave out stage directions, emoji and markdown", () => {
  assert.equal(captions("[laughs] That's *so* good 😂"), "That's so good");
});

const SHELDON = { id: "sheldon", name: "Sheldon", inspired_by: "Sheldon Cooper" };
const JOBS = { id: "jobs", name: "Jobs" };
const MUNGER = { id: "munger", name: "Munger" };

function speakers(...lines) {
  const turns = new Turns([SHELDON, JOBS], [SHELDON, JOBS, MUNGER]);
  return lines.map((line) => {
    const turn = turns.take(line);
    return turn && [turn.by, turn.text];
  });
}

test("each line of a group reply goes to the person it names", () => {
  assert.deepEqual(
    speakers("Jobs: No.", "it's ugly", "**Sheldon:** That is subjective.", "Sheldon Cooper: Note: wrong", "Jobs:", "[react 😂]"),
    [["jobs", "No."], ["jobs", "it's ugly"], ["sheldon", "That is subjective."], ["sheldon", "Note: wrong"], ["jobs", ""], ["jobs", "[react 😂]"]],
  );
  assert.deepEqual(speakers("no name yet"), [["sheldon", "no name yet"]]);
});

test("lines for the person, or for someone who left the group, are dropped", () => {
  assert.deepEqual(speakers("You: I agree", "so true", "Munger: hello", "Jobs: ok"), [null, null, null, ["jobs", "ok"]]);
});

test("a line can answer another member or the person", () => {
  const turns = new Turns([SHELDON, JOBS], [SHELDON, JOBS, MUNGER]);
  assert.deepEqual(turns.take("Jobs > Sheldon: No."), { by: "jobs", to: "sheldon", text: "No." });
  assert.deepEqual(turns.take("**Sheldon → You:** [react 😂]"), { by: "sheldon", to: "you", text: "[react 😂]" });
  assert.deepEqual(turns.take("Jobs -> Jobs:hm"), { by: "jobs", to: undefined, text: "hm" });
  assert.deepEqual(turns.take("2 > 1: obviously"), { by: "jobs", to: undefined, text: "2 > 1: obviously" });
  assert.equal(turns.take("You > Jobs: I agree"), null);
});

test("quotation marks around a whole line are dropped, others stay", () => {
  assert.deepEqual(speakers("Jobs: “Fine.”  ", 'Jobs: "a" and "b"'), [["jobs", "Fine."], ["jobs", '"a" and "b"']]);
});

test("words appear as they are said", () => {
  const text = "one two three four";
  assert.deepEqual([0, 0.3, 0.5, 1].map((part) => soFar(text, part)), ["one", "one two", "one two", text]);
});

const LINE = "I had a really long day at work, and nobody even said thank you.";

test("a voice in a hurry is slowed to how fast people talk", () => {
  const natural = naturalSeconds(LINE); // 17 syllables, about four a second, and a comma
  assert.ok(natural > 3.8 && natural < 4.8, String(natural));
  assert.ok(Math.abs(playSpeed(natural * 0.95, natural) - 0.95) < 0.01);
  assert.equal(playSpeed(6, natural), 1); // slow enough already
  assert.equal(playSpeed(1, natural), 0.9); // more would sound stretched
  assert.equal(playSpeed(2, naturalSeconds("")), 1);
  assert.ok(naturalSeconds(LINE, 1.08) < natural); // some people do talk faster
  assert.ok(naturalSeconds("मुझे आज बहुत काम था") > 1);
});

test("silence around the words does not count as talking", () => {
  const sound = new Float32Array(1000).fill(0.5, 200, 700);
  assert.deepEqual(edges(sound, 1000), [0.2, 0.7]);
});

test("a voice that fails for a moment is asked for again", async () => {
  const answers = [];
  globalThis.fetch = async () => {
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const no = (lasting) => Response.json({ reason: "no", lasting }, { status: 502 });
  const yes = () => new Response("sound", { headers: { "X-Pace": "1.05" } });

  answers.push(new TypeError("Failed to fetch"), no(false), yes());
  assert.equal((await getSpeech("hi", "zed", { waits: [1, 1] })).pace, 1.05);

  answers.push(no(true), yes());
  await assert.rejects(getSpeech("hi", "zed", { waits: [1, 1] }), { message: "no", lasting: true });
  assert.equal(answers.length, 1); // a missing key does not come back by itself

  answers.unshift(new TypeError("Failed to fetch"));
  await assert.rejects(getSpeech("hi", "zed"), { message: "The connection was lost" });

  globalThis.fetch = (_, { signal }) => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason)));
  const awake = setInterval(() => {}, 100); // Node would stop before the time is up
  await assert.rejects(getSpeech("hi", "zed", { limit: 5 }), { message: "The voice took too long" });
  clearInterval(awake);
});

test("the feeling of a sentence goes on until there is another", () => {
  assert.deepEqual(withFeeling("[angry] No."), ["[angry] No.", "[angry]"]);
  assert.deepEqual(withFeeling("[laughs] Stop it.", "[angry]"), ["[angry] [laughs] Stop it.", "[angry]"]);
  assert.deepEqual(withFeeling("[tender] Sorry.", "[angry]"), ["[tender] Sorry.", "[tender]"]);
  assert.deepEqual(withFeeling("Hello."), ["Hello.", ""]);
});
