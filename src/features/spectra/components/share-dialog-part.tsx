"use client";

import type { ComponentProps } from "react";
import { readyPart } from "../shell/ready-part";
import type { ShareDialog as Sharing } from "./share-dialog";

/** Sharing, read when a page that offers it has settled or it is first pressed. */
export const ShareDialog = readyPart<ComponentProps<typeof Sharing>>(() => import("./share-dialog").then((module) => module.ShareDialog), () => null);
