import { likeness } from "../../spectra/hands";

/* Something leaves one place on the page and goes, whole, to another. */

const at = (box: { left: number; top: number }, stage: DOMRect, scale: number) => `translate3d(${box.left - stage.left}px, ${box.top - stage.top}px, 0) scale(${scale})`;

function lift(from: HTMLElement, layer: HTMLElement) {
  const copy = likeness(from);
  copy.style.width = `${from.offsetWidth}px`;
  copy.style.height = `${from.offsetHeight}px`;
  copy.style.transformOrigin = "0 0";
  copy.dataset.known = "";
  const shelf = document.createElement("div");
  shelf.className = "library-notes ca-carried";
  shelf.append(copy);
  layer.append(shelf);
  return { copy, away: () => shelf.remove() };
}

/** A line in the chat lets go of the card it stands for, which travels to its place on the shelf. */
export async function file(line: HTMLElement, card: HTMLElement, layer: HTMLElement, ms: number) {
  // It leaves once it shows what is in it.
  for (let tries = 0; tries < 24 && card.querySelector("[data-life-ghost]"); tries += 1) await new Promise((done) => setTimeout(done, 50));
  const stage = layer.getBoundingClientRect();
  const from = line.getBoundingClientRect();
  const to = card.getBoundingClientRect();
  const full = to.width / card.offsetWidth;
  const { copy, away } = lift(card, layer);
  const small = full * 0.62;
  const start = { left: from.left + from.width / 2 - (card.offsetWidth * small) / 2, top: from.top + from.height / 2 - (card.offsetHeight * small) / 2 };
  await copy
    .animate(
      [
        { transform: at(start, stage, small), opacity: 0 },
        { transform: at({ ...start, top: start.top - 10 }, stage, small * 1.06), opacity: 1, offset: 0.22, easing: "cubic-bezier(0.5, 0, 0.15, 1)" },
        { transform: at(to, stage, full), opacity: 1 },
      ],
      { duration: ms, easing: "ease-out", fill: "both" },
    )
    .finished.catch(() => undefined);
  card.dataset.known = "";
  await new Promise((done) => setTimeout(done, 420));
  away();
}

/** One of their things goes into the conversation, where the answer made from it takes its place. */
export async function lend(thing: HTMLElement, into: DOMRect, layer: HTMLElement, ms: number) {
  const stage = layer.getBoundingClientRect();
  const from = thing.getBoundingClientRect();
  const full = from.width / thing.offsetWidth;
  const small = Math.min(full * 0.8, into.width / thing.offsetWidth);
  const { copy, away } = lift(thing, layer);
  const end = { left: into.left + Math.min(40, (into.width - thing.offsetWidth * small) / 2), top: into.top };
  await copy
    .animate(
      [
        { transform: at(from, stage, full), opacity: 1 },
        { transform: at({ left: from.left, top: from.top - 14 }, stage, full * 1.03), opacity: 1, offset: 0.2, easing: "cubic-bezier(0.5, 0, 0.15, 1)" },
        { transform: at(end, stage, small), opacity: 1, offset: 0.82, easing: "ease-in" },
        { transform: at({ left: end.left, top: end.top + 6 }, stage, small * 0.96), opacity: 0 },
      ],
      { duration: ms, easing: "ease-out", fill: "both" },
    )
    .finished.catch(() => undefined);
  away();
}

/** A window goes up to where another one stands, and is taken away once that one is there. */
export async function raise(window: HTMLElement, to: { left: number; top: number; width: number }, ms: number) {
  const from = window.getBoundingClientRect();
  // It stays inside the page, so the page's own styles still hold for it.
  const copy = window.cloneNode(true) as HTMLElement;
  const layer = document.createElement("div");
  layer.className = "ca-raised";
  copy.style.width = `${window.offsetWidth}px`;
  copy.style.height = `${window.offsetHeight}px`;
  copy.style.transformOrigin = "0 0";
  layer.append(copy);
  (window.closest(".hw-root") ?? document.body).append(layer);
  const place = (box: { left: number; top: number; width: number }, more = 1) => `translate3d(${box.left}px, ${box.top}px, 0) scale(${(box.width / window.offsetWidth) * more})`;
  await copy
    .animate([{ transform: place(from) }, { transform: place(to) }], { duration: ms, easing: "cubic-bezier(0.6, 0, 0.12, 1)", fill: "both" })
    .finished.catch(() => undefined);
  return () => layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: "both" }).finished.then(() => layer.remove(), () => layer.remove());
}
