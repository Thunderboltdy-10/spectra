import "server-only";

import { NextResponse } from "next/server";
import { ConfirmFirst } from "./github-server";

/** A route's answer, or which computer the person has to say yes to first: the page asks them (projects/github/confirm-computer.tsx). */
export async function orConfirm(answer: Promise<object>) {
  try {
    return NextResponse.json(await answer);
  } catch (error) {
    if (error instanceof ConfirmFirst) return NextResponse.json({ confirm: error.computer }, { status: 409 });
    throw error;
  }
}
