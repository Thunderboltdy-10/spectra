"use client";

import { AnimatePresence, motion } from "framer-motion";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { ProblemState } from "@/components/ui/page-state";
import { loadPdfjs, pdfParts } from "@/lib/pdfjs";
import { useSpectraMotion } from "../motion/motion-level";
import { DockGap, takeKeys, typingInField, viewerOwnsKeys, ViewerDock, ZoomGroup } from "./viewer-dock";
import { createPageQueue, type PageQueue } from "./page-queue";
import { clampZoom, findInPages, MOST_PDF_MATCHES, matchPieces, pageAt, stepZoom, type FoundWord, type PageText } from "./viewer-math";

/*
 * A PDF drawn by Spectra itself (docs/workspace/01-map.md, "PDFs and images"):
 * pdf.js in its worker, loaded the first time a PDF opens. Pages are drawn as
 * they come near the view and let go when they leave it, so a 400-page book
 * costs what a few pages cost. Words can be selected and found; thumbnails
 * show where you are; zoom keeps the spot under the pointer still.
 */

type Pdfjs = Awaited<ReturnType<typeof loadPdfjs>>;
type PdfDocument = Awaited<ReturnType<Pdfjs["getDocument"]>["promise"]>;
type PdfPageProxy = Awaited<ReturnType<PdfDocument["getPage"]>>;
type Size = { width: number; height: number };

const GAP = 16;
const PAD = 24;
const THUMB_WIDTH = 104;
/** "Fit" fills the width, but never past a comfortable reading size. */
const FIT_CAP = 1.5;
const REDRAW_MS = 140;
/** The most one page's drawing holds; past it a deep zoom costs memory and shows nothing more. */
const PAGE_PIXELS = 16_000_000;
/** Read in parts this big where the storage gives parts, so a long file starts at its first pages. */
const PART_BYTES = 512 * 1024;
/** Thumbnails wait for every page near the view. */
const THUMB_RANK = 10_000;

/** The pages already drawn, small: a thumbnail of one costs nothing. */
type Faces = { kept: Map<number, HTMLCanvasElement>; waiting: Map<number, (face: HTMLCanvasElement) => void> };

function keepFace(faces: Faces, index: number, drawn: HTMLCanvasElement) {
  const tell = faces.waiting.get(index);
  if (!tell && faces.kept.has(index)) return;
  const face = document.createElement("canvas");
  face.width = THUMB_WIDTH * 2;
  face.height = Math.max(1, Math.round((drawn.height / Math.max(1, drawn.width)) * face.width));
  const pen = face.getContext("2d");
  if (!pen) return;
  pen.imageSmoothingQuality = "high";
  pen.drawImage(drawn, 0, 0, face.width, face.height);
  faces.kept.set(index, face);
  tell?.(face);
}

export default function PdfView({
  url,
  direct,
  filename,
  onFailed,
}: {
  url: string;
  /** Where the bytes are kept, when the browser may read them there itself; `url` answers when it can't. */
  direct?: Promise<string | null>;
  filename: string;
  onFailed?: () => void;
}) {
  const motionLevel = useSpectraMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "locked" | "failed">("loading");
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [sizes, setSizes] = useState<Size[]>([]);
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [current, setCurrent] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 2]);
  const [railOpen, setRailOpen] = useState<boolean | null>(null);
  const [queue] = useState(createPageQueue);
  const [faces] = useState<Faces>(() => ({ kept: new Map(), waiting: new Map() }));
  const anchorRef = useRef<{ x: number; y: number; page: number; within: number; ratioX: number } | null>(null);

  // Open the file. pdf.js arrives on first use and its worker reads the bytes.
  useEffect(() => {
    let cancelled = false;
    let task: ReturnType<Pdfjs["getDocument"]> | null = null;
    void (async () => {
      try {
        const [pdfjs, kept] = await Promise.all([loadPdfjs(), direct?.catch(() => null)]);
        if (cancelled) return;
        let locked = false;
        const open = (from: string) => {
          const opening = pdfjs.getDocument({ url: from, rangeChunkSize: PART_BYTES, ...pdfParts(pdfjs.version) });
          opening.onPassword = () => {
            locked = true;
            if (!cancelled) setState("locked");
            void opening.destroy();
          };
          task = opening;
          return opening.promise;
        };
        const opened = await (kept
          ? open(kept).catch((error) => {
              if (cancelled || locked) throw error;
              return open(url);
            })
          : open(url));
        if (cancelled) return;
        const first = (await opened.getPage(1)).getViewport({ scale: 1 });
        setSizes(Array.from({ length: opened.numPages }, () => ({ width: first.width, height: first.height })));
        setDoc(opened);
        setState("ready");
      } catch {
        if (cancelled) return;
        setState((now) => (now === "locked" ? now : "failed"));
        onFailed?.();
      }
    })();
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [url, direct, onFailed]);

  // Pages are mostly one size; a page that differs reports its own once drawn.
  const learnSize = useCallback((index: number, size: Size) => {
    setSizes((now) => {
      const known = now[index];
      if (!known || (Math.abs(known.width - size.width) < 0.5 && Math.abs(known.height - size.height) < 0.5)) return now;
      const next = now.slice();
      next[index] = size;
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setBox({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [state]);

  const widest = useMemo(() => sizes.reduce((most, size) => Math.max(most, size.width), 0), [sizes]);
  const fitted = widest > 0 && box.width > 0 ? Math.min(FIT_CAP, (box.width - PAD * 2) / widest) : 1;
  const scale = clampZoom(zoom === "fit" ? fitted : zoom);
  // While the view is being resized or zoomed, what is drawn stretches; it is drawn again once, at the size it comes to rest at.
  const [sharp, setSharp] = useState<number | null>(null);
  const measured = Boolean(doc) && box.width > 0;
  useEffect(() => {
    if (!measured || sharp === scale) return;
    if (sharp === null) return setSharp(scale);
    const timer = window.setTimeout(() => setSharp(scale), REDRAW_MS);
    return () => window.clearTimeout(timer);
  }, [measured, scale, sharp]);
  const settling = sharp !== null && sharp !== scale;
  const showRail = railOpen ?? (box.width >= 760 && sizes.length > 1);

  const layout = useMemo(() => {
    const tops: number[] = [];
    const heights: number[] = [];
    let y = PAD;
    for (const size of sizes) {
      tops.push(y);
      heights.push(size.height * scale);
      y += size.height * scale + GAP;
    }
    return { tops, heights, total: y - GAP + PAD };
  }, [sizes, scale]);

  // Which page is being read, and which pages are near enough to draw.
  const measure = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !layout.tops.length) return;
    const { scrollTop, clientHeight } = scroller;
    setCurrent(pageAt(layout.tops, layout.heights, scrollTop, clientHeight));
    const from = scrollTop - clientHeight;
    const to = scrollTop + clientHeight * 2;
    let first = layout.tops.findIndex((top, index) => top + layout.heights[index]! >= from);
    if (first < 0) first = layout.tops.length - 1;
    let last = first;
    while (last + 1 < layout.tops.length && layout.tops[last + 1]! <= to) last++;
    setRange((now) => (now[0] === first && now[1] === last ? now : [first, last]));
  }, [layout]);

  const reading = useRef(0);
  useEffect(() => void (reading.current = current), [current]);

  // After a zoom, put the spot that was under the pointer back under it.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const anchor = anchorRef.current;
    if (scroller && anchor && layout.tops[anchor.page] !== undefined) {
      scroller.scrollTop = layout.tops[anchor.page]! + anchor.within * layout.heights[anchor.page]! - anchor.y;
      scroller.scrollLeft = anchor.ratioX * scroller.scrollWidth - anchor.x;
    }
    anchorRef.current = null;
    measure();
  }, [layout, measure]);

  const zoomTo = useCallback(
    (next: number | "fit", at?: { x: number; y: number }) => {
      const scroller = scrollerRef.current;
      if (scroller && layout.tops.length) {
        const x = at?.x ?? scroller.clientWidth / 2;
        const y = at?.y ?? scroller.clientHeight / 2;
        const contentY = scroller.scrollTop + y;
        const page = pageAt(layout.tops, layout.heights, contentY, 0);
        const within = (contentY - layout.tops[page]!) / Math.max(1, layout.heights[page]!);
        anchorRef.current = { x, y, page, within, ratioX: (scroller.scrollLeft + x) / Math.max(1, scroller.scrollWidth) };
      }
      setZoom(next === "fit" ? "fit" : clampZoom(next));
    },
    [layout],
  );

  const goTo = useCallback(
    (index: number, smooth = true) => {
      const scroller = scrollerRef.current;
      const top = layout.tops[Math.max(0, Math.min(layout.tops.length - 1, index))];
      if (!scroller || top === undefined) return;
      scroller.scrollTo({ top: top - 12, behavior: smooth && motionLevel.level === "full" ? "smooth" : "auto" });
    },
    [layout, motionLevel.level],
  );

  // Ctrl + wheel (and a trackpad pinch) zooms at the pointer.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let pending = 0;
    let frame = 0;
    let at = { x: 0, y: 0 };
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = scroller.getBoundingClientRect();
      at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      pending += event.deltaY;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const factor = Math.exp(-pending / 300);
        pending = 0;
        zoomTo(scale * factor, at);
      });
    };
    scroller.addEventListener("wheel", wheel, { passive: false });
    return () => {
      scroller.removeEventListener("wheel", wheel);
      cancelAnimationFrame(frame);
    };
  }, [scale, zoomTo]);

  // Finding words: every page's text is read once, the first time someone looks.
  const [finding, setFinding] = useState(false);
  const [term, setTerm] = useState("");
  const [texts, setTexts] = useState<PageText[] | null>(null);
  const [readPages, setReadPages] = useState(0);
  const [active, setActive] = useState(0);
  const findRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!finding || texts || !doc) return;
    let cancelled = false;
    void (async () => {
      const read: PageText[] = [];
      for (let number = 1; number <= doc.numPages && !cancelled; number++) {
        try {
          const content = await (await doc.getPage(number)).getTextContent();
          const items: string[] = [];
          const ends: boolean[] = [];
          for (const item of content.items) {
            if (!("str" in item)) continue;
            items.push(item.str);
            ends.push(item.hasEOL);
          }
          read.push({ items, ends });
        } catch {
          read.push({ items: [], unreadable: true });
        }
        if (number % 8 === 0 || number === doc.numPages) setReadPages(number);
      }
      if (!cancelled) setTexts(read);
    })();
    return () => {
      cancelled = true;
    };
  }, [finding, texts, doc]);

  const matches = useMemo(() => (texts && term.trim() ? findInPages(texts, term) : []), [texts, term]);
  const unreadablePages = useMemo(() => texts?.filter((page) => page.unreadable).length ?? 0, [texts]);
  const hitsByPage = useMemo(() => {
    const map = new Map<number, Array<FoundWord & { index: number }>>();
    matches.forEach((match, index) => map.set(match.page, [...(map.get(match.page) ?? []), { ...match, index }]));
    return map;
  }, [matches]);
  const activeMatch = matches[Math.min(active, matches.length - 1)];

  const step = useCallback(
    (direction: 1 | -1) => {
      if (!matches.length) return;
      setActive((now) => (now + direction + matches.length) % matches.length);
    },
    [matches.length],
  );
  // A match on a page that isn't drawn yet: bring the page first; the page centres the word.
  useEffect(() => {
    if (!activeMatch) return;
    const [first, last] = range;
    if (activeMatch.page < first || activeMatch.page > last) goTo(activeMatch.page, false);
  }, [activeMatch, goTo, range]);

  const openFind = useCallback(() => {
    setFinding(true);
    requestAnimationFrame(() => findRef.current?.select());
  }, []);

  // The viewer's keys, while the viewer is what is in front.
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (!viewerOwnsKeys(rootRef.current)) return;
      const command = event.ctrlKey || event.metaKey;
      if (command && event.key.toLowerCase() === "f") {
        event.preventDefault();
        openFind();
        return;
      }
      if (typingInField(event)) return;
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        zoomTo(stepZoom(scale, 1));
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        zoomTo(stepZoom(scale, -1));
      } else if (event.key === "0" && !event.altKey) {
        event.preventDefault();
        zoomTo("fit");
      } else if (!command && (event.key === "ArrowRight" || event.key === "ArrowLeft") && (scrollerRef.current?.scrollWidth ?? 0) <= (scrollerRef.current?.clientWidth ?? 0) + 1) {
        event.preventDefault();
        goTo(current + (event.key === "ArrowRight" ? 1 : -1));
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [current, goTo, openFind, scale, zoomTo]);

  const findKeys = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setFinding(false);
    }
  };

  if (state === "failed")
    return <ProblemState compact title={`${filename} didn't open here.`} detail="The file may be damaged. Download it to open it in another app." />;
  if (state === "locked")
    return <ProblemState compact title={`${filename} is locked with a password.`} detail="Download it and open it in an app that can unlock it." />;

  const pageCount = sizes.length;
  const readSoFar = finding && !texts && doc ? Math.round((readPages / doc.numPages) * 100) : null;
  return (
    <div ref={rootRef} className="pdf-view" data-pdf-view={state} data-rail={showRail || undefined} data-settling={settling || undefined} tabIndex={-1} onPointerDown={takeKeys}>
      <AnimatePresence initial={false}>
        {showRail && doc ? (
          <motion.nav
            key="rail"
            className="pdf-rail"
            aria-label="Pages"
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: motionLevel.reduced ? 0.06 : 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            {sizes.map((size, index) => (
              <Thumb key={index} doc={doc} queue={queue} faces={faces} index={index} size={size} current={index === current} found={hitsByPage.has(index)} onPick={() => goTo(index)} />
            ))}
          </motion.nav>
        ) : null}
      </AnimatePresence>
      <div ref={scrollerRef} className="pdf-scroller" onScroll={measure} tabIndex={-1}>
        {state === "loading" ? (
          <div className="pdf-column" style={{ paddingBlock: PAD }}>
            {[0, 1].map((index) => (
              <div key={index} data-life-ghost="" className="pdf-page pdf-page-ghost" style={{ width: Math.min(640, Math.max(240, box.width - PAD * 2)), aspectRatio: "1 / 1.414" }} />
            ))}
          </div>
        ) : (
          <div className="pdf-column" style={{ height: layout.total, minWidth: widest * scale + PAD * 2 }}>
            {sizes.map((size, index) => (
              <PdfPage
                key={index}
                doc={doc!}
                index={index}
                top={layout.tops[index]!}
                width={size.width * scale}
                height={size.height * scale}
                scale={sharp}
                queue={queue}
                faces={faces}
                reading={reading}
                near={index >= range[0] && index <= range[1]}
                hits={hitsByPage.get(index)}
                activeHit={activeMatch?.page === index ? matches.indexOf(activeMatch) : -1}
                texts={texts?.[index]}
                onSize={learnSize}
              />
            ))}
          </div>
        )}
      </div>
      <AnimatePresence>
        {finding ? (
          <motion.div
            key="find"
            className="pdf-find"
            role="search"
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98, transition: { duration: 0.12 } }}
            transition={{ duration: motionLevel.reduced ? 0.06 : 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <input
              ref={findRef}
              className="pdf-find-input"
              value={term}
              placeholder="Find in this PDF"
              aria-label="Find in this PDF"
              onChange={(event) => {
                setTerm(event.target.value);
                setActive(0);
              }}
              onKeyDown={findKeys}
              autoFocus
            />
            <span className="pdf-find-count" aria-live="polite" data-none={(term.trim() && texts && !matches.length) || undefined}>
              {!term.trim() || !texts
                ? ""
                : matches.length
                  ? `${matches.indexOf(activeMatch!) + 1} of ${matches.length}${matches.length >= MOST_PDF_MATCHES ? "+" : ""}${unreadablePages ? ` · ${unreadablePages} ${unreadablePages === 1 ? "page" : "pages"} unread` : ""}`
                  : unreadablePages
                    ? `None on the pages read · ${unreadablePages} could not be read`
                    : "None"}
            </span>
            <IconButton icon="chevronUp" label="Previous match" shortcut="Shift+Enter" size="compact" disabled={!matches.length} onClick={() => step(-1)} />
            <IconButton icon="chevronDown" label="Next match" shortcut="Enter" size="compact" disabled={!matches.length} onClick={() => step(1)} />
            <IconButton icon="close" label="Close find" shortcut="Esc" size="compact" onClick={() => setFinding(false)} />
            {readSoFar !== null ? <span className="pdf-find-reading" style={{ transform: `scaleX(${Math.max(0.04, readSoFar / 100)})` }} aria-hidden="true" /> : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
      {state === "ready" ? (
        <ViewerDock label="PDF controls">
          {pageCount > 1 ? (
            <>
              <IconButton icon="sidebar" label={showRail ? "Hide pages" : "Show pages"} size="compact" pressed={showRail} onClick={() => setRailOpen(!showRail)} />
              <DockGap />
              <PageField current={current} count={pageCount} onGo={(index) => goTo(index)} />
              <DockGap />
            </>
          ) : null}
          <ZoomGroup zoom={scale} fitted={zoom === "fit"} onZoom={(direction) => zoomTo(stepZoom(scale, direction))} onFit={() => zoomTo("fit")} />
          <DockGap />
          <IconButton icon="search" label="Find in this PDF" shortcut="Ctrl+F" size="compact" pressed={finding} onClick={() => (finding ? setFinding(false) : openFind())} />
        </ViewerDock>
      ) : null}
    </div>
  );
}

/** "3 / 12", where the number can be typed to jump. */
function PageField({ current, count, onGo }: { current: number; count: number; onGo: (index: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const wanted = Number.parseInt(draft ?? "", 10);
    if (Number.isFinite(wanted)) onGo(Math.min(count, Math.max(1, wanted)) - 1);
    setDraft(null);
  };
  return (
    <label className="pdf-page-field">
      <input
        className="pdf-page-input"
        inputMode="numeric"
        aria-label={`Page ${current + 1} of ${count}. Type a page to go to it`}
        value={draft ?? String(current + 1)}
        style={{ width: `${String(count).length + 1}ch` }}
        onFocus={(event) => {
          setDraft(String(current + 1));
          requestAnimationFrame(() => event.target.select());
        }}
        onChange={(event) => setDraft(event.target.value.replace(/\D/g, ""))}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
            (event.target as HTMLInputElement).blur();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            setDraft(null);
            (event.target as HTMLInputElement).blur();
          }
        }}
      />
      <span className="pdf-page-count" aria-hidden="true">/ {count}</span>
    </label>
  );
}

type PageProps = {
  doc: PdfDocument;
  index: number;
  top: number;
  width: number;
  height: number;
  /** The size it is drawn at; null until the view has been measured. */
  scale: number | null;
  queue: PageQueue;
  faces: Faces;
  /** The page being read: those near it are drawn first. */
  reading: { readonly current: number };
  near: boolean;
  hits?: Array<FoundWord & { index: number }>;
  activeHit: number;
  texts?: PageText;
  onSize: (index: number, size: Size) => void;
};

/** One page: a sheet that develops when it comes near, with its words laid over it to select. */
const PdfPage = memo(function PdfPage({ doc, index, top, width, height, scale, queue, faces, reading, near, hits, activeHit, texts, onSize }: PageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<PdfPageProxy | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [layered, setLayered] = useState(0);
  const textDivs = useRef<HTMLElement[]>([]);
  const centred = useRef(-1);

  // The page itself, while it is near; far away, the drawing and the words are let go.
  useEffect(() => {
    if (!near) return;
    const canvas = canvasRef.current;
    const text = textRef.current;
    let cancelled = false;
    void doc.getPage(index + 1).then((loaded) => {
      if (cancelled) return;
      const natural = loaded.getViewport({ scale: 1 });
      onSize(index, { width: natural.width, height: natural.height });
      setPage(loaded);
    }, () => undefined);
    return () => {
      cancelled = true;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      text?.replaceChildren();
      textDivs.current = [];
      setPage(null);
      setDrawn(false);
    };
  }, [doc, index, near, onSize]);

  // Drawn at the size it is shown at. The first drawing always finishes: stopped by every change of size, it never came.
  const gone = useRef(false);
  useEffect(() => {
    if (!page) return;
    gone.current = false;
    return () => void (gone.current = true);
  }, [page]);
  useEffect(() => {
    if (!page || scale === null) return;
    let cancelled = false;
    let task: ReturnType<PdfPageProxy["render"]> | null = null;
    const first = !(canvasRef.current?.width ?? 0);
    const stopped = () => gone.current || (cancelled && !first);
    const leave = queue.add(() => Math.abs(index - reading.current), async () => {
      const natural = page.getViewport({ scale });
      const ratio = Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(PAGE_PIXELS / Math.max(1, natural.width * natural.height)));
      const viewport = page.getViewport({ scale: scale * ratio });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      try {
        task = page.render({ canvas, viewport });
        await task.promise;
      } catch {
        return; // Cancelled: the page moved away or the size changed again.
      }
      const shown = canvasRef.current;
      if (stopped() || !shown) return;
      shown.width = canvas.width;
      shown.height = canvas.height;
      shown.getContext("2d")?.drawImage(canvas, 0, 0);
      keepFace(faces, index, canvas);
      canvas.width = 0;
      setDrawn(true);
    });
    return () => {
      cancelled = true;
      leave();
      if (stopped()) task?.cancel();
    };
  }, [faces, index, page, queue, reading, scale]);

  // The words, laid once per visit after the drawing, so they never hold it up; the page's scale variable keeps them in place through every zoom.
  useEffect(() => {
    const container = textRef.current;
    if (!page || !drawn || !container) return;
    let cancelled = false;
    let layer: { cancel: () => void } | null = null;
    void (async () => {
      try {
        const [{ TextLayer }, content] = await Promise.all([loadPdfjs(), page.getTextContent()]);
        if (cancelled) return;
        container.replaceChildren();
        const textLayer = new TextLayer({ textContentSource: content, container, viewport: page.getViewport({ scale: 1 }) });
        layer = textLayer;
        await textLayer.render();
        if (cancelled) return;
        textDivs.current = textLayer.textDivs;
        setLayered((now) => now + 1);
      } catch {
        // Cancelled with the page.
      }
    })();
    return () => {
      cancelled = true;
      layer?.cancel();
    };
  }, [drawn, page]);

  // Found words: marks inside the pieces of text they cover; the current one is brought to the middle once.
  useEffect(() => {
    const divs = textDivs.current;
    if (!divs.length || !texts || !hits?.length) return;
    const byItem = new Map<number, Array<{ from: number; to: number; current: boolean }>>();
    for (const hit of hits)
      for (const piece of matchPieces(texts, hit))
        byItem.set(piece.item, [...(byItem.get(piece.item) ?? []), { from: piece.from, to: piece.to, current: hit.index === activeHit }]);
    let currentMark: HTMLElement | null = null;
    const marked: HTMLElement[] = [];
    for (const [item, ranges] of byItem) {
      const div = divs[item];
      const words = texts.items[item];
      if (!div || words === undefined) continue;
      const parts: Node[] = [];
      let at = 0;
      for (const range of ranges.sort((a, b) => a.from - b.from)) {
        if (range.from > at) parts.push(document.createTextNode(words.slice(at, range.from)));
        const mark = document.createElement("mark");
        mark.className = "pdf-hit";
        mark.textContent = words.slice(range.from, range.to);
        if (range.current) {
          mark.dataset.current = "";
          currentMark ??= mark;
        }
        parts.push(mark);
        at = range.to;
      }
      if (at < words.length) parts.push(document.createTextNode(words.slice(at)));
      div.replaceChildren(...parts);
      marked.push(div);
    }
    if (currentMark && centred.current !== activeHit) {
      centred.current = activeHit;
      centreIn(currentMark);
    }
    return () => {
      for (const div of marked) div.textContent = div.textContent ?? "";
    };
  }, [hits, activeHit, texts, layered]);

  return (
    <div
      className="pdf-page"
      data-page={index + 1}
      data-drawn={drawn || undefined}
      style={{ top, width, height, ["--total-scale-factor" as string]: scale ?? 1 }}
      aria-label={`Page ${index + 1}`}
      role="group"
    >
      <canvas ref={canvasRef} className="pdf-canvas" aria-hidden="true" />
      <div ref={textRef} className="pdf-text textLayer" />
    </div>
  );
});

/** Scrolls the nearest scrolling box (only that one) so the element sits in its middle. */
function centreIn(element: HTMLElement) {
  const scroller = element.closest<HTMLElement>(".pdf-scroller, .pdf-rail");
  if (!scroller) return;
  const box = scroller.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  scroller.scrollTop += rect.top - box.top - (box.height - rect.height) / 2;
  if (rect.left < box.left || rect.right > box.right) scroller.scrollLeft += rect.left - box.left - (box.width - rect.width) / 2;
}

/** A small page in the rail: taken from the page when that has been drawn, else drawn once, after the pages in view. */
const Thumb = memo(function Thumb({ doc, queue, faces, index, size, current, found, onPick }: { doc: PdfDocument; queue: PageQueue; faces: Faces; index: number; size: Size; current: boolean; found: boolean; onPick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const height = (size.height / size.width) * THUMB_WIDTH;

  useEffect(() => {
    const element = ref.current;
    if (!element || seen) return;
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setSeen(true), { root: element.parentElement, rootMargin: "400px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);

  useEffect(() => {
    if (!seen) return;
    let cancelled = false;
    let task: ReturnType<PdfPageProxy["render"]> | null = null;
    const take = (face: HTMLCanvasElement) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = face.width;
      canvas.height = face.height;
      canvas.getContext("2d")?.drawImage(face, 0, 0);
      setDrawn(true);
    };
    const kept = faces.kept.get(index);
    if (kept) return take(kept);
    const leave = queue.add(() => THUMB_RANK + index, async () => {
      try {
        const page = await doc.getPage(index + 1);
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: (THUMB_WIDTH / page.getViewport({ scale: 1 }).width) * ratio });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        task = page.render({ canvas, viewport });
        await task.promise;
        if (!cancelled) setDrawn(true);
      } catch {
        // Cancelled when the viewer closed.
      }
    });
    faces.waiting.set(index, (face) => {
      leave();
      if (!task) take(face);
    });
    return () => {
      cancelled = true;
      faces.waiting.delete(index);
      leave();
      task?.cancel();
    };
  }, [doc, faces, index, queue, seen]);

  // The current page's thumbnail stays in sight as the pages scroll.
  useEffect(() => {
    const element = ref.current;
    const rail = element?.parentElement;
    if (!current || !element || !rail) return;
    const above = element.offsetTop - rail.scrollTop;
    if (above < 8 || above + element.offsetHeight > rail.clientHeight - 8)
      rail.scrollTo({ top: element.offsetTop - rail.clientHeight / 2 + element.offsetHeight / 2 });
  }, [current]);

  return (
    <button ref={ref} type="button" className="pdf-thumb" data-current={current || undefined} data-found={found || undefined} aria-label={`Page ${index + 1}`} aria-current={current ? "page" : undefined} onClick={onPick}>
      <span className="pdf-thumb-sheet" data-drawn={drawn || undefined} style={{ width: THUMB_WIDTH, height }}>
        <canvas ref={canvasRef} aria-hidden="true" />
      </span>
      <span className="pdf-thumb-number">{index + 1}</span>
    </button>
  );
});
