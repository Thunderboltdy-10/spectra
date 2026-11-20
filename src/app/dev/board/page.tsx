import type { Metadata } from "next";
import { BoardLab } from "@/features/spectra/board-lab/board-lab";

export const metadata: Metadata = { title: "Board lab · Spectra" };

/** A notebook page as Spectra shows it, to draw on without an account. */
export default function BoardLabPage() {
  return <BoardLab />;
}
