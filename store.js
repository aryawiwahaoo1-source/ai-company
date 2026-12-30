/* Penyimpanan permanen: IndexedDB (ada di WebView Android). Antarmuka sama dengan MemoryStorage mesin. */
(function (root) {
  function open(name) {
    return new Promise((res, rej) => {
      const r = indexedDB.open(name || 'ace', 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv');
        if (!r.result.objectStoreNames.contains('keys')) r.result.createObjectStore('keys');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }

  const tx = (db, st, mode, fn) => new Promise((res, rej) => {
    const t = db.transaction(st, mode);
    const s = t.objectStore(st);
    const rq = fn(s);
    t.oncomplete = () => res(rq && rq.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });

  class IdbStore {
    constructor(name, storeName) { this.name = name; this.st = storeName || 'kv'; this.dbp = null; }
    db() { return this.dbp || (this.dbp = open(this.name)); }
    async get(k) {
      const v = await tx(await this.db(), this.st, 'readonly', s => s.get(k));
      return v === undefined ? null : v;
    }
    async set(k, v) {
      const safe = v === undefined ? null : JSON.parse(JSON.stringify(v));
      await tx(await this.db(), this.st, 'readwrite', s => s.put(safe, k));
    }
    async del(k) { await tx(await this.db(), this.st, 'readwrite', s => s.delete(k)); }
    async keys(pre) {
      const ks = await tx(await this.db(), this.st, 'readonly', s => s.getAllKeys());
      return ks.filter(k => String(k).startsWith(pre || ''));
    }
    async getAll(pre) {
      const db = await this.db();
      const ks = (await tx(db, this.st, 'readonly', s => s.getAllKeys())).filter(k => String(k).startsWith(pre || ''));
      const out = {};
      for (const k of ks) out[k] = await this.get(k);
      return out;
    }
    async clearPrefix(pre) {
      const ks = await this.keys(pre);
      for (const k of ks) await this.del(k);
      return ks.length;
    }
    async exportAll() {
      const out = {};
      for (const k of await this.keys('')) if (!String(k).startsWith('vault')) out[k] = await this.get(k);
      return out;
    }
    async importAll(o) {
      for (const k of Object.keys(o || {})) if (!String(k).startsWith('vault')) await this.set(k, o[k]);
    }
  }

  // penyimpanan CryptoKey (tidak di-JSON-kan)
  class RawKeyStore extends IdbStore {
    constructor(name) { super(name, 'keys'); }
    async set(k, v) { await tx(await this.db(), 'keys', 'readwrite', s => s.put(v, k)); }
  }

  const API = { IdbStore, RawKeyStore };
  if (typeof module !== 'undefined') module.exports = API; else root.AceStore = API;
})(typeof window !== 'undefined' ? window : globalThis);
