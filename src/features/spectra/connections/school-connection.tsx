"use client";

import Link from "next/link";
import { Icon } from "@/components/icons";
import { schoolNode, type SchoolCard } from "./model";

/*
 * The school's row on Connections, opened (03): what its ManageBac brings and
 * when it last updated. The person's choices (classes, sync) live on School;
 * admin settings stay in School admin. The school connects it; the person
 * never has to.
 */

export function SchoolSettings({ card }: { card: SchoolCard }) {
  const node = schoolNode(card);
  return (
    <div className="cx-row-body" data-spectra-section="school">
      <p className="cx-row-sentence">{node.sentence}</p>
      <ul className="cx-uses" aria-label="What it brings">
        <li className="cx-use" data-state="on">
          <Icon name="school" size={15} />
          {card.classes ? `${card.classes} ${card.classes === 1 ? "class" : "classes"}` : "No classes chosen yet"}
        </li>
        <li className="cx-use" data-state="on">
          <Icon name="task" size={15} />
          Tasks and deadlines
        </li>
        <li className="cx-use" data-state="on">
          <Icon name="calendar" size={15} />
          Lessons
        </li>
      </ul>
      <div className="cx-row-foot">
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
