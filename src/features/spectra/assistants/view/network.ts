import { pythonFiles } from "../../code/python-files";
import { go, setOutside, SPECTRA_ADDRESS, destination } from "./address";
import { app, PUBLIC_ORIGIN } from "./host";
import { askSpectra, networkFetch, refusal, roomFor } from "./session";

/*
 * Spectra's pages ask for "/api/spectra/..." and show files from their own
 * address. Neither exists inside an assistant, so each request, picture and
 * link is taken to where it does. The pages themselves know nothing of it.
 */

/** The database's own address on a computer in development, which only the gateway reaches. */
const LOCAL_FILES = /^https?:\/\/(?:127\.0\.0\.1|localhost):\d+(?=\/api\/storage\/)/;
/** Files the app serves from its public folder; the build puts them beside the view's own. */
const PUBLIC_FILE = /^\/(?:vendor\/)?([\w-]+(?:\.[\w-]+)*\.(?:png|svg|wasm|mjs))$/;

/** Where a file really is, when that is an address the page may show as it stands. */
function reachable(address: string) {
  if (LOCAL_FILES.test(address)) return address.replace(LOCAL_FILES, `${PUBLIC_ORIGIN}/_spectra/convex`);
  const file = PUBLIC_FILE.exec(address.startsWith(SPECTRA_ADDRESS) ? address.slice(SPECTRA_ADDRESS.length) : address);
  return file ? `${PUBLIC_ORIGIN}/view/assets/${file[1]}` : address;
}

const ownPath = (address: string) => {
  const path = address.startsWith(`${SPECTRA_ADDRESS}/`) ? address.slice(SPECTRA_ADDRESS.length) : address;
  return /^\/(?!\/)/.test(path) ? path : null;
};
const API = /^\/api\/spectra(?=[/?#]|$)/;

window.fetch = async (input, init) => {
  const address = reachable(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = ownPath(address);
  if (path === null) return input instanceof Request ? networkFetch(new Request(address, input), init) : networkFetch(address, init);
  if (path === "/api/spectra/collaboration/token" && typeof init?.body === "string") return roomFor(init.body);
  if (!API.test(path)) return refusal("NOT_IN_THIS_VIEW", "Open this in Spectra to do that.");
  const request = new Request(`${PUBLIC_ORIGIN}${path}`, input instanceof Request ? new Request(input, init) : init);
  return askSpectra(path.replace(API, ""), request);
};

// Python's worker asks for its own files, where nothing here can redirect it.
pythonFiles.address = `${PUBLIC_ORIGIN}/view/assets/`;

/* A worker's file must come from the page's own address, which here is the
   host's. A few lines of our own that bring the real file in do. They ask for
   it while running, since ChatGPT refuses a worker's opening imports, and keep
   what the page says to the worker until it is there to hear it. */
const bringIn = (file: string) => `
const kept = [], keep = (event) => kept.push(event);
addEventListener("message", keep);
import(${JSON.stringify(file)}).then(() => {
  removeEventListener("message", keep);
  for (const { data, ports } of kept) dispatchEvent(new MessageEvent("message", { data, ports: [...ports] }));
}, (error) => setTimeout(() => { throw error; }));`;
const OwnWorker = window.Worker;
window.Worker = class extends OwnWorker {
  constructor(address: string | URL, options?: WorkerOptions) {
    const file = reachable(String(address));
    const away = /^https?:/.test(file) && new URL(file).origin !== window.origin;
    const line = options?.type === "module" ? bringIn(file) : `importScripts(${JSON.stringify(file)});`;
    super(away ? URL.createObjectURL(new Blob([line], { type: "text/javascript" })) : file, options);
  }
};

/* Pictures, sound and video name their address in the page, where no sign-in
   can go along: they are fetched first and shown from memory. */
const shown = new Map<string, Promise<string>>();
const SHOWN_KEPT = 60;

function asData(path: string) {
  const known = shown.get(path);
  if (known) return known;
  const loading = window
    .fetch(path)
    .then(async (response) => {
      if (!response.ok) throw new Error("That file couldn't be shown.");
      const file = await response.blob();
      return new Promise<string>((done, failed) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result));
        reader.onerror = () => failed(reader.error ?? new Error("That file couldn't be read."));
        reader.readAsDataURL(file);
      });
    })
    .catch((error: unknown) => {
      shown.delete(path);
      throw error;
    });
  shown.set(path, loading);
  if (shown.size > SHOWN_KEPT) shown.delete(shown.keys().next().value!);
  return loading;
}

const setAttribute = Element.prototype.setAttribute;
const removeAttribute = Element.prototype.removeAttribute;
const asked = new WeakMap<Element, string>();

function show(element: Element, value: string) {
  const address = reachable(value);
  const path = ownPath(address);
  asked.set(element, value);
  if (path === null || !API.test(path)) return setAttribute.call(element, "src", address);
  asData(path).then(
    (data) => {
      if (asked.get(element) === value) setAttribute.call(element, "src", data);
    },
    () => {
      if (asked.get(element) === value) element.dispatchEvent(new Event("error"));
    },
  );
}

Element.prototype.setAttribute = function (name, value) {
  if (name === "src" && (this instanceof HTMLImageElement || this instanceof HTMLMediaElement || this instanceof HTMLSourceElement)) return show(this, String(value));
  return setAttribute.call(this, name, value);
};
Element.prototype.removeAttribute = function (name) {
  if (name === "src") asked.delete(this);
  return removeAttribute.call(this, name);
};
for (const kind of [HTMLImageElement, HTMLMediaElement, HTMLSourceElement]) {
  const own = Object.getOwnPropertyDescriptor(kind.prototype, "src")!;
  Object.defineProperty(kind.prototype, "src", {
    ...own,
    set(this: Element, value: string) {
      show(this, String(value));
    },
  });
}

/* Links and windows. A page held here opens here; everything else opens in
   the person's browser, which only the host can do. */
const openOutside = (address: string) => {
  if (/^(?:https?|mailto):/.test(address)) void app.openLink({ url: address }).catch(() => undefined);
};
setOutside(openOutside);

window.open = (address) => {
  // Sign-in windows are opened empty and sent somewhere a moment later.
  const later = { set href(next: string) { openOutside(new URL(next, SPECTRA_ADDRESS).href); }, assign(next: string) { openOutside(new URL(next, SPECTRA_ADDRESS).href); }, replace(next: string) { openOutside(new URL(next, SPECTRA_ADDRESS).href); } };
  if (address && String(address) !== "about:blank") openOutside(new URL(address, SPECTRA_ADDRESS).href);
  const page = { closed: false, opener: null, focus: () => undefined, close: () => undefined, postMessage: () => undefined };
  Object.defineProperty(page, "location", { get: () => later, set: (next: string) => later.assign(next) });
  return page as unknown as Window;
};

/** True when the link was taken care of here. */
function follow(link: HTMLAnchorElement) {
  const address = link.getAttribute("href");
  if (!address || address.startsWith("#")) return false;
  if (link.hasAttribute("download") || address.startsWith("blob:")) return save(link, address);
  const { url, held } = destination(address);
  if (held && link.target !== "_blank") go(url);
  else openOutside(url.href);
  return true;
}

/** A download goes through the host when it can, because its page may not save files itself. */
function save(link: HTMLAnchorElement, address: string) {
  const canSave = Boolean((app.getHostCapabilities() as Record<string, unknown> | undefined)?.downloadFile);
  const path = ownPath(address);
  if (!canSave && !(path && API.test(path))) return false;
  const name = link.download || "Spectra file";
  void (async () => {
    const file = await (await window.fetch(address)).blob();
    if (!canSave) {
      const copy = document.createElement("a");
      copy.href = URL.createObjectURL(file);
      copy.download = name;
      click.call(copy);
      return setTimeout(() => URL.revokeObjectURL(copy.href), 60_000);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    await app.downloadFile({ contents: [{ type: "resource", resource: { uri: `file:///${encodeURIComponent(name)}`, mimeType: file.type || "application/octet-stream", blob: btoa(binary) } }] });
  })().catch(() => undefined);
  return true;
}

const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  // A link made only to be pressed never reaches the page's own listener.
  if (this.isConnected || !follow(this)) click.call(this);
};
window.addEventListener("click", (event) => {
  if (event.defaultPrevented || !(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>("a[href]");
  if (link && follow(link)) event.preventDefault();
});
