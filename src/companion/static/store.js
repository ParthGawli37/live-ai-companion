// A place in the browser for things too big for the storage the chats use, such as sound and files.

// Opens the database `name` with these lists. The answer runs one change at a time: act("readwrite",
// "sounds", (list) => list.put(blob, id)) resolves to what `list.put` gave.
export function openStore(name, lists) {
  let opening;
  return (mode, list, act) => {
    opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => lists.forEach((one) => request.result.createObjectStore(one));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return opening.then(
      (db) =>
        new Promise((resolve, reject) => {
          const change = db.transaction(list, mode);
          const request = act(change.objectStore(list));
          change.oncomplete = () => resolve(request?.result);
          change.onerror = change.onabort = () => reject(change.error);
        }),
    );
  };
}
