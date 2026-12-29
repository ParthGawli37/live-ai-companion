// Opens the app. On the online TalkVerse your saved chats and settings are fetched first, because
// the app reads them once, as it starts.
import { openSync } from "./sync.js";

if (await openSync()) {
  document.documentElement.dataset.online = "yes";
  // Some texts are only true for one of the two.
  for (const node of document.querySelectorAll("[data-online-text]")) node.textContent = node.dataset.onlineText;
  navigator.serviceWorker?.register("/sw.js").catch(() => {});
}
await import("./in-app.js"); // before the others look for a voice
await import("./app.js");
await import("./call.js");
await import("./phone.js");
await import("./move.js");
