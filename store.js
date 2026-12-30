// Где лежит история: база внутри браузера на этом телефоне. Никуда не отправляется.
const DB = "humsienk";
const KEEP = 400 * 24 * 3600e3;

const wait = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export async function openStore() {
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => request.result.createObjectStore("log", { keyPath: "t" });
  const db = await wait(request);
  const log = (mode) => db.transaction("log", mode).objectStore("log");
  return {
    since: (t) => wait(log("readonly").getAll(IDBKeyRange.lowerBound(t))),
    async add(records) {
      if (!records.length) return;
      const tx = db.transaction("log", "readwrite");
      const done = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
      for (const r of records) tx.objectStore("log").put(r);
      await done;
    },
    prune: () => wait(log("readwrite").delete(IDBKeyRange.upperBound(Date.now() - KEEP))),
  };
}

/** Для показа без батареи: всё живёт, пока открыта страница, и с настоящей историей не смешивается. */
export function memoryStore(records = []) {
  const log = [...records];
  return {
    since: async (t) => log.filter((r) => r.t >= t),
    add: async (more) => void log.push(...more),
    prune: async () => {},
  };
}

/** Настройки и последнее, что сказала батарея. */
export const settings = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(`humsienk.${key}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`humsienk.${key}`, JSON.stringify(value));
    } catch {
      /* память браузера закрыта или полна: сайт работает и без настроек */
    }
  },
};
