"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { projectColor } from "@/components/charts/touching-bars";
import type { CodeLook } from "../protocol";
import type { CodeCard } from "../use-code";
import { linesFor, wordsOn } from "./look";

/*
 * A project's picture: its own code as an engraving, every word of its main
 * file a stroke, in the colour it has everywhere on this page. In front of it
 * stands what the code makes: the app itself while it runs, or else a still of
 * it in the app's own colours. Running, it comes up into the light.
 */

const STEP = 4.4;
/** What a page is given to lay itself out on before it is made small. */
const PAGE_WIDTH = 820;

export type PictureKind = "page" | "game" | "terminal" | "none";

/** What stands in front of the code. */
export function pictureKind(card: Pick<CodeCard, "about" | "placed" | "projectId">, look: CodeLook | undefined): PictureKind {
  const { about } = card;
  if (!look?.lines.length) return "none";
  if (about?.kind === "Game" || /\bgame\b/i.test(look.title ?? "")) return "game";
  if (!about && look.language === "Python") return "terminal";
  if (!about || about.page !== null || look.ground || look.title) return "page";
  return about.start ? "terminal" : "none";
}

/** Two paths for all of it: the first word of each line, and the rest. */
function strokes(lines: readonly number[][]) {
  let [first, rest] = ["", ""];
  lines.forEach(([start = 0, ...words], row) => {
    const y = Number((row * STEP + 1).toFixed(1));
    let at = start;
    words.forEach((long, index) => {
      // Round ends reach out as far as the stroke is thick.
      const stroke = `M${at + 1} ${y}h${Math.max(0.1, long - 1.6)}`;
      if (index) rest += stroke;
      else first += stroke;
      at += long + 1;
    });
  });
  return { first, rest };
}

export function ProjectPicture({ card, look, tone }: { card: CodeCard; look?: CodeLook; tone: number }) {
  const lines = look?.lines.length ? look.lines : null;
  const drawn = useMemo(() => strokes(lines ?? linesFor(card.artifactId)), [card.artifactId, lines]);
  const { app } = card;
  const shows = app?.state === "running" && app.address && app.framed ? app.address : null;
  const live = app?.state === "running" || app?.state === "window" || app?.state === "starting";
  const kind = live && !look ? "page" : pictureKind(card, look);
  const ground = look?.ground ?? null;
  const style = {
    "--tone": projectColor(tone),
    ...(ground ? { "--app-ground": ground, "--app-words": wordsOn(ground) } : {}),
    ...Object.fromEntries((look?.colors ?? []).map((color, index) => [`--app-${index + 1}`, color])),
  } as CSSProperties;
  return (
    <div className="code-picture" data-live={live || undefined} data-working={card.working || undefined} data-known={lines ? "" : undefined} style={style} aria-hidden>
      <svg className="code-picture-lines" viewBox={`0 0 96 ${36 * STEP}`} preserveAspectRatio="xMinYMin slice">
        <path d={drawn.rest} />
        <path d={drawn.first} data-first="" />
      </svg>
      {card.working ? <span className="code-picture-light" /> : null}
      {kind === "none" ? null : (
        <div className="code-picture-window" data-kind={kind}>
          <span className="code-picture-bar"><i /><i /><i />{app?.port ? <b>:{app.port}</b> : null}</span>
          {shows ? <Small address={shows} /> : <Still kind={kind} title={look?.title ?? card.title} command={card.start ?? card.about?.start ?? null} seed={card.artifactId} />}
        </div>
      )}
    </div>
  );
}

/** The app as it is now, made small. Only while it is in sight, and it can't be pressed or take the keys. */
function Small({ address }: { address: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = box.current!;
    const measure = new ResizeObserver(([entry]) => setSize({ width: entry!.contentRect.width, height: entry!.contentRect.height }));
    const sight = new IntersectionObserver(([entry]) => setSeen(entry!.isIntersecting));
    measure.observe(element);
    sight.observe(element);
    return () => {
      measure.disconnect();
      sight.disconnect();
    };
  }, []);
  const scale = size.width / PAGE_WIDTH;
  return (
    <div ref={box} className="code-picture-live" inert>
      {seen && scale ? <iframe src={address} title="" tabIndex={-1} sandbox="allow-scripts allow-same-origin" allow="local-network-access" style={{ width: PAGE_WIDTH, height: size.height / scale, transform: `scale(${scale})` }} /> : null}
    </div>
  );
}

const CELLS = { across: 14, down: 7 };

/** What it makes, standing still: its name on its own ground, a board, or the line that starts it. */
function Still({ kind, title, command, seed }: { kind: PictureKind; title: string; command: string | null; seed: string }) {
  const cells = useMemo(() => (kind === "game" ? pathOnBoard(seed) : []), [kind, seed]);
  if (kind === "terminal")
    return <div className="code-picture-still" data-kind="terminal"><code>{command}</code><span className="code-picture-cursor" /></div>;
  return (
    <div className="code-picture-still" data-kind={kind}>
      <strong>{title}</strong>
      {kind === "game" ? (
        <svg viewBox={`0 0 ${CELLS.across} ${CELLS.down}`} className="code-picture-board">
          {cells.map(([x, y], index) => <rect key={index} x={x + 0.06} y={y + 0.06} width={0.88} height={0.88} rx={0.2} data-last={index === cells.length - 1 ? "" : undefined} />)}
        </svg>
      ) : <span className="code-picture-words"><i /><i style={{ width: "88%" }} /><i style={{ width: "61%" }} /><b /></span>}
    </div>
  );
}

/** A walk over a small board that never crosses itself, and one thing left to reach. */
export function pathOnBoard(seed: string): Array<[number, number]> {
  const turns = linesFor(seed).flat();
  const walked: Array<[number, number]> = [[2, 5]];
  for (const turn of turns) {
    if (walked.length > 11) break;
    const [x, y] = walked.at(-1)!;
    const ways = ([[1, 0], [0, -1], [1, 0], [0, 1]] as const).map(([dx, dy]) => [x + dx, y + dy] as [number, number]);
    const next = [...ways.slice(turn % 4), ...ways.slice(0, turn % 4)].find(([nx, ny]) => nx < CELLS.across - 1 && ny >= 1 && ny < CELLS.down && !walked.some(([wx, wy]) => wx === nx && wy === ny));
    if (!next) break;
    walked.push(next);
  }
  const [x, y] = walked.at(-1)!;
  return [...walked, [Math.min(CELLS.across - 1, x + 2), y > 3 ? 1 : 6]];
}
