/** What Spectra does for someone watching is not the person's own input. */
let acting = false;
export const handIsActing = () => acting;
export function act(run: () => void) {
  acting = true;
  try {
    run();
  } finally {
    acting = false;
  }
}
