"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon, type IconName } from "@/components/icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import {
  PROVIDER_NAME, importDriveFolder, pickDriveItems, switchToOneDrive, type CloudConnection, type CloudProvider,
} from "../connectors/cloud-links";
import { COMING_TOAST } from "../connectors/background-imports";
import { connectionHref } from "../connections/model";

/*
 * Where a Library folder or artifact comes from (sources.ts `forNode`): the
 * source and the place inside it, the route it syncs through and the account
 * or computer, with the way to Connections. Where both a computer and an
 * account carry it, which one saves changes back can be switched here. A
 * folder moved elsewhere in the Library keeps all of this: it is still the
 * same folder at its source.
 */

type Origin = NonNullable<FunctionReturnType<typeof api.sources.forNode>>;

const GLYPH: Record<CloudProvider, IconName> = { microsoft: "onedrive", google: "drive", notion: "notion" };

/** "Microsoft, ana@outlook.com", or the account's own name when it already says the provider ("Microsoft · personal"). */
function accountWords(provider: string, account: string) {
  const name = PROVIDER_NAME[provider as CloudProvider] ?? "An account";
  return account.toLowerCase().startsWith(name.toLowerCase()) ? account : `${name}, ${account}`;
}

/** What the origin says, in a few words, and where Connections shows it. */
export function originWords(origin: Origin) {
  const source = origin.source;
  if (!source) {
    const link = origin.links[0];
    const copy = origin.copies[0];
    if (link)
      return {
        glyph: GLYPH[link.provider as CloudProvider] ?? "link",
        says: `Synced with ${accountWords(link.provider, link.account)}`,
        place: link.title,
        href: connectionHref(`cloud:${link.connectionId}`),
        external: link.url,
      };
    if (copy)
      return {
        glyph: "computer" as IconName,
        says: `Synced with ${copy.device}`,
        place: copy.path || null,
        href: connectionHref(copy.deviceId ? `computer:${copy.deviceId}` : "computer:this"),
        external: null,
      };
    return null;
  }
  const online = source.online.filter((route) => route.live);
  const computers = source.computers.filter((route) => route.live);
  const first = online.find((route) => route.writes) ?? online[0];
  const computer = computers.find((route) => route.writes) ?? computers[0];
  const parts: string[] = [];
  if (first) parts.push(accountWords(first.provider, first.account));
  if (computer) parts.push(first ? `also on ${computer.device}` : computer.device);
  const says = parts.length ? `Synced with ${parts.join(", ")}` : "Not syncing now";
  return {
    glyph: first ? (GLYPH[first.provider as CloudProvider] ?? "link") : ("computer" as IconName),
    says,
    place: [source.title, ...origin.path].join(" › "),
    href: first
      ? connectionHref(`cloud:${first.connectionId}`)
      : computer
        ? connectionHref(`computer:${computer.deviceId}`)
        : source.former[0]
          ? "/connections"
          : connectionHref("computer:this"),
    // An artifact's own file at the source, where its account gives an address for it.
    external: origin.links.find((link) => link.url)?.url ?? null,
  };
}

/** Which route saves changes back, switchable while a computer and an account both carry it. */
function WriterChoice({ origin }: { origin: Origin }) {
  const choose = useMutation(api.sources.chooseWriter);
  const [busy, setBusy] = useState(false);
  const source = origin.source;
  if (!source?.canChooseWriter) return null;
  const online = source.online.find((route) => route.live);
  const computer = source.computers.find((route) => route.live);
  if (!online || !computer) return null;
  const onlineName = PROVIDER_NAME[online.provider as CloudProvider] ?? "The account";
  const current = source.writer === "computer" ? "computer" : "online";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="origin-writer" disabled={busy}>
          Saves through {current === "online" ? onlineName : computer.device}
          <Icon name="chevronDown" size={12} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuRadioGroup
          value={current}
          onValueChange={(next) => {
            if (next === current) return;
            setBusy(true);
            choose({ sourceId: source.sourceId as Id<"sources">, writer: next as "online" | "computer" })
              .then(() => toast.success(`Changes now save through ${next === "online" ? onlineName : computer.device}.`))
              .catch(() => toast.error("That didn't change. Try again."))
              .finally(() => setBusy(false));
          }}
        >
          <DropdownMenuRadioItem value="online">
            <span className="flex flex-col">
              <span>{onlineName}</span>
              <span className="text-caption text-[var(--text-tertiary)]">Saves straight to {online.account}, computer on or off</span>
            </span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="computer">
            <span className="flex flex-col">
              <span>{computer.device}</span>
              <span className="text-caption text-[var(--text-tertiary)]">Saves to the file on that computer</span>
            </span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Syncing a source through an account instead, in place (sources and routes):
 * a computer's OneDrive folder through Microsoft, or an online folder through
 * another account of the same kind. Asked first, with what happens; the works
 * stay where they are, each file finding the one it already is, and the route
 * left behind stays to switch back to.
 */
export function RouteSwitch({ origin }: { origin: Origin }) {
  const connections = useQuery(api.cloudConnections.mine, {}) as CloudConnection[] | undefined;
  const [asked, setAsked] = useState<CloudConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const source = origin.source;
  if (!source || !connections) return null;
  const live = source.online.filter((route) => route.live);
  const provider = (live[0]?.provider ?? (source.inDrive && source.computers.length ? "microsoft" : null)) as CloudProvider | null;
  if (!provider || provider === "notion") return null;
  const through = new Set<string>(live.map((route) => route.connectionId));
  const choices = connections.filter(
    (connection) => connection.provider === provider && connection.state === "active" && connection.abilities.files === "on" && !through.has(connection._id),
  );
  if (!choices.length) return null;
  const computer = source.computers.find((route) => route.live);
  const toAccount = live.length > 0;
  const label = toAccount ? "Switch account" : `Sync through ${PROVIDER_NAME[provider]}`;

  const run = async (connection: CloudConnection) => {
    setBusy(true);
    const title = source.title;
    try {
      if (provider === "microsoft") {
        const done = await switchToOneDrive({ connectionId: connection._id, sourceId: source.sourceId });
        if (!done.found) {
          toast.warning(`“${title}” isn't in ${connection.nickname}'s OneDrive`, {
            description: toAccount
              ? "Copy the folder there first, or pick another account."
              : "Only a folder kept in OneDrive can sync through Microsoft. Nothing changed.",
          });
          return;
        }
      } else {
        // Google shows only what was picked: the folder is picked in its own picker.
        const picked = (await pickDriveItems(connection._id, title)).find((item) => item.folder);
        if (!picked) {
          toast.info("Nothing switched", { description: `Pick the “${title}” folder itself to sync it through ${connection.nickname}.` });
          return;
        }
        await importDriveFolder({ connectionId: connection._id, folderId: picked.id, joinSourceId: source.sourceId });
      }
      toast.loading(`Switching “${title}” to ${connection.nickname}`, {
        id: COMING_TOAST,
        description: "Its files stay where they are and link one by one.",
        duration: 60_000,
      });
      setAsked(null);
    } catch (error) {
      toast.error("That didn't switch", { description: error instanceof Error ? error.message : "Try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {choices.length === 1 ? (
        <button type="button" className="origin-writer" disabled={busy} onClick={() => setAsked(choices[0]!)}>
          {label}
        </button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="origin-writer" disabled={busy}>
              {label}
              <Icon name="chevronDown" size={12} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            {choices.map((connection) => (
              <DropdownMenuItem key={connection._id} onSelect={() => setAsked(connection)}>
                <Icon name={GLYPH[provider]} size={14} />
                <span className="min-w-0 truncate">{connection.nickname}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <ConfirmDialog
        open={Boolean(asked)}
        pending={busy}
        title={asked ? `Sync “${source.title}” through ${asked.nickname}?` : ""}
        detail={
          asked
            ? [
                toAccount
                  ? `Spectra finds the same folder in ${asked.nickname} and links each file to the artifact it already is. The links to ${live.map((route) => route.account).join(", ")} stop; you can switch back for 180 days.`
                  : `Spectra finds this folder in ${asked.nickname}'s OneDrive and links each file to the artifact it already is. Changes then save straight to OneDrive, computer on or off.`,
                computer && !toAccount ? `${computer.device} keeps its copy and stays in step through OneDrive.` : "",
                "Nothing is brought in twice, and history, comments and places stay.",
              ].filter(Boolean).join(" ")
            : ""
        }
        confirmLabel="Switch"
        onCancel={() => setAsked(null)}
        onConfirm={() => {
          if (asked) void run(asked);
        }}
      />
    </>
  );
}

/** One quiet line under an opened folder's path: where it comes from, and the way to Connections. */
export function FolderOrigin({ nodeId, name }: { nodeId: string; name: string }) {
  const origin = useQuery(api.sources.forNode, { nodeId: nodeId as Id<"orgNodes"> });
  if (!origin) return null;
  const words = originWords(origin);
  if (!words) return null;
  // The top of a synced folder, still called what it is called at the source: the path above already says it.
  const place = words.place && words.place !== name ? words.place : null;
  return (
    <p className="origin-line" aria-label="Where this folder comes from">
      <Icon name={words.glyph} size={13} />
      <span className="origin-says">{words.says}</span>
      {place ? (
        <span className="origin-place" title={place}>
          {origin.moved ? "At the source in " : "At the source: "}
          {place}
        </span>
      ) : null}
      <WriterChoice origin={origin} />
      <RouteSwitch origin={origin} />
      <Link href={words.href} className="origin-go">
        Show in Connections
      </Link>
    </p>
  );
}

/** The same offer where Connections shows a computer's folder: found by the Library folder it fills. */
export function FolderRouteSwitch({ nodeId }: { nodeId: string }) {
  const origin = useQuery(api.sources.forNode, { nodeId: nodeId as Id<"orgNodes"> });
  return origin ? <RouteSwitch origin={origin} /> : null;
}

/** The same for an artifact's details, in the frame its colophon gives: nothing when it was made in Spectra. */
export function WorkOrigin({ workId, frame }: { workId: string; frame: (content: ReactNode) => ReactNode }) {
  const origin = useQuery(api.sources.forWork, { workId });
  if (!origin) return null;
  const words = originWords(origin);
  if (!words) return null;
  return frame(
    <span className="origin-fact">
      <span className="flex min-w-0 items-center gap-1.5">
        <Icon name={words.glyph} size={14} />
        <span className="min-w-0">{words.says}</span>
      </span>
      {words.place ? <span className="block truncate text-caption text-[var(--text-tertiary)]" title={words.place}>{words.place}</span> : null}
      <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <WriterChoice origin={origin} />
        <Link href={words.href} className="origin-go">
          Show in Connections
        </Link>
        {words.external ? (
          <a href={words.external} target="_blank" rel="noopener noreferrer" className="origin-go">
            Open at the source
          </a>
        ) : null}
      </span>
    </span>,
  );
}
