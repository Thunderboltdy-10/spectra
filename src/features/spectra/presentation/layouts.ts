import type { CommandControlOption } from "../commands/types";
import { contrastRatio, estimateTextHeight, estimateTextOverflow } from "./audit";
import {
  createPresentationObject,
  normalizePresentationContent,
  presentationObjectText,
  withPresentationObjectText,
  SHAPE_EDGE,
  type PresentationContent,
  type PresentationObject,
  type PresentationObjectType,
  type PresentationSlide,
} from "./model";

export const PRESENTATION_LAYOUT_OPTIONS = [
  { value: "title-content", label: "Title and content" },
  { value: "title-only", label: "Title only" },
  { value: "two-column", label: "Two columns" },
  { value: "title-visual-text", label: "Title, visual and text" },
  { value: "visual-story", label: "Visual story" },
  { value: "three-ideas", label: "Three ideas" },
  { value: "statement", label: "Statement" },
  { value: "full-bleed", label: "Full bleed" },
  { value: "blank", label: "Blank" },
] as const satisfies readonly CommandControlOption[];

export const PRESENTATION_LAYOUT_IDS = PRESENTATION_LAYOUT_OPTIONS.map(
  (option) => option.value,
);

export type PresentationLayoutId =
  (typeof PRESENTATION_LAYOUT_OPTIONS)[number]["value"];

export function isPresentationLayoutId(
  value: unknown,
): value is PresentationLayoutId {
  return PRESENTATION_LAYOUT_IDS.includes(value as PresentationLayoutId);
}

type LayoutMode = "preserve" | "generated";

type ApplyPresentationLayoutOptions = {
  createMissing?: boolean;
  mode?: LayoutMode;
};

const VISUAL_TYPES = new Set<PresentationObjectType>([
  "image",
  "video",
  "chart",
  "shape",
  "embed",
]);

const NEEDS_ALT_TEXT = new Set<PresentationObjectType>([
  "image",
  "video",
  "chart",
  "table",
  "embed",
]);

/** Slide colours are the deck's own data, not the app's theme. */
const PAPER = "#ffffff";

/** A generated deck starts as a page does: black ink on white, colour left to the theme. */
const GENERATED_THEME = {
  background: PAPER,
  heading: "#000000",
  body: "#000000",
} as const;

function canvasHeight(deck: PresentationContent) {
  return deck.settings?.aspectRatio === "4:3" ? 750 : 562.5;
}

function numericStyle(
  object: PresentationObject,
  key: string,
  fallback: number,
) {
  const value = object.style?.[key];
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function generatedFontBounds(role: "title" | "body") {
  return role === "title"
    ? { minimum: 30, maximum: 48 }
    : { minimum: 20, maximum: 26 };
}

function fittedFontSize(object: PresentationObject, role: "title" | "body") {
  const { minimum, maximum } = generatedFontBounds(role);
  const text = presentationObjectText(object).trim();
  if (!text) return maximum;
  let low = minimum;
  let high = maximum;
  let best = minimum;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    object.style = { ...object.style, fontSize: mid };
    // A text box keeps a little inner room, and the check on screen counts it.
    if (estimateTextHeight(object) > object.height - 8) high = mid - 1;
    else {
      best = mid;
      low = mid + 1;
    }
  }
  return best;
}

function applyGeneratedTextStyle(
  deck: PresentationContent,
  object: PresentationObject,
  role: "title" | "body",
  align?: "left" | "center" | "right",
) {
  const authoredSize = numericStyle(object, "fontSize", 0);
  const tokens = deck.theme.tokens ?? {};
  const color =
    (role === "title" ? tokens.heading : tokens.body) ??
    (role === "title" ? GENERATED_THEME.heading : GENERATED_THEME.body);
  // Contrast is ink against the slide, not an authored fill that can match
  // the text. Generated decks own this pairing.
  const { fill: _fill, ...style } = object.style ?? {};
  const paper = tokens.background ?? GENERATED_THEME.background;
  object.style = {
    ...style,
    color,
    // A card is a shape of its own on the slide, edged in the deck's colour; a text box only notes what it sits on.
    ...(object.type === "shape"
      ? { fill: paper, ...(style.stroke === SHAPE_EDGE && tokens.accent ? { stroke: tokens.accent } : {}) }
      : { behind: paper }),
    fontWeight:
      role === "title"
        ? Math.max(650, numericStyle(object, "fontWeight", 700))
        : numericStyle(object, "fontWeight", 420),
    lineHeight: role === "title" ? 0.9 : 1.02,
    align: align ?? object.style?.align ?? "left",
  };
  object.style.fontSize =
    authoredSize > 0 ? authoredSize : fittedFontSize(object, role);
}

function firstVisibleText(slide: PresentationSlide) {
  return slide.objects.find(
    (object) => object.type === "text" && !object.hidden,
  );
}

function visibleObjects(slide: PresentationSlide) {
  return slide.objects.filter((object) => !object.hidden);
}

function createObject(slide: PresentationSlide, type: PresentationObjectType) {
  const object = createPresentationObject(type, slide.objects.length + 1);
  slide.objects.push(object);
  return object;
}

function ensureTitle(slide: PresentationSlide, createMissing: boolean) {
  const existing = firstVisibleText(slide);
  if (existing || !createMissing) return existing;
  return createObject(slide, "text");
}

function ensureSupportingText(
  slide: PresentationSlide,
  title: PresentationObject,
  createMissing: boolean,
) {
  const bodies = visibleObjects(slide).filter(
    (object) => object.type === "text" && object.id !== title.id,
  );
  if (bodies.length || !createMissing) return bodies;
  const body = withPresentationObjectText(
    createObject(slide, "text"),
    "Add the supporting idea",
  );
  slide.objects[slide.objects.length - 1] = body;
  return [body];
}

function ensureVisual(
  slide: PresentationSlide,
  title: PresentationObject,
  createMissing: boolean,
) {
  const existing = visibleObjects(slide).find(
    (object) => object.id !== title.id && VISUAL_TYPES.has(object.type),
  );
  if (existing || !createMissing) return existing;
  const visual = createObject(slide, "shape");
  visual.content = { shape: "rounded-rectangle", text: "Add a visual" };
  return visual;
}

function finalizeReadingOrder(slide: PresentationSlide) {
  const visible = visibleObjects(slide)
    .slice()
    .sort((left, right) => left.y - right.y || left.x - right.x);
  visible.forEach((object, index) => {
    object.readingOrder = index;
  });
  slide.accessibility = {
    ...slide.accessibility,
    readingOrder: visible.map((object) => object.id),
  };
}

/**
 * Preserve a complete authored reading order, and derive a deterministic one
 * from visible object placement when a generated or partially edited slide
 * omits it. AI writes use this at the persistence boundary so verification
 * sees the same accessible order the editor can infer from the canvas.
 */
export function ensurePresentationReadingOrders(deck: PresentationContent) {
  for (const slide of deck.slides) {
    const visible = visibleObjects(slide);
    const ids = visible.map((object) => object.id);
    const declared = slide.accessibility?.readingOrder ?? [];
    const complete =
      declared.length === ids.length &&
      new Set(declared).size === ids.length &&
      ids.every((id) => declared.includes(id));
    if (!complete) finalizeReadingOrder(slide);
  }
  return deck;
}

export function applyPresentationLayout(
  deck: PresentationContent,
  slideIndex: number,
  layoutId: PresentationLayoutId,
  options: ApplyPresentationLayoutOptions = {},
) {
  const slide = deck.slides[slideIndex];
  if (!slide) return deck;
  const createMissing = options.createMissing === true;
  const mode = options.mode ?? "preserve";
  const height = canvasHeight(deck);
  slide.layoutId = layoutId;
  // Blank stays empty. Other layouts may still create the missing title when
  // `createMissing` is set — otherwise an empty starter slide could never
  // become a title slide during New Presentation / apply-layout.
  if (layoutId === "blank") return deck;
  if (!slide.objects.length && !createMissing) return deck;

  const title = ensureTitle(slide, createMissing);
  if (!title) return deck;

  const remaining = () =>
    visibleObjects(slide).filter((object) => object.id !== title.id);

  if (layoutId === "title-only") {
    Object.assign(title, {
      x: 90,
      y: height * 0.33,
      width: 820,
      height: height * 0.22,
    });
    if (mode === "generated") applyGeneratedTextStyle(deck, title, "title");
    finalizeReadingOrder(slide);
    return deck;
  }

  if (layoutId === "statement") {
    Object.assign(title, {
      x: 110,
      y: height * 0.25,
      width: 780,
      height: height * 0.5,
      style: {
        ...title.style,
        fontSize:
          mode === "generated" && numericStyle(title, "fontSize", 0) > 0
            ? numericStyle(title, "fontSize", 58)
            : 58,
        fontWeight: 720,
        align: "center",
      },
    });
    if (mode === "generated")
      applyGeneratedTextStyle(deck, title, "title", "center");
    finalizeReadingOrder(slide);
    return deck;
  }

  if (layoutId === "full-bleed") {
    const hero =
      visibleObjects(slide).find((object) =>
        ["image", "video", "shape"].includes(object.type),
      ) ?? visibleObjects(slide)[0];
    if (hero) Object.assign(hero, { x: 0, y: 0, width: 1_000, height });
    if (title.id !== hero?.id) {
      Object.assign(title, {
        x: 70,
        y: height * 0.68,
        width: 860,
        height: height * 0.18,
      });
      if (mode === "generated") applyGeneratedTextStyle(deck, title, "title");
    }
    finalizeReadingOrder(slide);
    return deck;
  }

  if (layoutId === "title-visual-text" || layoutId === "visual-story") {
    const visual = ensureVisual(slide, title, createMissing);
    const bodies = ensureSupportingText(slide, title, createMissing);
    if (layoutId === "title-visual-text") {
      Object.assign(title, { x: 70, y: 45, width: 860, height: 90 });
      if (visual)
        Object.assign(visual, {
          x: 70,
          y: 165,
          width: 500,
          height: height - 215,
        });
      const bodyGap = 16;
      const bodyHeight = Math.max(
        40,
        (height - 215 - bodyGap * Math.max(0, bodies.length - 1)) /
          Math.max(1, bodies.length),
      );
      bodies.forEach((body, index) =>
        Object.assign(body, {
          x: 610,
          y: 165 + index * (bodyHeight + bodyGap),
          width: 320,
          height: bodyHeight,
        }),
      );
    } else {
      if (visual) Object.assign(visual, { x: 0, y: 0, width: 570, height });
      Object.assign(title, { x: 620, y: 100, width: 320, height: 145 });
      const bodyGap = 14;
      const bodyHeight = Math.max(
        40,
        (height - 320 - bodyGap * Math.max(0, bodies.length - 1)) /
          Math.max(1, bodies.length),
      );
      bodies.forEach((body, index) =>
        Object.assign(body, {
          x: 620,
          y: 270 + index * (bodyHeight + bodyGap),
          width: 310,
          height: bodyHeight,
        }),
      );
    }
    if (mode === "generated") {
      applyGeneratedTextStyle(deck, title, "title");
      bodies.forEach((body) => applyGeneratedTextStyle(deck, body, "body"));
    }
    finalizeReadingOrder(slide);
    return deck;
  }

  if (layoutId === "three-ideas") {
    Object.assign(title, { x: 70, y: 45, width: 860, height: 90 });
    const cards = remaining().filter((object) => object.type !== "group");
    while (cards.length < 3 && createMissing) {
      const card = createObject(slide, "shape");
      card.content = {
        shape: "rounded-rectangle",
        text: `Key idea ${cards.length + 1}`,
      };
      cards.push(card);
    }
    cards.slice(0, 3).forEach((card, index) =>
      Object.assign(card, {
        x: 70 + index * 300,
        y: 175,
        width: 260,
        height: height - 235,
      }),
    );
    if (mode === "generated") {
      applyGeneratedTextStyle(deck, title, "title");
      cards.slice(0, 3).forEach((card) =>
        applyGeneratedTextStyle(deck, card, "body"),
      );
    }
    finalizeReadingOrder(slide);
    return deck;
  }

  Object.assign(title, { x: 70, y: 52, width: 860, height: 92 });
  remaining().forEach((object, index) => {
    if (layoutId === "two-column") {
      const column = index % 2;
      const row = Math.floor(index / 2);
      Object.assign(object, {
        x: column ? 525 : 70,
        y: Math.min(height - 40, 175 + row * 170),
        width: 405,
        height: Math.max(40, Math.min(145, height - 190 - row * 170)),
      });
    } else {
      Object.assign(object, {
        x: 90,
        y: Math.min(height - 40, 175 + index * 155),
        width: 820,
        height: Math.max(40, Math.min(130, height - 190 - index * 155)),
      });
    }
    if (mode === "generated" && object.type === "text")
      applyGeneratedTextStyle(deck, object, "body");
  });
  if (mode === "generated") applyGeneratedTextStyle(deck, title, "title");
  finalizeReadingOrder(slide);
  return deck;
}

function inferredLayout(slide: PresentationSlide, slideIndex: number) {
  if (isPresentationLayoutId(slide.layoutId)) return slide.layoutId;
  const visible = visibleObjects(slide);
  const visuals = visible.filter((object) => VISUAL_TYPES.has(object.type));
  const texts = visible.filter((object) => object.type === "text");
  if (slideIndex === 0 && visible.length === 1) return "statement";
  if (visuals.length && texts.length >= 2) return "title-visual-text";
  if (visible.length === 4) return "three-ideas";
  if (visible.length >= 3) return "two-column";
  return "title-content";
}

const GENERIC_COPY =
  /^(?:slide \d+|title|subtitle|add a clear idea|add the supporting idea|add a visual|new slide|key idea \d+|visual)$/i;

function shortIdea(value: string, fallback: string, limit = 8) {
  const words = value
    .replace(/[.:;!?].*$/, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, limit);
  return words.length ? words.join(" ") : fallback;
}

function collectSlideCopy(slide: PresentationSlide) {
  const blobs = [
    slide.title,
    ...slide.objects.map((object) => presentationObjectText(object)),
    slide.speakerNotes ?? "",
  ]
    .map((value) => value.trim())
    .filter((value) => value && !GENERIC_COPY.test(value));
  const unique: string[] = [];
  for (const blob of blobs) {
    const key = blob.toLocaleLowerCase();
    if (unique.some((entry) => entry.toLocaleLowerCase() === key)) continue;
    unique.push(blob);
  }
  return unique;
}

function writeCopy(object: PresentationObject, value: string) {
  Object.assign(object, withPresentationObjectText(object, value));
}

function hydrateGeneratedRoles(
  slide: PresentationSlide,
  layoutId: PresentationLayoutId,
  authoredTitle: boolean,
) {
  const authoredObjects = new Set(slide.objects.map((object) => object.id));
  const needsCopy = (object: PresentationObject) =>
    !authoredObjects.has(object.id) &&
    GENERIC_COPY.test(presentationObjectText(object).trim());
  const copy = collectSlideCopy(slide);
  const heading = copy[0] || slide.title.trim() || "Key idea";
  if (!authoredTitle) slide.title = heading;
  const title = ensureTitle(slide, true);
  if (title && needsCopy(title)) writeCopy(title, heading);
  if (!title) return;

  const extras = copy.filter(
    (value) => value.toLocaleLowerCase() !== heading.toLocaleLowerCase(),
  );
  const supporting = extras.length ? extras : [shortIdea(heading, heading, 6)];

  if (layoutId === "title-content" || layoutId === "two-column") {
    const needed = layoutId === "two-column" ? 2 : 1;
    const bodies = [...ensureSupportingText(slide, title, true)];
    while (bodies.length < needed) {
      const body = createObject(slide, "text");
      writeCopy(
        body,
        shortIdea(
          supporting[bodies.length] ?? supporting[0] ?? heading,
          heading,
          12,
        ),
      );
      bodies.push(body);
    }
    bodies.slice(0, needed).forEach((body, index) => {
      const source = supporting[index] ?? supporting[0] ?? heading;
      if (needsCopy(body))
        writeCopy(body, shortIdea(source, source, 12));
    });
  }

  if (layoutId === "three-ideas") {
    const cards = visibleObjects(slide).filter(
      (object) => object.id !== title.id && object.type !== "group",
    );
    while (cards.length < 3) {
      const card = createObject(slide, "shape");
      card.content = {
        shape: "rounded-rectangle",
        text: shortIdea(
          supporting[cards.length] ?? heading,
          `Idea ${cards.length + 1}`,
          8,
        ),
      };
      cards.push(card);
    }
    cards.slice(0, 3).forEach((card, index) => {
      const source = supporting[index] ?? heading;
      if (needsCopy(card))
        writeCopy(card, shortIdea(source, source, 8));
    });
  }

  if (
    layoutId === "title-visual-text" ||
    layoutId === "visual-story" ||
    layoutId === "full-bleed"
  ) {
    const visual = ensureVisual(slide, title, true);
    if (visual && needsCopy(visual))
      writeCopy(visual, shortIdea(heading, "Visual", 5));
    const bodies = ensureSupportingText(slide, title, true);
    bodies.forEach((body, index) => {
      const source = supporting[index] ?? supporting[0] ?? heading;
      if (needsCopy(body))
        writeCopy(body, shortIdea(source, source, 12));
    });
  }
}

/** How tall a table stands at a size: each row as tall as its longest wrapped cell. */
function tableHeight(object: PresentationObject, size: number) {
  const rows = (object.content as { rows?: unknown[][] } | undefined)?.rows ?? [];
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const charsPerLine = Math.max(4, Math.floor((object.width / columns - size * 1.2) / (size * 0.52)));
  return rows.reduce<number>((total, row) => {
    const lines = Math.max(1, ...row.map((cell) => Math.ceil(String((cell as { text?: unknown } | null)?.text ?? cell ?? "").length / charsPerLine)));
    return total + lines * size * 1.25 + size * 0.7;
  }, 0);
}

/** A table given a new frame sets again from its full size, so a tight earlier layout doesn't stay small. */
export function fitTableToFrame(object: PresentationObject) {
  let size = 21;
  while (size > 12 && tableHeight(object, size) > object.height) size -= 1;
  object.style = { ...object.style, fontSize: size };
}

/** A table starts under the words above it, stays on the slide, and its type comes down when it must. */
function fitTable(object: PresentationObject, wordsEnd: number, slideHeight: number) {
  object.y = Math.max(object.y, wordsEnd + 12);
  const room = Math.max(40, slideHeight - object.y - 16);
  // From the full size each time: an earlier, tighter layout doesn't keep it small.
  let size = 21;
  while (size > 12 && tableHeight(object, size) > room) size -= 1;
  object.style = { ...object.style, fontSize: size };
  object.height = Math.min(room, Math.max(object.height, tableHeight(object, size)));
}

export function fitGeneratedSlide(
  deck: PresentationContent,
  slide: PresentationSlide,
  authoredHeights: ReadonlySet<string>,
) {
  const height = canvasHeight(deck);
  const title = firstVisibleText(slide);
  visibleObjects(slide).forEach((object) => {
    const role = title && object.id === title.id ? "title" : "body";
    if (
      object.type === "text" ||
      (object.type === "shape" && presentationObjectText(object).trim())
    )
      applyGeneratedTextStyle(
        deck,
        object,
        role,
        object.style?.align === "center" ? "center" : undefined,
      );
    else if (object.type === "chart" || object.type === "table") {
      // Native chart/table renderers own label layout. Supply a default only
      // when absent; a positive authored size is an intentional design choice.
      if (object.style?.fontSize == null)
        object.style = { ...object.style, fontSize: 21 };
    }
    const room = Math.max(40, height - object.y - 16);
    while (
      !authoredHeights.has(object.id) &&
      estimateTextOverflow(object) &&
      object.height < room
    )
      object.height = Math.min(room, object.height + 16);
    if (NEEDS_ALT_TEXT.has(object.type) && !object.altText?.trim())
      object.altText = `${object.type} on ${slide.title || "this slide"}`;
  });
  for (const table of visibleObjects(slide).filter((object) => object.type === "table")) {
    // Only words directly above it: a column beside it leaves it where it is.
    const above = visibleObjects(slide).filter(
      (object) => object.type === "text" && object.y < table.y && object.x < table.x + table.width && table.x < object.x + object.width,
    );
    fitTable(table, Math.max(0, ...above.map((object) => object.y + Math.min(object.height, estimateTextHeight(object) + 8))), height);
  }
}

function ensureGeneratedTheme(deck: PresentationContent) {
  const tokens = { ...(deck.theme.tokens ?? {}) };
  const background = tokens.background || GENERATED_THEME.background;
  const heading = tokens.heading || GENERATED_THEME.heading;
  const body = tokens.body || GENERATED_THEME.body;
  const headingRatio = contrastRatio(heading, background) ?? 0;
  const bodyRatio = contrastRatio(body, background) ?? 0;
  deck.theme.tokens = {
    ...tokens,
    background:
      headingRatio >= 3 && bodyRatio >= 4.5
        ? background
        : GENERATED_THEME.background,
    heading: headingRatio >= 3 ? heading : GENERATED_THEME.heading,
    body: bodyRatio >= 4.5 ? body : GENERATED_THEME.body,
  };
}

function objectRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === "object" && !Array.isArray(entry),
      )
    : [];
}

/**
 * The AI authors semantic objects and a layout intent. This realizes that
 * intent through the same geometry the studio uses, then returns canonical
 * content for storage and verification.
 */
export function realizeGeneratedPresentation(value: unknown) {
  const geometry = new Map<
    string,
    Partial<Pick<PresentationObject, "x" | "y" | "width" | "height">>
  >();
  const deck = normalizePresentationContent(value, {
    onObjectNormalized(object, raw) {
      const fields: Partial<
        Pick<PresentationObject, "x" | "y" | "width" | "height">
      > = {};
      for (const key of ["x", "y", "width", "height"] as const) {
        const rawValue = raw[key];
        if (
          typeof rawValue === "number" &&
          Number.isFinite(rawValue) &&
          (key === "x" || key === "y" || rawValue > 0)
        )
          fields[key] = object[key];
      }
      geometry.set(object.id, fields);
    },
  });
  ensureGeneratedTheme(deck);
  const rawSlides = objectRecords(
    value && typeof value === "object" && "slides" in value
      ? value.slides
      : undefined,
  );
  const authoredHeights = new Set(
    [...geometry]
      .filter(([, fields]) => fields.height !== undefined)
      .map(([id]) => id),
  );
  deck.slides.forEach((slide, slideIndex) => {
    // Keep authored frame fields after applying defaults for sparse input.
    // Values come from the canonical normalizer so its canvas bounds remain.
    const layoutId = inferredLayout(slide, slideIndex);
    if (layoutId !== "blank")
      hydrateGeneratedRoles(
        slide,
        layoutId,
        typeof rawSlides[slideIndex]?.title === "string",
      );
    applyPresentationLayout(deck, slideIndex, layoutId, {
      createMissing: true,
      mode: "generated",
    });
    slide.objects.forEach((object) => {
      const authored = geometry.get(object.id) ?? {};
      Object.assign(object, authored);
      // A supplied position or size can make the complementary layout default
      // too large. Fit only unspecified fields back inside the canvas.
      if (authored.width === undefined)
        object.width = Math.min(object.width, 1_000 - object.x);
      if (authored.height === undefined)
        object.height = Math.min(object.height, canvasHeight(deck) - object.y);
      if (authored.x === undefined)
        object.x = Math.min(object.x, 1_000 - object.width);
      if (authored.y === undefined)
        object.y = Math.min(object.y, canvasHeight(deck) - object.height);
    });
    fitGeneratedSlide(deck, slide, authoredHeights);
    // Preserve authored objects and derive complete reading order. Overflow
    // remains visible to the quality gate for a deliberate authoring repair.
    finalizeReadingOrder(slide);
  });
  return deck;
}

export function presentationLayoutRoleIssues(slide: PresentationSlide) {
  if (!isPresentationLayoutId(slide.layoutId))
    return ["Choose one supported layout intent for the slide."];
  if (slide.layoutId === "blank") return [];
  const visible = visibleObjects(slide);
  const texts = visible.filter((object) => object.type === "text");
  const visuals = visible.filter((object) => VISUAL_TYPES.has(object.type));
  const issues: string[] = [];
  if (texts.length === 0) issues.push("Add a readable title object.");
  if (
    (slide.layoutId === "title-visual-text" ||
      slide.layoutId === "visual-story" ||
      slide.layoutId === "full-bleed") &&
    visuals.length === 0
  )
    issues.push("Add an editable visual object for this layout.");
  if (slide.layoutId === "three-ideas" && visible.length < 4)
    issues.push("Provide a title and three complete ideas.");
  if (slide.layoutId === "two-column" && visible.length < 3)
    issues.push("Provide a title and content for both columns.");
  if (slide.layoutId === "title-content" && visible.length < 2)
    issues.push("Provide a title and supporting content.");
  return issues;
}
