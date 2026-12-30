import { deviceFileName } from "../../../../../shared/device-jobs";
import { PYTHON_CODE_CHARS, PYTHON_RUN_MS, type PythonAnswer, type PythonInput } from "../../../../../shared/python";
import { NotOnThisDevice, type DeviceJobHandler, type DeviceJobResult } from "../../device-jobs/kinds";
import { bringPackages, packageList, packagesFor, pythonBase } from "./packages";
import { sealedPlace, type SealedPlace } from "./sealed";
import { PYTHON_WORKER, type FromWorker } from "./worker-source";

/*
 * A run's Python, on this device. Python and its packages are loaded when the
 * first program comes, and stay ready for the next one of the same reply. A
 * minute later, or for another reply, the place is taken away with all it held.
 */

const KEPT_MS = 60_000;

type Warm = { run: string; place: SealedPlace; has: Set<string>; busy: boolean; ends?: ReturnType<typeof setTimeout> };
let warm: Warm | null = null;

function end(one: Warm) {
  clearTimeout(one.ends);
  one.place.close();
  if (warm === one) warm = null;
}

const MEDIA: Record<string, string> = {
  png: "image/png", svg: "image/svg+xml", jpg: "image/jpeg", jpeg: "image/jpeg", csv: "text/csv", tsv: "text/tab-separated-values",
  txt: "text/plain", md: "text/markdown", json: "application/json", pdf: "application/pdf", html: "text/html",
};
const mediaOf = (name: string) => MEDIA[name.split(".").at(-1)!.toLowerCase()] ?? "application/octet-stream";

async function heard<Key extends string>(place: SealedPlace, key: Key): Promise<Extract<FromWorker, Record<Key, unknown>>> {
  for (;;) {
    const message = await place.next();
    if ("failed" in message) throw new Error(message.failed);
    if (key in message) return message as Extract<FromWorker, Record<Key, unknown>>;
  }
}

async function placeFor(run: string, signal: AbortSignal, onPlace: (place: SealedPlace) => void): Promise<Warm> {
  if (warm && !warm.busy && warm.run === run) {
    clearTimeout(warm.ends);
    warm.busy = true;
    onPlace(warm.place);
    return warm;
  }
  if (warm && !warm.busy) end(warm);
  const [base, place] = await Promise.all([pythonBase(signal), sealedPlace(PYTHON_WORKER)]);
  onPlace(place);
  signal.throwIfAborted();
  place.send({ base }, [base.loader, base.module, base.wasm, base.library, ...base.fonts]);
  await heard(place, "ready");
  const one: Warm = { run, place, has: new Set(), busy: true };
  warm ??= one;
  return one;
}

const tooLong = (): DeviceJobResult => ({
  answer: { stdout: "", stderr: "", error: `Stopped: it ran longer than ${PYTHON_RUN_MS / 1000} seconds. Do less at once, or in larger steps.`, tookTooLong: true, figures: 0 } satisfies PythonAnswer,
});

export const runPythonJob: DeviceJobHandler = async ({ input, files, read, signal }) => {
  const { code, run } = (input ?? {}) as Partial<PythonInput>;
  if (typeof code !== "string" || !code.trim() || code.length > PYTHON_CODE_CHARS) throw new Error("There was no program to run.");
  if (typeof WebAssembly === "undefined" || typeof Worker === "undefined") throw new NotOnThisDevice("This browser can't run Python.");
  let place: SealedPlace | undefined;
  let one: Warm | undefined;
  let stopped = false;
  const stop = () => {
    stopped = true;
    place?.close();
  };
  signal.addEventListener("abort", stop, { once: true });
  let clock: ReturnType<typeof setTimeout> | undefined;
  let late = false;
  try {
    const [ready, given] = await Promise.all([
      placeFor(typeof run === "string" ? run : "", signal, (made) => {
        place = made;
        if (stopped) made.close();
      }),
      Promise.all(files.map(async (file) => ({ name: deviceFileName(file.name), bytes: (await read(file)).slice().buffer }))),
    ]);
    one = ready;
    ready.place.send({ ask: { code, files: given } }, given.map(({ bytes }) => bytes));
    const { imports } = await heard(ready.place, "imports");
    const { packages } = await packageList(signal);
    const wanted = packagesFor(imports, code, given.map(({ name }) => name), packages).filter((name) => !ready.has.has(name));
    const brought = await bringPackages(wanted, signal);
    ready.place.send({ packages: brought }, brought.map(({ bytes }) => bytes));
    await heard(ready.place, "running");
    clock = setTimeout(() => {
      late = true;
      ready.place.close();
    }, PYTHON_RUN_MS);
    const { done } = await heard(ready.place, "done");
    for (const name of wanted) ready.has.add(name);
    const answer: PythonAnswer = {
      stdout: done.stdout,
      stderr: done.stderr,
      ...(done.value ? { value: done.value } : {}),
      ...(done.error ? { error: done.error } : {}),
      figures: done.figures,
      ...(done.moreFigures || done.left.length ? { leftOut: [...(done.moreFigures ? [`${done.moreFigures} more figures`] : []), ...done.left] } : {}),
    };
    return { answer, files: [...done.drawn, ...done.files].map(({ name, bytes }) => ({ name, mediaType: mediaOf(name), bytes: new Uint8Array(bytes) })) };
  } catch (error) {
    signal.throwIfAborted();
    if (late) return tooLong();
    throw error;
  } finally {
    clearTimeout(clock);
    signal.removeEventListener("abort", stop);
    if (one && warm === one && !late && !stopped) {
      one.busy = false;
      const kept = one;
      one.ends = setTimeout(() => end(kept), KEPT_MS);
    } else if (one) end(one);
    else place?.close();
  }
};
