// Opens the app. The first time on a device, your chats and settings from the online TalkVerse are
// fetched before it.
import { keepInSync, openSync } from "./sync.js";

const online = await openSync();
if (online) {
  document.documentElement.dataset.online = "yes";
  // Some texts are only true for one of the two.
  for (const node of document.querySelectorAll("[data-online-text]")) node.textContent = node.dataset.onlineText;
  navigator.serviceWorker?.register("/sw.js").catch(() => {});
}
const alone = Boolean(globalThis.TalkVerseApp?.alone?.()); // the app that runs all of it on the phone
if (alone) {
  document.documentElement.dataset.phone = "yes";
  for (const node of document.querySelectorAll("[data-phone-text]")) node.textContent = node.dataset.phoneText;
}
await import("./in-app.js"); // before the others look for a voice
await import("./app.js");
await import("./call.js");
await import("./phone.js");
await import("./move.js");
await import("./backup.js");
if (!online) await import("./wifi.js");
await import("./github.js");
await import("./newest.js");
if (online) keepInSync();
