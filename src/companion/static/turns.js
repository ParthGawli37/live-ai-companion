// Works out who is speaking in a reply that one model wrote for a whole group.

const PREFIX = /^[\s*_[]*([^:\n]{1,60}?)[\s*_\]]*:[*_]*(?:\s+|$)/;
const THE_PERSON = /^(?:you|user|them)$/i;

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

  // Returns { by, text }, or null for a line nobody in the group should say. A line without a name
  // belongs to whoever spoke last.
  take(line) {
    const match = line.match(PREFIX);
    const name = match?.[1].trim() ?? "";
    const id = this.#ids.get(name.toLowerCase());
    let text = line;
    if (id || THE_PERSON.test(name)) {
      this.#by = this.#members.has(id) ? id : null;
      text = line.slice(match[0].length);
    }
    return this.#by && { by: this.#by, text };
  }
}
