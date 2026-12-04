"use client";

import { toast } from "@/components/ui/toast";
import { useEffect } from "react";

/*
 * Files dragged in from the computer and let go somewhere that doesn't take
 * them would make the browser open the file and leave Spectra. This catches
 * that drop and says where files do go. Places that take files (the Library's
 * lists, folders and places, the island, the Add sheet) handle the drop first.
 */

const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

export function WindowDropGuard() {
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (!carriesFiles(event) || event.defaultPrevented) return;
      // Not a place that takes files: show that letting go here does nothing.
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      toast.info("Drop files on a Library folder or the island to add them.", { id: "window-drop" });
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);
  return null;
}
