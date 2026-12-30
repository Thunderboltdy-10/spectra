/**
 * A question to the person, asked from deep inside something they pressed and
 * shown by the one place on the page that is mounted for it. One at a time;
 * where nothing can show it, or they leave it, what they pressed doesn't happen.
 */
export function questionHere<Asked extends object>(refused: () => Error) {
  type Shown = Asked & { answer: (yes: boolean) => void };
  let now: Shown | null = null;
  let places = 0;
  let asking: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const set = (next: Shown | null) => {
    now = next;
    for (const listener of listeners) listener();
  };
  return {
    now: () => now,
    listen: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** This part of the page can show it, until it calls what it gets back. */
    canShow: () => {
      places += 1;
      return () => void (places -= 1);
    },
    ask: (asked: Asked): Promise<void> => {
      if (!places) return Promise.reject(refused());
      return (asking ??= new Promise<void>((resolve, reject) => {
        set({
          ...asked,
          answer: (yes) => {
            set(null);
            asking = null;
            if (yes) resolve();
            else reject(refused());
          },
        });
      }));
    },
  };
}
