import { burstCanvas, BURST_SECONDS } from "./burst";

/*
 * A work being finished: its papers fly to its sleeve and drop in, the flap
 * folds over, the seal is pressed on it and light and paper go out from it.
 * It plays on any sleeve that has a WorkFlap and reads `--tuck`, `--fold` and
 * `--seal`; the page may scroll under it while it does.
 */

export type Flight = {
  /** Laid over the page, as big as what it was copied from. */
  node: HTMLElement;
  left: number;
  top: number;
  width: number;
  height: number;
};

type Pose = { x: number; y: number; s: number; r: number };

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const mix = (from: number, to: number, k: number) => from + (to - from) * k;
const glide = (k: number) => k * k * k * (k * (k * 6 - 15) + 10);
const seg = (t: number, from: number, to: number) => clamp((t - from) / (to - from));

/** The papers off the page: they rise from where they were and wait together, moving a little, to be told where to go. */
export function liftOff(flights: readonly Flight[], into: HTMLElement) {
  const layer = document.createElement("div");
  layer.className = "work-flights";
  layer.setAttribute("aria-hidden", "true");
  for (const { node, left, top, width, height } of flights) {
    node.classList.add("work-flight");
    Object.assign(node.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    layer.append(node);
  }
  into.append(layer);
  const began = performance.now();
  const count = flights.length;
  const waitingAt = (index: number, seconds: number): Pose => {
    const flight = flights[index]!;
    const place = index - (count - 1) / 2;
    const wide = Math.min(210, (window.innerWidth * 0.86) / Math.max(3, count));
    return {
      x: window.innerWidth / 2 + place * wide * 0.72,
      y: window.innerHeight * 0.42 + Math.abs(place) * 12 + Math.sin(seconds * 2.1 + index) * 7,
      s: Math.min(1, wide / flight.width, 250 / flight.height),
      r: place * 4 + Math.sin(seconds * 1.6 + index * 2) * 1.6,
    };
  };
  const at = (index: number, now: number): Pose => {
    const flight = flights[index]!;
    const seconds = (now - began) / 1000;
    const k = glide(clamp((seconds - index * 0.035) / 0.7));
    const to = waitingAt(index, seconds);
    return {
      x: mix(flight.left + flight.width / 2, to.x, k),
      y: mix(flight.top + flight.height / 2, to.y, k) - Math.sin(k * Math.PI) * 40,
      s: mix(1, to.s, k),
      r: to.r * k,
    };
  };
  const place = (index: number, pose: Pose, clip = 0) => {
    const { node, left, top, width, height } = flights[index]!;
    node.style.transform = `translate3d(${(pose.x - left - width / 2).toFixed(1)}px, ${(pose.y - top - height / 2).toFixed(1)}px, 0) rotate(${pose.r.toFixed(2)}deg) scale(${pose.s.toFixed(4)})`;
    // Whatever is below the sleeve's edge is in the sleeve.
    node.style.clipPath = clip > 0 ? `inset(-40px -40px ${(clip / pose.s).toFixed(1)}px)` : "";
    node.style.setProperty("--round", `${(10 / pose.s).toFixed(1)}px`);
  };
  let raf = 0;
  const hover = (now: number) => {
    flights.forEach((_, index) => place(index, at(index, now)));
    raf = requestAnimationFrame(hover);
  };
  hover(began);
  return {
    count,
    at,
    place,
    /** Seconds until all of them are up. */
    rising: () => Math.max(0, 0.72 + count * 0.035 - (performance.now() - began) / 1000),
    hold: () => cancelAnimationFrame(raf),
    size: (index: number) => flights[index]!,
    leave(fade = false) {
      cancelAnimationFrame(raf);
      if (!fade) return layer.remove();
      layer.dataset.leaving = "";
      window.setTimeout(() => layer.remove(), 320);
    },
  };
}
export type Lifted = ReturnType<typeof liftOff>;

type Ceremony = {
  /** What is above the page: the papers and the burst are drawn there. */
  into: HTMLElement;
  /** How far down the sleeve its front begins, in pixels. */
  mouth: number;
  colours: readonly string[];
  papers?: Lifted | null;
  /** How wide the sleeve is thrown about; smaller for a big one. */
  weight?: number;
  onSealed?: () => void;
};

const VARS = ["--tuck", "--fold", "--seal", "--shine"];

/** Plays it on one sleeve. Resolves when it is still again; stopping it leaves the sleeve closed. */
export function finishSleeve(sleeve: HTMLElement, { into, mouth, colours, papers = null, weight = 1, onSealed }: Ceremony) {
  const flap = sleeve.querySelector<HTMLElement>(".work-flap");
  const seal = sleeve.querySelector<HTMLElement>(".work-seal");
  const canvas = burstCanvas(into);
  const set = (name: string, value: number) => sleeve.style.setProperty(name, value.toFixed(4));
  const count = papers?.count ?? 0;
  const lead = papers?.rising() ?? 0;
  const dives = 0.62;
  const apart = Math.min(0.11, 0.5 / Math.max(1, count));
  // Everything after the papers is timed from when the last is in.
  const shut = lead + (count ? dives + apart * (count - 1) - 0.1 : 0.12);
  const pressed = shut + 0.92;
  let raf = 0;
  let began = 0;
  let sealed = false;
  let finish: () => void = () => undefined;
  const done = new Promise<void>((resolve) => (finish = resolve));

  const leave = () => {
    cancelAnimationFrame(raf);
    papers?.leave();
    canvas.leave();
    for (const name of VARS) sleeve.style.removeProperty(name);
    sleeve.style.removeProperty("transform");
    sleeve.style.removeProperty("z-index");
    if (flap) flap.style.removeProperty("z-index");
    delete sleeve.dataset.sealing;
    finish();
  };

  sleeve.dataset.sealing = "";
  sleeve.style.zIndex = "6";
  papers?.hold();

  const step = (now: number) => {
    began ||= now;
    const t = (now - began) / 1000;
    if (!sleeve.isConnected || t > pressed + BURST_SECONDS) return leave();
    const box = sleeve.getBoundingClientRect();

    let gulp = 0;
    for (let index = 0; index < count; index += 1) {
      const from = lead + index * apart;
      const k = seg(t, from, from + dives);
      const wait = papers!.at(index, now);
      if (k <= 0) {
        papers!.place(index, wait);
        continue;
      }
      const { width, height } = papers!.size(index);
      const s = Math.min((box.width * 0.44) / width, 190 / height);
      const over = { x: box.left + box.width * (0.5 + ((index % 3) - 1) * 0.17), y: box.top + mouth - (height * s) / 2 - 34 };
      // Over the sleeve first, then straight down into it.
      const along = glide(clamp(k / 0.68));
      const drop = Math.pow(clamp((k - 0.6) / 0.4), 2);
      const pose = {
        x: mix(wait.x, over.x, along),
        y: mix(wait.y, over.y, along) - Math.sin(along * Math.PI) * 60 + drop * (height * s + 52),
        s: mix(wait.s, s, along),
        r: mix(wait.r, 0, along) + Math.sin(along * Math.PI) * (index % 2 ? 9 : -9),
      };
      const below = pose.y + (height * pose.s) / 2 - (box.top + mouth);
      papers!.place(index, pose, drop > 0 ? clamp(below, 0, height * pose.s + 40) : 0);
      gulp += Math.sin(Math.PI * seg(t, from + dives - 0.05, from + dives + 0.2));
    }

    set("--tuck", glide(seg(t, shut - 0.24, shut + 0.16)));
    const fold = glide(seg(t, shut + 0.08, shut + 0.74));
    set("--fold", fold);
    // Behind the sleeve on its way up, over the front once it comes down.
    if (flap) flap.style.zIndex = fold > 0.62 ? "4" : "0";
    set("--seal", Math.pow(seg(t, pressed - 0.16, pressed), 2));
    set("--shine", seg(t, pressed + 0.22, pressed + 1));

    // It dips as things go in, is held up for the seal, gives under it and rocks until it is still.
    const lift = glide(seg(t, shut, pressed - 0.2)) * (1 - glide(seg(t, pressed + 0.5, pressed + 1.2)));
    const after = t - pressed;
    const hit = after > 0 ? Math.exp(-after * 5.2) : 0;
    const rock = after > 0 ? Math.exp(-after * 2.6) * Math.sin(after * 11) : 0;
    const scale = 1 + (0.045 * lift - 0.075 * hit * Math.cos(after * 16) - 0.014 * Math.min(1.6, gulp)) * weight;
    sleeve.style.transform = `perspective(1100px) translateY(${((-9 * lift + 5 * gulp) * weight).toFixed(2)}px) rotateX(${((7 * lift + rock * 7) * weight).toFixed(2)}deg) rotateY(${(rock * 11 * weight).toFixed(2)}deg) scale(${scale.toFixed(4)})`;

    if (after > 0) {
      if (!sealed) {
        sealed = true;
        onSealed?.();
      }
      const wax = (seal ?? sleeve).getBoundingClientRect();
      canvas.draw({ x: wax.left + wax.width / 2, y: wax.top + wax.height / 2, size: clamp(box.width / 420, 0.75, 1.5), colours }, after);
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return { done, stop: leave };
}

