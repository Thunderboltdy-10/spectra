import type { FromWorker, ToWorker } from "./worker-source";

/*
 * Where Python runs: a worker in a hidden frame that belongs to no site. The
 * frame's policy, which its worker takes over, allows no address at all, so
 * nothing in Python, or in the JavaScript Python can reach, gets to the
 * network, to Spectra's data, its storage or the page. Taking the frame away
 * ends whatever runs in it, a loop without end included.
 *
 * The worker is a plain script: a browser refuses a module worker to a frame of
 * no site. Pyodide takes it, because the policy allows it no data: scripts.
 */

const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
  "worker-src blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

const FRAME = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>
addEventListener("message", function (event) {
  if (event.source !== parent || !event.ports[0]) return;
  var broke = function (error) { parent.postMessage({ python: String(error && error.message || "It couldn't start.") }, "*"); };
  try {
    var worker = new Worker(URL.createObjectURL(new Blob([event.data], { type: "text/javascript" })));
    worker.onerror = broke;
    worker.postMessage(event.ports[0], [event.ports[0]]);
  } catch (error) { broke(error); }
}, { once: true });
</script>`;

export type SealedPlace = {
  send: (message: ToWorker, bytes?: Transferable[]) => void;
  /** The next thing it says. Fails when the place is taken away. */
  next: () => Promise<FromWorker>;
  close: (why?: string) => void;
};

export async function sealedPlace(source: string): Promise<SealedPlace> {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  frame.srcdoc = FRAME;
  const { port1: port, port2 } = new MessageChannel();
  const heard: FromWorker[] = [];
  let waiting: { resolve: (message: FromWorker) => void; reject: (error: Error) => void } | null = null;
  /** Why it is closed; empty while it is open. */
  let ended = "";
  port.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if (!data || typeof data !== "object") return;
    if (waiting) {
      waiting.resolve(data);
      waiting = null;
    } else heard.push(data);
  };
  const close = (why = "Python was stopped.") => {
    if (ended) return;
    ended = why;
    window.removeEventListener("message", broke);
    port.close();
    frame.remove();
    waiting?.reject(new Error(why));
  };
  const broke = ({ source, data }: MessageEvent<{ python?: string } | null>) => {
    if (source === frame.contentWindow && typeof data?.python === "string") close(`Python couldn't run on this device: ${data.python.slice(0, 300)}`);
  };
  window.addEventListener("message", broke);
  await new Promise<void>((resolve) => {
    frame.addEventListener("load", () => resolve(), { once: true });
    document.body.append(frame);
  });
  frame.contentWindow!.postMessage(source, "*", [port2]);
  return {
    send: (message, bytes = []) => port.postMessage(message, bytes),
    next: () =>
      new Promise((resolve, reject) => {
        const first = heard.shift();
        if (first) resolve(first);
        else if (ended) reject(new Error(ended));
        else waiting = { resolve, reject };
      }),
    close,
  };
}
