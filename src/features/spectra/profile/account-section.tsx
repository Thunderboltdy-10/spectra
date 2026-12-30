"use client";

import { useClerk } from "@clerk/nextjs";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { toast } from "@/components/ui/toast";
import { useSignOut } from "@/components/use-sign-out";
import type { AdministrationIdentity } from "../administration/api";
import { readIdentity } from "../administration/identity";

/*
 * Profile › Account (01, "One home per thing"): the account's sign-in and
 * email, signing out of this device, and deleting the account. The account
 * menu's Sign out reaches the same thing; nothing else keeps these.
 */

function Row({ icon, label, detail, danger, onSelect }: { icon: IconName; label: string; detail?: string; danger?: boolean; onSelect: () => void }) {
  return (
    <li>
      <button type="button" className="profile-account-row" data-danger={danger || undefined} onClick={onSelect}>
        <Icon name={icon} size={16} />
        <span className="profile-account-label">{label}</span>
        {detail ? <span className="profile-account-detail">{detail}</span> : null}
        <Icon name="chevronRight" size={14} />
      </button>
    </li>
  );
}

export function AccountSection() {
  const { openUserProfile } = useClerk();
  const signOut = useSignOut();
  const [identity, setIdentity] = useState<AdministrationIdentity | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    let live = true;
    void readIdentity()
      .then((read) => live && setIdentity(read))
      .catch(() => null);
    return () => {
      live = false;
    };
  }, []);
  return (
    <section className="profile-section profile-account-page" aria-labelledby="profile-account-title">
      <div className="profile-section-head">
        <h2 id="profile-account-title">Account</h2>
        {identity?.account.email ? <p>Signed in as {identity.account.email}</p> : null}
      </div>
      <ul className="profile-account">
        <Row icon="people" label="Sign-in and email" detail="Name, email, password" onSelect={() => openUserProfile()} />
        <Row
          icon="signOut"
          label={signingOut ? "Signing out…" : "Sign out of this device"}
          detail="Do this on a shared or school computer"
          onSelect={() => {
            if (signingOut) return;
            setSigningOut(true);
            void signOut("/").catch(() => {
              setSigningOut(false);
              toast.error("Spectra couldn't sign you out. Try again.");
            });
          }}
        />
        <Row icon="trash" label="Delete account" detail="In your sign-in settings, at the bottom" danger onSelect={() => openUserProfile()} />
      </ul>
    </section>
  );
}
