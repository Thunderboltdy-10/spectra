type SafariGesture = UIEvent & { scale: number; clientX: number; clientY: number };

/**
 * A trackpad pinch reaches most browsers' pages as a wheel turned with Ctrl.
 * Safari and the Mac app's view send gesture events instead; this turns those
 * into the same wheel, so one listener does for both. Returns its own undo.
 */
export function pinchAsWheel(element: HTMLElement) {
  // On a touch screen the same gesture arrives as pointers too.
  if (!("GestureEvent" in window) || navigator.maxTouchPoints > 0) return () => undefined;
  let scale = 1;
  const begin = (event: Event) => {
    event.preventDefault();
    scale = (event as SafariGesture).scale || 1;
  };
  const change = (event: Event) => {
    event.preventDefault();
    const gesture = event as SafariGesture;
    if (!(gesture.scale > 0)) return;
    const deltaY = -Math.log(gesture.scale / scale) * 100;
    scale = gesture.scale;
    (event.target ?? element).dispatchEvent(new WheelEvent("wheel", {
      bubbles: true, cancelable: true, ctrlKey: true, deltaY, clientX: gesture.clientX, clientY: gesture.clientY,
    }));
  };
  const end = (event: Event) => event.preventDefault();
  element.addEventListener("gesturestart", begin);
  element.addEventListener("gesturechange", change);
  element.addEventListener("gestureend", end);
  return () => {
    element.removeEventListener("gesturestart", begin);
    element.removeEventListener("gesturechange", change);
    element.removeEventListener("gestureend", end);
  };
}
