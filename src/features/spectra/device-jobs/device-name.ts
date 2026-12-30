import { spectraDesktop } from "../desktop/desktop";

type Nav = { userAgent: string; platform?: string; maxTouchPoints?: number };

const SYSTEMS: Array<[RegExp, string]> = [[/iphone/i, "iPhone"], [/ipad/i, "iPad"], [/android/i, "Android"], [/cros/i, "a Chromebook"], [/win/i, "Windows"], [/mac/i, "a Mac"], [/linux/i, "Linux"]];
const BROWSERS: Array<[RegExp, string]> = [[/edg/i, "Edge"], [/opr\//i, "Opera"], [/firefox|fxios/i, "Firefox"], [/chrome|crios/i, "Chrome"], [/safari/i, "Safari"]];

/** Where a job was done, as the person knows it: "Chrome on Windows". */
export function deviceName(nav: Nav, desktop: boolean) {
  const found = (list: Array<[RegExp, string]>) => list.find(([sign]) => sign.test(nav.userAgent))?.[1];
  // An iPad says it is a Mac.
  const system = nav.maxTouchPoints && nav.maxTouchPoints > 1 && /mac/i.test(nav.platform ?? "") ? "iPad" : found(SYSTEMS);
  const app = desktop ? "Spectra for desktop" : (found(BROWSERS) ?? "A browser");
  return system ? `${app} on ${system}` : app;
}

export const thisDeviceName = () => deviceName(navigator, Boolean(spectraDesktop()));
