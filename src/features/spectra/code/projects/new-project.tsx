"use client";

import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { NewProject, Opened } from "./use-code";

/** The ways to begin: nothing yet, a folder that is there, or a repository. */
export function NewProjectMenu({ making, here, on, small, onOpened, onFolder, onGitHub }: { making: NewProject; here: boolean; /** Another computer of the person's, when there is none here. */ on?: string; /** A plus, for a list's head. */ small?: boolean; onOpened: (made: Opened) => void; onFolder: () => void; onGitHub: () => void }) {
  const open = (made: Promise<Opened | null>) => void made.then((one) => one && onOpened(one));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {small ? (
          <button type="button" aria-label="New project" title="New project" disabled={making.busy !== null} className="rail-chats-button touch-target"><Icon name="add" size={14} /></button>
        ) : <Button variant="primary" disabled={making.busy !== null}>
          <Icon name="add" size={16} />
          {making.busy === "folder" ? "Choose it in the window that opened" : making.busy ? "Making it" : "New project"}
        </Button>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={small ? "start" : "end"}>
        <DropdownMenuItem onSelect={() => open(making.empty())}><Icon name="code" size={16} />Empty project</DropdownMenuItem>
        <DropdownMenuItem disabled={!here && !on} onSelect={onFolder}><Icon name="folder" size={16} />A folder on {here || !on ? "this computer" : on}</DropdownMenuItem>
        <DropdownMenuItem disabled={!here && !on} onSelect={onGitHub}><Icon name="github" size={16} />From GitHub</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
