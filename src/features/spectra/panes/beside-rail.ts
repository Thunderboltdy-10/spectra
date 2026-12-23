import { createContext, useContext, type ReactNode } from "react";

/*
 * The second row of tabs stands on top of whatever is open beside the page.
 * Its tab names what is open and carries full screen and close, so the panel
 * under it leaves those two out.
 */
export const BesideRail = createContext<{ row: ReactNode } | null>(null);
export const useBesideRail = () => useContext(BesideRail);
