"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import { fileStemOf } from "../../../../shared/native-filename";
import { humanizePublicFailure } from "../bridge/humanize";
import type { SpectraArtifact } from "../data/api";

/** Long enough for the new name to come back; after it the header shows what the Library says. */
const NAME_ARRIVES_WITHIN_MS = 6_000;

/**
 * The title in the header is the name of a file-backed work: a change made
 * there renames its file and its Library entry once the person leaves the
 * field. While they write, and until the new name is back, what they wrote stays.
 */
export function useFileTitle(artifact: SpectraArtifact) {
  const rename = useMutation(api.orgTree.renameWork);
  const [writing, setWriting] = useState(false);
  const settling = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(settling.current), []);
  // The Library has the new name.
  const [listed, setListed] = useState(artifact.title);
  if (listed !== artifact.title) {
    setListed(artifact.title);
    setWriting(false);
  }
  return {
    writing,
    write: () => {
      clearTimeout(settling.current);
      setWriting(true);
    },
    done: (title: string) => {
      if (!writing) return;
      settling.current = setTimeout(() => setWriting(false), NAME_ARRIVES_WITHIN_MS);
      const name = fileStemOf(title);
      if (!artifact.nativeFormat || artifact.ownership === "shared" || !name || name === artifact.title) return;
      void rename({ artifactId: artifact._id as never, name }).catch((error) => {
        setWriting(false);
        toast.error(humanizePublicFailure(error));
      });
    },
  };
}
