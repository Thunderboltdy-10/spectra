"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CODE_AVAILABLE } from "../../code/projects/available";
import { ChoiceCard } from "../../components/choice-card";
import { PROFILES, PROFILE_WORDS, type Profile } from "../../../../../shared/permissions";

/*
 * The three ways an AI may work, drawn like the choice of where artifacts are
 * kept. Setup asks the same with its own rows (setup-answers.tsx).
 */

/** A way through, with the stops it has: all of them, the last one, none. */
function ProfilePicture({ profile }: { profile: Profile }) {
  const ink = profile === "full" ? "var(--warning)" : "var(--brand-primary)";
  const stops = profile === "careful" ? [46, 66, 86] : profile === "balanced" ? [86] : [];
  return (
    <svg viewBox="0 0 132 52" width="132" height="52" aria-hidden className="shrink-0">
      <path d="M22 26h82" stroke={ink} strokeWidth="1.6" strokeLinecap="round" />
      <path d="M98 20l7 6-7 6" fill="none" stroke={ink} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="14" cy="26" r="7" fill={`color-mix(in oklab, ${ink} 16%, transparent)`} stroke={ink} strokeWidth="1.6" />
      {[46, 66, 86].map((x) =>
        stops.includes(x) ? (
          <rect key={x} x={x - 2.5} y="13" width="5" height="26" rx="2.5" fill={ink} />
        ) : (
          <circle key={x} cx={x} cy="26" r="2.6" fill={ink} opacity="0.55" />
        ),
      )}
      <rect x="112" y="15" width="16" height="22" rx="3" fill={`color-mix(in oklab, ${ink} 16%, transparent)`} stroke={ink} strokeWidth="1.6" />
    </svg>
  );
}

/** Full access is asked again wherever it is chosen. */
export function ConfirmFull({ open, onCancel, onConfirm }: { open: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <ConfirmDialog
      open={open}
      destructive
      title="Give Full access?"
      detail={`Nothing is asked any more. Spectra deletes for good, shares and publishes by itself, and what is deleted for good can't come back.${CODE_AVAILABLE ? " Codex and Claude can change anything on your computer that you can, once you confirm it on that computer." : ""} Email and invitations still wait for you to press Send.`}
      confirmLabel="Give Full access"
      onCancel={onCancel}
      onConfirm={() => {
        onCancel();
        onConfirm();
      }}
    />
  );
}

export function ProfileChoice({ value, onChoose }: { value: Profile | null; onChoose: (profile: Profile) => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <div role="radiogroup" aria-label="What an AI may do by itself" className="work-home-grid">
        {PROFILES.map((profile) => {
          const words = PROFILE_WORDS[profile];
          return (
            <ChoiceCard
              key={profile}
              label={words.label}
              note={words.note}
              recommended={profile === "balanced"}
              picture={<ProfilePicture profile={profile} />}
              impacts={[
                { good: true, text: words.goes },
                { good: false, text: words.asks },
                // Working on the computer itself is only for Code.
                ...(profile === "full" && !CODE_AVAILABLE ? [] : [{ good: false, text: words.never }]),
              ]}
              selected={value === profile}
              onChoose={() => (profile === value ? undefined : profile === "full" ? setAsking(true) : onChoose(profile))}
            />
          );
        })}
      </div>
      <ConfirmFull open={asking} onCancel={() => setAsking(false)} onConfirm={() => onChoose("full")} />
    </>
  );
}
