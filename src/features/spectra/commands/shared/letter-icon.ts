import { createLucideIcon } from "lucide-react";

/** A plain letter: the colour it is written in is drawn under it by its button. */
export const Letter = createLucideIcon("Letter", [
  ["path", { d: "M5.5 19 12 4l6.5 15", key: "sides" }],
  ["path", { d: "M8 14h8", key: "bar" }],
]);
