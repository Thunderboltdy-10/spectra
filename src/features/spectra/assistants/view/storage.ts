import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { history, location } from "./address";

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

// What the build puts in place of the page's own address and settings (build-assistant-view.mjs).
own("__spectraLocation", location);
own("__spectraHistory", history);
const { live = "", origin = "" } = document.getElementById("root")?.dataset ?? {};
own("__spectraEnv", { convexUrl: live, appUrl: location.origin, assets: `${origin}/view/assets/` });

/** The host already asked what it needed to; nothing here is kept, so there is nothing to consent to. */
window.localStorage.setItem("ai-school-cookie-consent-v1", JSON.stringify({ preferences: true }));
