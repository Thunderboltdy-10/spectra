"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { schoolNode, type SchoolCard } from "./model";
import { GlyphTile } from "./parts";

/*
 * Connections › School (03): what the school's ManageBac brings and when it
 * last updated. The person's choices (classes, sync) live on School; admin
 * settings stay in School admin. The school connects it; the person never
 * has to.
 */

export function SchoolConnection() {
  const card = useQuery(api.managebac.connectionCard, {}) as SchoolCard | null | undefined;
  if (card === undefined) return <div className="cx-school cx-school--ghost" data-life-ghost aria-hidden />;
  if (!card)
    return (
      <div className="cx-school" data-spectra-section="school">
        <GlyphTile glyph="school" tint="var(--text-tertiary)" size={48} />
        <div>
          <p className="cx-school-title">Your school doesn&apos;t use ManageBac with Spectra</p>
          <p className="cx-quiet">When it does, your classes, tasks and lessons arrive here by themselves.</p>
        </div>
      </div>
    );
  const node = schoolNode(card);
  return (
    <div className="cx-school" data-spectra-section="school" data-line={node.line}>
      <GlyphTile glyph="school" tint={node.tint} size={48} />
      <div className="min-w-0 flex-1">
        <p className="cx-school-title">ManageBac, connected by your school</p>
        <p className="cx-account-state" data-line={node.line}>
          {node.sentence}
        </p>
        <ul className="cx-school-brings">
          <li>
            <Icon name="school" size={14} />
            {card.classes ? `${card.classes} ${card.classes === 1 ? "class" : "classes"} you follow` : "No classes chosen yet"}
          </li>
          <li>
            <Icon name="task" size={14} />
            Tasks and deadlines
          </li>
          <li>
            <Icon name="calendar" size={14} />
            Lessons on your calendar
          </li>
        </ul>
      </div>
      <div className="cx-school-actions">
        {card.toReview ? (
          <Link href="/school?section=sync" className="cx-fix">
            Look at {card.toReview} {card.toReview === 1 ? "change" : "changes"}
          </Link>
        ) : null}
        <Link href="/school?section=classes" className="cx-link">
          Choose classes
        </Link>
        <Link href="/school" className="cx-link">
          Open School
        </Link>
      </div>
    </div>
  );
}
