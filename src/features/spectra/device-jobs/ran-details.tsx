"use client";

import { Fragment, type ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { spectraBus } from "../events";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Ran } from "../../../../shared/ran";
import { SpectraRichContent } from "../components/spectra-rich-content";

/*
 * What Spectra ran by itself, opened: where it ran and how long, what it read,
 * the code, what came out or why it failed. The trace in a thread and the list
 * in Settings show the same.
 */

const seconds = (ms: number) => (ms < 950 ? "under a second" : ms < 60_000 ? `${(ms / 1000).toFixed(ms < 9_950 ? 1 : 0)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

/** A fence longer than any in the code itself. */
function fenced(code: string, language = "") {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${code.replace(/\s+$/, "")}\n${fence}`;
}

/** What the AI looked at. A press opens one large. */
function LookedAt({ id, count }: { id: string; count: number }) {
  const pictures = useQuery(api.ran.pictures, { id: id as Id<"ran"> });
  if (!pictures) return <div className="spectra-ran-pictures" role="status" aria-label="Opening the pictures">{Array.from({ length: count }, (_, index) => <span key={index} aria-hidden />)}</div>;
  if (!pictures.length) return <p className="spectra-ran-facts">{count === 1 ? "The picture isn\u2019t kept any more." : "The pictures aren\u2019t kept any more."}</p>;
  return (
    <div className="spectra-ran-pictures">
      {pictures.map(({ title, url }) => (
        <button key={url} type="button" title={title} data-view-image={url} aria-label={`Open ${title}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- an address made for this moment */}
          <img src={url} alt={title} loading="lazy" />
        </button>
      ))}
    </div>
  );
}

export function RanDetails({ ran }: { ran: Ran & { id?: string } }) {
  const facts = [ran.where, ran.ms === undefined ? null : seconds(ran.ms)].filter(Boolean).join(" · ");
  return (
    <div className="spectra-ran">
      {facts ? <p className="spectra-ran-facts">{facts}</p> : null}
      {ran.read?.length ? (
        <p className="spectra-ran-facts">
          Read{" "}
          {ran.read.map(({ title, id }, index) => (
            <Fragment key={`${index}:${title}`}>
              {index ? ", " : null}
              {id ? (
                <button type="button" className="underline decoration-[var(--border-default)] underline-offset-2 hover:text-[var(--text-primary)]" onClick={() => void spectraBus.command("work.open", { workId: id, surface: "panel" })}>{title}</button>
              ) : title}
            </Fragment>
          ))}
        </p>
      ) : null}
      {ran.id && ran.pictures?.length ? <LookedAt id={ran.id} count={ran.pictures.length} /> : null}
      {ran.code ? <div className="spectra-ran-code"><SpectraRichContent content={fenced(ran.code, ran.language)} /></div> : null}
      {ran.error ? <p className="whitespace-pre-line [overflow-wrap:anywhere]"><span className="font-medium text-[var(--text-primary)]">Why it failed: </span>{ran.error}</p> : null}
      {ran.out?.trim() && ran.kind === "background" ? <p>{ran.out}</p> : null}
      {ran.out?.trim() && ran.kind !== "background" ? <pre tabIndex={0} aria-label="What came out" className="spectra-trace-output">{ran.out.trim()}</pre> : null}
    </div>
  );
}

/** Under a step in the trace. Read only when it is opened; kept for 30 days, and only for the person it ran for. */
export function RanStep({ ranKey, otherwise }: { ranKey: string; /** What the step itself still knows. */ otherwise: ReactNode }) {
  const ran = useQuery(api.ran.one, { key: ranKey });
  if (ran) return <RanDetails ran={ran} />;
  if (ran === undefined) return <div className="spectra-ran"><p className="spectra-ran-facts" role="status">Opening…</p></div>;
  return <>{otherwise ?? <div className="spectra-ran"><p className="spectra-ran-facts">The details aren&apos;t kept here any more.</p></div>}</>;
}
