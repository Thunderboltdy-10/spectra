import { IDBKeyRange, indexedDB } from "fake-indexeddb";

/*
 * Must run before anything else in the view. Inside ChatGPT or Claude the
 * page's storage belongs to the host's sandbox: it may be refused, and what
 * was kept there would outlive a sign-out. The view keeps everything in memory;
 * the live room and Spectra's server hold the work.
 */

class MemoryStorage implements Storage {
  private readonly kept = new Map<string, string>();
  get length() {
    return this.kept.size;
  }
  clear() {
    this.kept.clear();
  }
  getItem(key: string) {
    return this.kept.get(String(key)) ?? null;
  }
  key(index: number) {
    return [...this.kept.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.kept.delete(String(key));
  }
  setItem(key: string, value: string) {
    this.kept.set(String(key), String(value));
  }
}

const own = (name: string, value: unknown) => Object.defineProperty(window, name, { configurable: true, value });

own("localStorage", new MemoryStorage());
own("sessionStorage", new MemoryStorage());
own("indexedDB", indexedDB);
own("IDBKeyRange", IDBKeyRange);
