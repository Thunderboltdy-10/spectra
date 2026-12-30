"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ArtifactFinder } from "../semantic/artifact-finder";
import { foundWork } from "../work-units/new-work";
import { useKeepsOnComputer } from "./bring-online";
import { usePlaceActions } from "./use-places";

/** Something of their own, put in a folder or a space someone shared with them. */
export function PutHere({ type, id, name, held }: { type: "folder" | "space"; id: string; name: string; /** What is in it already. */ held: ReadonlySet<string> }) {
  const [open, setOpen] = useState(false);
  const { put } = usePlaceActions();
  const keeps = useKeepsOnComputer();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="place-put">
          <Icon name="add" size={14} />
          Add something of yours
        </button>
      </PopoverTrigger>
      <PopoverContent sheet align="start" sideOffset={6} className="work-add" aria-label={`Add to ${name}`}>
        <ArtifactFinder label="A name, or what it is about" without={held} onPick={(found) => void put(type, { id, name }, [foundWork(found)]).then((done) => done && setOpen(false))} />
        {keeps ? <p className="place-put-note">What is on your computer goes online, so the others can open it.</p> : null}
      </PopoverContent>
    </Popover>
  );
}
