"use client";

import { useClerk } from "@clerk/nextjs";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { OPEN_SHORTCUTS_EVENT } from "@/components/keyboard-shortcuts";
import { useTheme } from "@/components/theme-provider";
import { Segmented } from "@/components/ui/segmented";
import type { AdministrationIdentity } from "../administration/api";
import { readIdentity } from "../administration/identity";
import { spectraBus } from "../events";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { useSpectraPreferences } from "../settings/preference-store";

/*
 * Everything the rail's account menu holds, on the profile page: one row per
 * place to go or thing to do, and the theme as a choice in view.
 */

type Theme = "system" | "light" | "dark";
const THEMES: ReadonlyArray<{ value: Theme; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function Item({ icon, label, detail, onSelect }: { icon: IconName; label: string; detail?: string; onSelect: () => void }) {
  return (
    <li>
      <button type="button" className="profile-account-row" onClick={onSelect}>
        <Icon name={icon} size={16} />
        <span className="profile-account-label">{label}</span>
        {detail ? <span className="profile-account-detail">{detail}</span> : null}
        <Icon name="chevronRight" size={14} />
      </button>
    </li>
  );
}

export function AccountSection() {
  const router = useSpectraRouter();
  const { openUserProfile, signOut } = useClerk();
  const { setTheme } = useTheme();
  const { preferences, update } = useSpectraPreferences();
  const [identity, setIdentity] = useState<AdministrationIdentity | null>(null);
  useEffect(() => {
    let live = true;
    void readIdentity()
      .then((read) => live && setIdentity(read))
      .catch(() => null);
    return () => {
      live = false;
    };
  }, []);
  const shortcut = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K";
  const applyTheme = (theme: Theme) => {
    update("appearance", { theme });
    setTheme(theme === "system" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : theme);
  };
  return (
    <section className="profile-section" aria-labelledby="profile-account-title">
      <div className="profile-section-head">
        <h2 id="profile-account-title">Account</h2>
        {identity?.account.email ? <p>Signed in as {identity.account.email}</p> : null}
      </div>
      <div className="profile-account">
        <div className="profile-account-theme">
          <span className="flex items-center gap-2.5">
            <Icon name="theme" size={16} />
            Theme
          </span>
          <Segmented label="Theme" size="compact" value={preferences.appearance.theme} onChange={applyTheme} options={THEMES} />
        </div>
        <ul className="profile-account-list">
          <Item icon="bell" label="Notifications" onSelect={() => spectraBus.emit("notifications.open", {})} />
          <Item icon="settings" label="Settings" onSelect={() => router.push("/settings")} />
          <Item icon="search" label="Search and commands" detail={shortcut} onSelect={() => spectraBus.emit("shell.openCommandBar", {})} />
          <Item icon="keyboard" label="Keyboard shortcuts" onSelect={() => window.dispatchEvent(new Event(OPEN_SHORTCUTS_EVENT))} />
          <Item icon="help" label="Take the tour" onSelect={() => spectraBus.emit("tour.start", {})} />
          <Item icon="analytics" label="Analytics" onSelect={() => router.push("/analytics")} />
          {identity?.membership?.role === "school_admin" ? <Item icon="school" label="School admin" onSelect={() => router.push("/admin")} /> : null}
          {identity?.account.platformOperator ? <Item icon="locked" label="Superadmin" onSelect={() => router.push("/superadmin")} /> : null}
          <Item icon="people" label="Manage account" detail="Name, email, password" onSelect={() => openUserProfile()} />
          <Item icon="signOut" label="Sign out" onSelect={() => void signOut({ redirectUrl: "/" })} />
        </ul>
      </div>
    </section>
  );
}
