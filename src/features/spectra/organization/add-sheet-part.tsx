"use client";

import type { ComponentProps } from "react";
import { readyPart, usePartHere } from "../shell/ready-part";
import type { AddSheet as Sheet } from "./add-sheet";

const Body = readyPart<ComponentProps<typeof Sheet>>(() => import("./add-sheet").then((module) => module.AddSheet), () => null);

/** The Add sheet for a page that offers it: read once the page has settled, or when Add is pressed. */
export function AddSheet(props: ComponentProps<typeof Sheet>) {
  return usePartHere(Body, props.request !== null) ? <Body {...props} /> : null;
}
