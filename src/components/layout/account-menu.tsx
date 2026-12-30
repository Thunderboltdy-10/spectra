"use client";

import { Icon, type IconName } from "@/components/icons";
import { OPEN_SHORTCUTS_EVENT } from "@/components/keyboard-shortcuts";
import { useTheme } from "@/components/theme-provider";
import { toast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { useSignOut } from "@/components/use-sign-out";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuDisclosure,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AdministrationIdentity } from "@/features/spectra/administration/api";
import { spectraBus } from "@/features/spectra/events";
import { useSpectraRouter } from "@/features/spectra/hooks/use-spectra-router";
import { useLayoutProfile } from "@/features/spectra/shell/layout-profile";
import { useSpectraPreferences } from "@/features/spectra/settings/preference-store";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

/*
 * The rail's account row (01-map.md, "The shell"; SHELL.md, "The rail"): the
 * avatar and name, opening Profile, Settings, Theme, Help and Sign out, and
 * nothing else. Profile lives only here; Settings also has its own rail row. Notifications open from the bell beside it; account details
 * live in Profile › Account.
 */

type Theme = "system" | "light" | "dark";

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function MenuGlyph({ name }: { name?: IconName }) {
  return <span className="grid size-4 shrink-0 place-items-center text-[var(--text-secondary)]">{name ? <Icon name={name} size={16} /> : null}</span>;
}

export function AccountMenu({
  identity,
  collapsed,
  onOpenElsewhere,
  seenBy,
}: {
  /** Undefined while it is still being read. */
  identity: AdministrationIdentity | null | undefined;
  collapsed: boolean;
  /** The page in the person's own browser, where this window is inside another app. */
  onOpenElsewhere?: (path: string) => void;
  /** The assistant beside this window, which is told what is open in it. */
  seenBy?: string;
}) {
  const { ownWindow } = useLayoutProfile();
  const router = useSpectraRouter();
  const signOut = useSignOut();
  const { setTheme } = useTheme();
  const { preferences, update } = useSpectraPreferences();
  const loading = identity === undefined;
  const shortcut = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K";
  const name = identity?.account.name ?? "Your account";

  const applyTheme = (value: string) => {
    const theme = value as Theme;
    update("appearance", { theme });
    setTheme(theme === "system" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : theme);
  };

  return (
    <DropdownMenu>
      <Tooltip label={loading ? "Your account" : name} side="right" disabled={!collapsed} className="flex w-full">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-account-row
            aria-label="Account menu"
            className={cn(
              "flex h-10 w-full items-center gap-2.5 rounded-control px-1.5 text-left outline-none transition-colors",
              "hover:bg-[var(--bg-desk-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)] data-[state=open]:bg-[var(--bg-desk-hover)]",
              collapsed && "justify-center px-0",
            )}
          >
            <span className="relative shrink-0">
              <span className="grid size-7 place-items-center overflow-hidden rounded-full bg-[var(--bg-tertiary)] text-micro font-semibold text-[var(--text-primary)]">
                {loading ? null : identity?.account.avatarUrl ? (
                  // External Clerk avatar URLs; next/image would need a broad remotePatterns allowlist.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={identity.account.avatarUrl} alt="" className="size-full object-cover" />
                ) : (
                  initials(name)
                )}
              </span>
            </span>
            {collapsed ? null : (
              <span data-sidebar-expanded="" className="min-w-0 flex-1">
                {loading ? (
                  <span aria-hidden className="grid gap-1.5 py-0.5">
                    <Skeleton bar className="h-2.5 w-24" />
                    <Skeleton bar className="h-2 w-14" />
                  </span>
                ) : (
                  <>
                    <strong className="block truncate text-caption font-semibold text-[var(--text-primary)]">{name}</strong>
                    <span className="block truncate text-micro text-[var(--text-tertiary)]">Account</span>
                  </>
                )}
              </span>
            )}
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-64">
        <DropdownMenuLabel className="normal-case tracking-normal">
          {loading ? <Skeleton bar className="my-1 h-2.5 w-28" /> : <span className="block truncate text-caption font-semibold text-[var(--text-primary)]">{name}</span>}
          {identity?.account.email ? <span className="block truncate text-micro font-normal text-[var(--text-tertiary)]">{identity.account.email}</span> : null}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push("/profile")}>
          <MenuGlyph name="person" />
          Profile
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push("/settings")}>
          <MenuGlyph name="settings" />
          Settings
        </DropdownMenuItem>
        <DropdownMenuDisclosure
          label={
            <span className="flex items-center gap-2.5">
              <MenuGlyph name="theme" />
              Theme
            </span>
          }
          hint={<span className="capitalize">{preferences.appearance.theme}</span>}
        >
          <DropdownMenuRadioGroup value={preferences.appearance.theme} onValueChange={applyTheme}>
            {(["system", "light", "dark"] as const).map((theme) => (
              <DropdownMenuRadioItem key={theme} value={theme} className="pl-[34px] capitalize">
                {theme}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuDisclosure>
        <DropdownMenuDisclosure
          label={
            <span className="flex items-center gap-2.5">
              <MenuGlyph name="help" />
              Help
            </span>
          }
        >
          <DropdownMenuItem className="pl-[34px]" onSelect={() => spectraBus.emit("shell.openCommandBar", {})}>
            <MenuGlyph name="search" />
            <span className="flex-1">Find anything</span>
            <kbd className="font-sans text-micro text-[var(--text-tertiary)]">{shortcut}</kbd>
          </DropdownMenuItem>
          <DropdownMenuItem className="pl-[34px]" onSelect={() => window.dispatchEvent(new Event(OPEN_SHORTCUTS_EVENT))}>
            <MenuGlyph name="keyboard" />
            Keyboard shortcuts
          </DropdownMenuItem>
          {ownWindow ? (
            <DropdownMenuItem className="pl-[34px]" onSelect={() => spectraBus.emit("help.open", {})}>
              <MenuGlyph name="info" />
              <span className="flex-1">About this page</span>
              <kbd className="font-sans text-micro text-[var(--text-tertiary)]">?</kbd>
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuDisclosure>
        <DropdownMenuSeparator />
        {onOpenElsewhere ? (
          <DropdownMenuItem onSelect={() => onOpenElsewhere(`${window.location.pathname}${window.location.search}`)}>
            <MenuGlyph name="external" />
            Open in your browser
          </DropdownMenuItem>
        ) : null}
        {/* Inside another app the sign-in is the connection's, ended where it was made. */}
        {ownWindow ? (
          <DropdownMenuItem onSelect={() => void signOut("/").catch(() => void toast.error("Spectra couldn't sign you out. Try again."))}>
            <MenuGlyph name="signOut" />
            Sign out
          </DropdownMenuItem>
        ) : null}
        {seenBy ? <DropdownMenuLabel className="font-normal normal-case leading-4 tracking-normal text-[var(--text-tertiary)]">{seenBy} can see which page or artifact is in front here.</DropdownMenuLabel> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
