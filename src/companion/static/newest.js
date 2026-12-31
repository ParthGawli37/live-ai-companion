// Moves an open page to the newest version. A page can stay open for days, and with a weak signal the
// phone opens the copy it kept, so an update would not reach you until much later.
import { idle, keepOpen } from "./app.js";

const mine = document.querySelector('meta[name="version"]')?.content;

async function look() {
  if (!mine || !navigator.onLine || !idle()) return;
  const response = await fetch("/api/version", { cache: "no-store" });
  const { version } = response.ok ? await response.json() : {};
  // Once for each version, so a copy that stays old can't make the page open again and again.
  if (!version || version === mine || sessionStorage.getItem("moved-to") === version || !idle()) return;
  sessionStorage.setItem("moved-to", version);
  keepOpen();
  await globalThis.repair?.refresh();
}

// Only as the app opens or while you are somewhere else: a page that reloads in front of you is a nuisance.
look().catch(() => {});
document.addEventListener("visibilitychange", () => document.hidden && look().catch(() => {}));
setInterval(() => document.hidden && look().catch(() => {}), 10 * 60_000);
