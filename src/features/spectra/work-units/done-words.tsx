"use client";

import type { CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { api } from "../../../../convex/_generated/api";
import { presentNode } from "../artifacts/presentation";
import { useAuthedArgs } from "../data/use-authed-args";
import { useSideQuery } from "../data/use-kept-query";
import { cardLine, facesOf, type WorkUnitRead } from "./work-unit-model";

/** Marks of what is in it, before the rest is a number. */
const MARKS = 5;

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });
const DAY_AND_YEAR = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
export const finishedOn = (at: number, now = Date.now()) => (new Date(at).getFullYear() === new Date(now).getFullYear() ? DAY : DAY_AND_YEAR).format(at);

/**
 * What a finished work's closed envelope says, under the seal: its name, what
 * was done in it (the sentences its Passport keeps), what is inside and the
 * day it was finished. The card itself opens it.
 */
export function DoneWords({ unit, onOpen, onMore }: { unit: WorkUnitRead; onOpen: (artifactId: string) => void; onMore: () => void }) {
  const told = useSideQuery(api.finishedWorks.list, useAuthedArgs({}));
  const finished = told?.works.find((work) => String(work.workUnitId) === String(unit.workUnitId));
  const { faces, more } = facesOf(unit.links, MARKS);
  const words = finished?.words ?? (unit.links.length || unit.told ? cardLine(unit).last : "Nothing was kept in it.");
  return (
    <>
      <div className="unit-card-words unit-done-words">
        <h3 className="unit-card-title">{unit.title}</h3>
        <p className="unit-card-line">{words}</p>
      </div>
      <div className="unit-card-foot unit-done-foot">
        {faces.length ? (
          <span className="unit-done-marks">
            {faces.map((link) => {
              const look = presentNode(link.type, link.title, link.nativeFormat);
              return (
                <button key={link.artifactId} type="button" style={{ "--sheet-hue": look.color } as CSSProperties} title={link.title} aria-label={`Open ${link.title}`} onClick={() => onOpen(String(link.artifactId))}>
                  <Icon name={look.glyph} size={16} />
                </button>
              );
            })}
            {more ? (
              <button type="button" className="unit-done-more" onClick={onMore} aria-label={`${more} more in ${unit.title}`}>
                {more} more
              </button>
            ) : null}
          </span>
        ) : null}
        {finished ? <time dateTime={new Date(finished.finishedAt).toISOString()}>Finished {finishedOn(finished.finishedAt)}</time> : null}
      </div>
    </>
  );
}
