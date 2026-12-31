// Works out who is speaking in a reply that one model wrote for a whole group.

import { afterName } from "./manners.js";

const PREFIX = /^[\s*_[]*([^:\n]{1,60}?)[\s*_\]]*:[*_]*\s*/;
const ARROW = /\s*(?:->|>|→)\s*/;
const MARKS = /^[\s*_[@]+|[\s*_\]]+$/g;
const THE_PERSON = /^(?:you|user|them)$/i;

// Models like to put quotation marks around a whole line, as in a script.
const unquoted = (text) => text.trimEnd().replace(/^(?:"([^"]*)"|“([^“”]*)”)$/, (_, a, b) => a ?? b);

export class Turns {
  #ids = new Map();
  #members;
  #by;

  // `everyone` also covers people who have left the group, because the model may still see their
  // old messages and write for them.
  constructor(members, everyone = members) {
    this.#members = new Set(members.map((p) => p.id));
    for (const p of [...everyone].reverse().concat(members)) {
      for (const name of [p.inspired_by, p.name]) if (name) this.#ids.set(name.toLowerCase(), p.id);
    }
    this.#by = members[0].id;
  }

  // Whether a line starts with the name of someone.
  starts(line) {
    const name = (afterName(line).match(PREFIX)?.[1] ?? "").split(ARROW)[0].replace(MARKS, "");
    return this.#ids.has(name.toLowerCase()) || THE_PERSON.test(name);
  }

  // Returns { by, to, text }, or null for a line nobody in the group should say. `to` is who the
  // line answers: an id, or "you" for the person. A line without a name belongs to whoever spoke
  // last.
  take(written) {
    const line = afterName(written);
    const match = line.match(PREFIX);
    const [name = "", target = ""] = (match?.[1] ?? "").split(ARROW).map((part) => part.replace(MARKS, ""));
    const id = this.#ids.get(name.toLowerCase());
    let text = line;
    let to;
    if (id || THE_PERSON.test(name)) {
      this.#by = this.#members.has(id) ? id : null;
      to = THE_PERSON.test(target) ? "you" : this.#ids.get(target.toLowerCase());
      if (to === id) to = undefined;
      text = line.slice(match[0].length);
    }
    return this.#by && { by: this.#by, to, text: unquoted(text) };
  }
}
