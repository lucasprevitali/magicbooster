/* MagicBooster — salvataggio locale (IndexedDB). */
(function (root) {
  'use strict';
  const DB = 'magicrandk', VER = 1; // nome storico del database: non cambiarlo, o si perdono collezione e monete salvate
  const STORES = ['pool', 'elo', 'collection', 'meta', 'cache'];
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, VER);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }

  function run(store, mode, fn) {
    return open().then(d => new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const s = t.objectStore(store);
      let out;
      const r = fn(s);
      if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    }));
  }

  const Store = {
    get: (store, key) => run(store, 'readonly', s => s.get(key)),
    put: (store, key, val) => run(store, 'readwrite', s => { s.put(val, key); }),
    del: (store, key) => run(store, 'readwrite', s => { s.delete(key); }),
    clear: (store) => run(store, 'readwrite', s => { s.clear(); }),
    putMany: (store, entries) => run(store, 'readwrite', s => { for (const [k, v] of entries) s.put(v, k); }),
    count: (store) => run(store, 'readonly', s => s.count()),
    async entries(store) {
      const d = await open();
      return new Promise((res, rej) => {
        const t = d.transaction(store, 'readonly');
        const s = t.objectStore(store);
        let keys, vals;
        s.getAllKeys().onsuccess = e => { keys = e.target.result; };
        s.getAll().onsuccess = e => { vals = e.target.result; };
        t.oncomplete = () => res(keys.map((k, i) => [k, vals[i]]));
        t.onerror = () => rej(t.error);
      });
    }
  };
  root.Store = Store;
})(window);
