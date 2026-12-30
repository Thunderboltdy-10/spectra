import { toast, type ToastOptions } from "@/components/ui/toast";

/*
 * The one word about what is coming in, wherever it was asked for. Someone
 * who closes it has seen it: it stays closed, however many files later, until
 * they bring in something else or everything has arrived.
 */

const ID = "spectra-coming-in";
let up = false;
let closed = false;

type Options = Omit<ToastOptions, "id" | "onDismiss">;

function say(title: string, options: Options) {
  up = true;
  toast.loading(title, { ...options, id: ID, onDismiss: () => void (closed ||= up) });
}

/** Someone just asked for this. */
export function sayStarted(title: string, options: Options) {
  closed = false;
  say(title, options);
}

/** How far it is. */
export function sayComing(title: string, options: Options) {
  if (!closed) say(title, options);
}

/** Nothing is coming in any more. */
export function comingOver() {
  if (up) toast.dismiss(ID);
  up = false;
  closed = false;
}
