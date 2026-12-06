"use client";

import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
import { Loader2, Send } from "@/components/icons/glyph-icons";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useAuthedArgs } from "../data/use-authed-args";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { SelectField } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { AdminSectionHeader } from "./shared";
import { getAdministration, mutateAdministration } from "./api";
import { ROLE_OPTIONS, roleName, type SchoolRole } from "./people/people-model";

type Invitee = { requestId: Id<"landingRequests">; email: string; name: string; school: string };

/** The school a person named, matched loosely against the real ones. */
export function matchSchool(said: string, schools: Array<{ schoolId: string; name: string }>) {
  const key = (value: string) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const wanted = key(said);
  if (!wanted) return undefined;
  return (
    schools.find((school) => key(school.name) === wanted) ??
    schools.find((school) => key(school.name).includes(wanted) || wanted.includes(key(school.name)))
  );
}

/**
 * Walkthrough requests from the landing page, and people who signed in with
 * no school, one per email address, newest first.
 */
export function LandingInbox() {
  const [view, setView] = useState<"open" | "done">("open");
  const [inviting, setInviting] = useState<Invitee | null>(null);
  const items = useQuery(api.landingRequests.list, useAuthedArgs({ open: view === "open" }, "account"));
  const setStatus = useMutation(api.landingRequests.setStatus);

  async function move(requestId: Id<"landingRequests">, status: "new" | "answered" | "closed") {
    try {
      await setStatus({ requestId, status });
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "The status did not change. Try again." }).message);
    }
  }

  return (
    <section className="feedback-inbox" aria-labelledby="landing-inbox-title">
      <AdminSectionHeader
        title="From the website"
        count={items?.length}
        detail="Schools asking for a walkthrough on the landing page, and people who signed in with no school to join."
        action={
          <Segmented
            label="Which requests"
            size="compact"
            value={view}
            onChange={setView}
            options={[
              { value: "open", label: "New" },
              { value: "done", label: "Answered" },
            ]}
          />
        }
      />
      {items === undefined ? null : items.length === 0 ? (
        <p className="admin-ledger-empty">{view === "open" ? "Nobody is waiting for an answer." : "Nothing answered yet."}</p>
      ) : (
        <ul className="feedback-inbox-list">
          {items.map((item) => (
            <li key={item.requestId} className="feedback-inbox-item">
              <div className="min-w-0">
                <p className="text-micro text-[var(--text-tertiary)]">
                  {item.source === "sign_in"
                    ? "Signed in, no school yet"
                    : `${item.role || "Walkthrough"}${item.usesManageBac ? ", uses ManageBac" : ", no ManageBac"}${item.signedInAt ? ", has signed in" : ""}`}
                </p>
                <p className="mt-1 text-ui font-medium text-[var(--text-primary)]">
                  {item.name || item.email}
                  {item.school ? (item.source === "sign_in" ? `, from ${item.school}` : `, ${item.school}`) : ""}
                </p>
                {item.message ? <p className="mt-1 whitespace-pre-wrap text-ui text-[var(--text-secondary)]">{item.message}</p> : null}
                <p className="mt-1.5 text-micro text-[var(--text-secondary)]">
                  <a href={`mailto:${item.email}`} className="underline-offset-2 hover:underline">
                    {item.email}
                  </a>
                  {item.source === "sign_in" ? ", signed in " : ", "}
                  {new Date(item.signedInAt ?? item.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {view === "open" ? (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => setInviting({ requestId: item.requestId, email: item.email, name: item.name, school: item.school })}>
                        Invite to a school
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => move(item.requestId, "answered")}>
                        Answered
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => move(item.requestId, "closed")}>
                        Close
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => move(item.requestId, "new")}>
                      Reopen
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <InviteToSchool
        invitee={inviting}
        onClose={() => setInviting(null)}
        onInvited={(invitee) => {
          setInviting(null);
          void move(invitee.requestId, "answered");
        }}
      />
    </section>
  );
}

type SchoolChoice = { schoolId: string; name: string; status: string };

const STEP_IN_REASON = "Inviting someone who asked on the website or signed in with no school.";

/**
 * Sends the person an invitation to a school, the same one a school admin
 * sends, through a short recorded step into that school that ends at once.
 */
function InviteToSchool({
  invitee,
  onClose,
  onInvited,
}: {
  invitee: Invitee | null;
  onClose: () => void;
  onInvited: (invitee: Invitee) => void;
}) {
  const [schools, setSchools] = useState<SchoolChoice[] | null>(null);
  const [schoolId, setSchoolId] = useState("");
  const [role, setRole] = useState<SchoolRole>("student");
  const [sending, setSending] = useState(false);
  const [manualUrl, setManualUrl] = useState("");
  const open = invitee !== null;

  useEffect(() => {
    if (!open) return;
    setRole("student");
    setManualUrl("");
    let live = true;
    void getAdministration<{ schools: SchoolChoice[] }>("schoolDirectory", { includeInactive: false, search: "" })
      .then((result) => {
        if (!live) return;
        const active = result.schools.filter((school) => school.status === "active");
        setSchools(active);
        const named = matchSchool(invitee?.school ?? "", active);
        setSchoolId((current) => named?.schoolId ?? (active.some((school) => school.schoolId === current) ? current : (active[0]?.schoolId ?? "")));
      })
      .catch((error) => {
        if (!live) return;
        setSchools([]);
        toast.error(describeFailure(error, { fallback: "The schools could not be read. Try again." }).message);
      });
    return () => {
      live = false;
    };
    // The invitee's stated school only matters when the dialog opens for them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function send() {
    if (!invitee || !schoolId) return;
    const school = schools?.find((item) => item.schoolId === schoolId);
    setSending(true);
    let sessionId = "";
    try {
      const session = await mutateAdministration<{ sessionId: string }>("startOperatorSession", {
        schoolId,
        label: `Invite ${invitee.email}`.slice(0, 80),
        reason: STEP_IN_REASON,
        mode: "manage",
        durationMinutes: 5,
      });
      sessionId = session.sessionId;
      const result = await mutateAdministration<{
        delivery: { status: "sent" | "skipped" | "failed"; reason?: string };
        manualInvitationUrl?: string;
      }>("invite", { operatorSessionId: sessionId, email: invitee.email, role });
      if (result.delivery.status === "sent") {
        toast.success(`${invitee.name || invitee.email} is invited to ${school?.name ?? "the school"}.`);
        onInvited(invitee);
      } else if (result.manualInvitationUrl) {
        setManualUrl(result.manualInvitationUrl);
        toast.warning(result.delivery.reason ?? "The email did not go out. Pass the link on another way.");
      }
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "The invitation was not sent. Try again." }).message);
    } finally {
      if (sessionId) void mutateAdministration("endOperatorSession", { operatorSessionId: sessionId }).catch(() => undefined);
      setSending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !sending && onClose()}>
      <DialogContent className="invite-people max-w-[480px] gap-0 p-0">
        <header className="invite-people-head">
          <DialogTitle className="invite-people-title">Invite to a school</DialogTitle>
          <DialogDescription className="invite-people-quiet">
            {invitee ? `${invitee.email} gets an email with a link to join. It works only for that address and expires in 7 days.` : ""}
          </DialogDescription>
        </header>
        {manualUrl ? (
          <div className="invite-people-body flex flex-col gap-2">
            <p className="invite-people-quiet">The email did not go out. Send this link to {invitee?.email} yourself; it is shown only now.</p>
            <input
              className="invite-people-link w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-secondary)] px-2 py-1.5 text-micro text-[var(--text-primary)]"
              readOnly
              value={manualUrl}
              onFocus={(event) => event.currentTarget.select()}
              aria-label="Invitation link"
            />
          </div>
        ) : (
          <div className="invite-people-body flex flex-col gap-3">
            <SelectField
              label="School"
              layer="modal"
              value={schoolId}
              onChange={setSchoolId}
              placeholder={schools === null ? "Reading schools" : "No active school"}
              options={(schools ?? []).map((school) => ({ value: school.schoolId, label: school.name }))}
            />
            <div className="invite-people-role">
              <span>They join as</span>
              <Segmented label="They join as" value={role} onChange={setRole} options={ROLE_OPTIONS} />
            </div>
          </div>
        )}
        <footer className="invite-people-foot">
          {manualUrl && invitee ? (
            <Button variant="primary" onClick={() => onInvited(invitee)}>
              Done
            </Button>
          ) : (
            <>
              <Button variant="ghost" disabled={sending} onClick={onClose}>
                Cancel
              </Button>
              <Button variant="primary" disabled={sending || !schoolId} onClick={() => void send()}>
                {sending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                {`Invite as ${roleName(role).toLowerCase()}`}
              </Button>
            </>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
