// The keys of the services that write replies, in Settings under Replies: checks them and takes new ones.
import { el } from "./format.js";

const $ = (id) => document.getElementById(id);
let keys = [];
const told = {}; // id → { text, result: "good" or "bad" } from the last check
let editing = ""; // whose new key is being typed

async function ask(method, path = "", body = method === "GET" ? undefined : {}) {
  const response = await fetch(`/api/route-keys${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  }).catch(() => {
    throw new Error("There was no connection.");
  });
  const answer = await response.json().catch(() => ({}));
  if (response.ok) return answer;
  throw new Error(typeof answer.detail === "string" ? answer.detail : "That did not work. Try again.");
}

const works = (problem) => (problem ? { text: `Not working: ${problem}`, result: "bad" } : { text: "Works", result: "good" });

async function check(one) {
  told[one.id] = { text: "Checking…" };
  draw();
  try {
    told[one.id] = works((await ask("POST", `/${one.id}/check`)).problem);
  } catch (error) {
    told[one.id] = { text: error.message, result: "bad" };
  }
  draw();
}

function form(one) {
  const node = el("form", "fields");
  const field = Object.assign(el("input"), { type: "password", maxLength: 500, autocomplete: "off", required: true });
  const label = el("label", "", `New ${one.label} key`);
  label.append(field);
  const save = Object.assign(el("button", "main", "Save"), { type: "submit" });
  const cancel = Object.assign(el("button", "plain", "Cancel"), { type: "button" });
  cancel.addEventListener("click", () => {
    editing = "";
    draw();
  });
  const buttons = el("div", "buttons");
  buttons.append(save, cancel);
  const where = el("p", "", "Get one on ");
  where.append(Object.assign(el("a", "", `${one.label}'s keys page`), { href: one.page, target: "_blank", rel: "noopener" }), ".");
  const hint = el("p", "hint");
  hint.setAttribute("role", "status");
  node.append(label, ...(one.page ? [where] : []), buttons, hint);
  node.addEventListener("submit", async (event) => {
    event.preventDefault();
    save.disabled = true;
    delete hint.dataset.result;
    hint.textContent = "Checking the key…";
    try {
      const answer = await ask("PUT", `/${one.id}`, { key: field.value });
      keys = keys.map((other) => (other.id === one.id ? answer : other));
      told[one.id] = works(answer.problem);
      const choice = document.querySelector(`#routes input[value="${one.id}"]`);
      if (choice) choice.disabled = false;
      editing = "";
      draw();
    } catch (error) {
      hint.textContent = `Key not saved. ${error.message}`;
      hint.dataset.result = "bad";
      save.disabled = false;
    }
  });
  return node;
}

function draw() {
  $("route-keys").replaceChildren(
    ...keys.map((one) => {
      const row = el("li");
      const words = el("span");
      const state = one.fixed ? "In the .env file, change it there" : one.saved ? (one.ends ? `Key ends in ${one.ends}` : "Key saved") : "No key yet";
      words.append(el("strong", "", one.label), el("small", "", state));
      if (told[one.id]) {
        const result = el("small", "hint", told[one.id].text);
        if (told[one.id].result) result.dataset.result = told[one.id].result;
        words.append(result);
      }
      row.append(words);
      if (editing === one.id) row.append(form(one));
      else if (!one.fixed) {
        const change = Object.assign(el("button", "plain", one.saved ? "Replace" : "Add key"), { type: "button" });
        change.ariaLabel = `${change.textContent}: ${one.label}`;
        change.addEventListener("click", () => {
          editing = one.id;
          draw();
          $("route-keys").querySelector("input")?.focus();
        });
        row.append(change);
      }
      return row;
    }),
  );
}

$("replies")?.addEventListener("shown", async () => {
  editing = "";
  try {
    keys = await ask("GET");
    draw();
  } catch (error) {
    $("route-keys").replaceChildren(el("li", "", error.message));
  }
});

$("route-keys-check")?.addEventListener("click", async () => {
  $("route-keys-check").disabled = true;
  await Promise.all(keys.filter((one) => one.saved).map(check));
  $("route-keys-check").disabled = false;
});
