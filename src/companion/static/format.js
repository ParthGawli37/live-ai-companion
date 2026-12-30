// Turns message text into page elements. Text only ever becomes text nodes, never HTML.

// What the person holds, in the words of the app.
export const DEVICE = globalThis.TalkVerseApp ? "phone" : "computer";

export function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// One of the drawings at the top of index.html.
export function icon(name, className = "") {
  const SVG = "http://www.w3.org/2000/svg";
  const node = document.createElementNS(SVG, "svg");
  if (className) node.setAttribute("class", className);
  node.setAttribute("aria-hidden", "true");
  node.append(document.createElementNS(SVG, "use"));
  node.firstChild.setAttribute("href", `#i-${name}`);
  return node;
}

// *bold*, _italic_, ~struck~ and `code`, as messengers do. The marks must hug the words, so
// "2 * 3 * 4" and snake_case_names are left alone.
const MARKS = /(?<![\w*_~`])(\*\*|[*_~`])(?=\S)(.+?)(?<=\S)\1(?![\w*_~`])/su;
const TAGS = { "**": "strong", "*": "strong", _: "em", "~": "s", "`": "code" };

export function format(text, into) {
  const fence = text.match(/^```[^\n]*\n([\s\S]*?)\n?```$/);
  if (fence) {
    const pre = el("pre");
    pre.append(el("code", "", fence[1]));
    into.append(pre);
    return;
  }
  let rest = text;
  for (let match; (match = rest.match(MARKS)); ) {
    into.append(rest.slice(0, match.index));
    const node = el(TAGS[match[1]]);
    if (match[1] === "`") node.textContent = match[2];
    else format(match[2], node);
    into.append(node);
    rest = rest.slice(match.index + match[0].length);
  }
  into.append(rest);
}

export const plain = (text) => text.replace(/```\w*\n?/g, "").replace(/[*_~`]{1,2}(?=\S)|(?<=\S)[*~`]{1,2}/g, "");

export const onlyEmoji = (text) =>
  /^(?:\p{RGI_Emoji}\s*){1,3}$/v.test(text.trim());

// Collects streamed text and hands back each finished line. A code block counts as one line.
export class Lines {
  #buffer = "";

  push(text) {
    this.#buffer += text;
    const done = [];
    for (;;) {
      const start = this.#buffer.match(/^\s*/)[0].length;
      let end = this.#buffer.indexOf("\n", start);
      if (this.#buffer.startsWith("```", start)) {
        const close = this.#buffer.indexOf("\n```", start + 3);
        end = close < 0 ? -1 : this.#buffer.indexOf("\n", close + 4);
      }
      if (end < 0) return done;
      done.push(this.#buffer.slice(start, end).trimEnd());
      this.#buffer = this.#buffer.slice(end + 1);
    }
  }

  rest() {
    const left = this.#buffer.trim();
    this.#buffer = "";
    return left ? [left] : [];
  }
}
