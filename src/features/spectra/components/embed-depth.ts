import { createContext } from "react";

/** How many embeds this one stands in: one that holds another that holds a third stops there. */
export const EmbedDepth = createContext(0);
export const DEEPEST_EMBED = 3;
