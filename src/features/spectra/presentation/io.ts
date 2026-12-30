import { diagramCode, diagramPicture } from "./diagram-image";
import { strFromU8, strToU8, zipSync } from "fflate";
import { OFFICE_ARCHIVE_LIMITS, readBoundedArchive } from "../../../../shared/parser-limits";
import {
  nativePresentationParagraph,
  normalizePresentationContent,
  normalizePresentationHyperlink,
  presentationObjectParagraphs,
  presentationObjectText,
  type PresentationChartContent,
  type PresentationContent,
  type PresentationObject,
  type PresentationSlide,
} from "./model";
import type { XmlElement } from "@ariadng/office/xml";
import type { SpectraArtifactAsset } from "../data/api";
import { requestSpectra } from "../data/request";
import type { DocumentChart } from "../lenses/document-chart";
import { latexToEquation } from "../lenses/equation-interchange";
import { CHART_COLORS } from "../sheets/chart-colors";
import { normalizeNativeFontFamily, standInFont } from "../office-fonts";
import { lineLook } from "./lines";
import { PRESENTATION_SHAPE_PRESETS, PRESENTATION_SHAPES_WITHOUT_EDGE } from "./shapes";

export type PresentationFidelityEntry = {
  scope: string;
  level: "exact" | "adapted" | "unsupported";
  message: string;
};

export type PresentationImportedMedia = {
  archivePath: string;
  name: string;
  mediaType: string;
  bytes: Uint8Array;
};

export type PresentationImportResult = {
  format: "pptx" | "odp";
  content: PresentationContent;
  fidelityReport: PresentationFidelityEntry[];
  unsupportedFeatures: string[];
  media: PresentationImportedMedia[];
};

const MAX_ARCHIVE_FILES = 5_000;
const MAX_ARCHIVE_BYTES = 240_000_000;

function arrayBuffer(bytes: Uint8Array) {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

function parseXml(bytes: Uint8Array, label: string) {
  const source = strFromU8(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(source))
    throw new Error(`${label} contains unsafe XML declarations.`);
  const document = new DOMParser().parseFromString(source, "application/xml");
  if (document.getElementsByTagName("parsererror").length)
    throw new Error(`${label} is not valid XML.`);
  return document;
}

async function archiveFrom(buffer: ArrayBuffer) {
  const checked = await readBoundedArchive(new Uint8Array(buffer), OFFICE_ARCHIVE_LIMITS);
  const files = Object.fromEntries(
    Object.entries(checked.entries).filter(([name]) => !name.endsWith("/")),
  );
  const entries = Object.entries(files);
  if (entries.length > MAX_ARCHIVE_FILES)
    throw new Error("The presentation archive contains too many files.");
  const bytes = entries.reduce(
    (total, [, value]) => total + value.byteLength,
    0,
  );
  if (bytes > MAX_ARCHIVE_BYTES)
    throw new Error("The expanded presentation exceeds the safe import limit.");
  return files;
}

function archivePath(base: string, target: string) {
  const directory = base.split("/").slice(0, -1);
  const parts = target.replaceAll("\\", "/").split("/");
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") directory.pop();
    else directory.push(part);
  }
  return directory.join("/");
}

function relationshipMap(files: Record<string, Uint8Array>, ownerPath: string) {
  const name = ownerPath.split("/").at(-1)!;
  const relationshipPath = `${ownerPath.split("/").slice(0, -1).join("/")}/_rels/${name}.rels`;
  const bytes = files[relationshipPath];
  const relationships = new Map<
    string,
    { path: string; type: string; external: boolean }
  >();
  if (!bytes) return relationships;
  const document = parseXml(bytes, relationshipPath);
  for (const node of Array.from(
    document.getElementsByTagName("Relationship"),
  )) {
    const id = node.getAttribute("Id");
    const target = node.getAttribute("Target");
    if (!id || !target) continue;
    relationships.set(id, {
      path: archivePath(ownerPath, target),
      type: node.getAttribute("Type") ?? "",
      external: node.getAttribute("TargetMode") === "External",
    });
  }
  return relationships;
}

function elements(parent: ParentNode, name: string) {
  return Array.from((parent as Document | Element).getElementsByTagName(name));
}

function numberAttribute(
  element: Element | undefined,
  name: string,
  fallback: number,
) {
  const value = Number(element?.getAttribute(name));
  return Number.isFinite(value) ? value : fallback;
}

function slideText(element: Element) {
  const paragraphs = elements(element, "a:p").map((paragraph) =>
    elements(paragraph, "a:t")
      .map((text) => text.textContent ?? "")
      .join(""),
  );
  return paragraphs.filter(Boolean).join("\n");
}

function pptxSlidePathsInPresentationOrder(
  files: Record<string, Uint8Array>,
  presentation: Document,
) {
  const available = Object.keys(files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
    .sort((left, right) => {
      const a = Number(/slide(\d+)/i.exec(left)?.[1]);
      const b = Number(/slide(\d+)/i.exec(right)?.[1]);
      return a - b;
    });
  const availableSet = new Set(available);
  const relationships = relationshipMap(files, "ppt/presentation.xml");
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const slideId of elements(presentation, "p:sldId")) {
    const relationshipId = slideId.getAttribute("r:id");
    const path = relationshipId
      ? relationships.get(relationshipId)?.path
      : undefined;
    if (path && availableSet.has(path) && !seen.has(path)) {
      ordered.push(path);
      seen.add(path);
    }
  }
  return [
    ...ordered,
    ...available.filter((path) => !seen.has(path)),
  ];
}

function sceneBounds(
  element: Element,
  slideWidth: number,
  slideHeight: number,
  canvasHeight: number,
) {
  const transform = elements(element, "a:xfrm")[0];
  const offset = transform ? elements(transform, "a:off")[0] : undefined;
  const extent = transform ? elements(transform, "a:ext")[0] : undefined;
  const x =
    (numberAttribute(offset, "x", slideWidth * 0.1) / slideWidth) * 1_000;
  const y =
    (numberAttribute(offset, "y", slideHeight * 0.12) / slideHeight) *
    canvasHeight;
  const width =
    (numberAttribute(extent, "cx", slideWidth * 0.4) / slideWidth) * 1_000;
  const height =
    (numberAttribute(extent, "cy", slideHeight * 0.18) / slideHeight) *
    canvasHeight;
  return {
    x: Math.max(0, Math.min(990, x)),
    y: Math.max(0, Math.min(canvasHeight - 10, y)),
    width: Math.max(10, Math.min(1_000 - x, width)),
    height: Math.max(10, Math.min(canvasHeight - y, height)),
    rotation: numberAttribute(transform, "rot", 0) / 60_000,
  };
}

function mediaType(path: string) {
  const extension = path.split(".").at(-1)?.toLowerCase();
  return (
    {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
      mp4: "video/mp4",
      webm: "video/webm",
      mov: "video/quicktime",
    }[extension ?? ""] ?? "application/octet-stream"
  );
}

function pptxMediaObject(
  picture: Element,
  slideIndex: number,
  objectIndex: number,
  relationships: ReturnType<typeof relationshipMap>,
  slideWidth: number,
  slideHeight: number,
  canvasHeight: number,
) {
  const blip = elements(picture, "a:blip")[0];
  const relationshipId =
    blip?.getAttribute("r:embed") ?? blip?.getAttribute("r:link");
  const relation = relationshipId
    ? relationships.get(relationshipId)
    : undefined;
  const type = relation?.path.match(/\.(?:mp4|webm|mov)$/i) ? "video" : "image";
  return {
    id: `slide-${slideIndex + 1}:media-${objectIndex + 1}`,
    type,
    ...sceneBounds(picture, slideWidth, slideHeight, canvasHeight),
    content: relation?.external
      ? { unavailableExternalMedia: relation.path }
      : { importMediaPath: relation?.path },
    altText: elements(picture, "p:cNvPr")[0]?.getAttribute("descr") ?? "",
    readingOrder: objectIndex,
  } satisfies PresentationObject;
}

function parsePptx(
  files: Record<string, Uint8Array>,
): PresentationImportResult {
  const presentationBytes = files["ppt/presentation.xml"];
  if (!presentationBytes)
    throw new Error(
      "This file does not contain a valid PowerPoint presentation.",
    );
  const presentation = parseXml(presentationBytes, "ppt/presentation.xml");
  const slideSize = elements(presentation, "p:sldSz")[0];
  const slideWidth = numberAttribute(slideSize, "cx", 12_192_000);
  const slideHeight = numberAttribute(slideSize, "cy", 6_858_000);
  const ratio = slideWidth / slideHeight;
  const aspectRatio = ratio < 1.55 ? "4:3" : "16:9";
  const canvasHeight = aspectRatio === "4:3" ? 750 : 562.5;
  const slidePaths = pptxSlidePathsInPresentationOrder(files, presentation);
  if (!slidePaths.length)
    throw new Error("The PowerPoint file contains no slides.");

  const importedMedia = new Map<string, PresentationImportedMedia>();
  const unsupported = new Set<string>();
  const fidelity: PresentationFidelityEntry[] = [
    {
      scope: "slides",
      level: "adapted",
      message: `${slidePaths.length} slides were converted into editable Spectra scene objects.`,
    },
  ];
  const slides: PresentationSlide[] = slidePaths.map((path, slideIndex) => {
    const document = parseXml(files[path]!, path);
    const relationships = relationshipMap(files, path);
    const objects: PresentationObject[] = [];
    for (const shape of elements(document, "p:sp")) {
      const objectIndex = objects.length;
      const content = slideText(shape);
      const preset = elements(shape, "a:prstGeom")[0]?.getAttribute("prst");
      const isText = Boolean(content);
      objects.push({
        id: `slide-${slideIndex + 1}:object-${objectIndex + 1}`,
        type: isText ? "text" : "shape",
        ...sceneBounds(shape, slideWidth, slideHeight, canvasHeight),
        content: isText
          ? { text: content }
          : { shape: preset || "rectangle", text: "" },
        style: isText
          ? {
              fontSize: Math.max(
                12,
                numberAttribute(elements(shape, "a:defRPr")[0], "sz", 2_600) /
                  100,
              ),
              fontWeight: elements(shape, "a:rPr").some(
                (node) => node.getAttribute("b") === "1",
              )
                ? 700
                : 400,
              color: "var(--text-primary)",
              align: "left",
            }
          : { fill: "var(--bg-secondary)", stroke: "var(--text-tertiary)", radius: 8 },
        readingOrder: objectIndex,
      });
    }
    for (const picture of elements(document, "p:pic")) {
      const object = pptxMediaObject(
        picture,
        slideIndex,
        objects.length,
        relationships,
        slideWidth,
        slideHeight,
        canvasHeight,
      );
      objects.push(object);
      const source = object.content as { importMediaPath?: string };
      if (source.importMediaPath && files[source.importMediaPath]) {
        importedMedia.set(source.importMediaPath, {
          archivePath: source.importMediaPath,
          name: source.importMediaPath.split("/").at(-1) ?? "media",
          mediaType: mediaType(source.importMediaPath),
          bytes: files[source.importMediaPath]!,
        });
      }
    }
    const graphicFrames = elements(document, "p:graphicFrame");
    if (graphicFrames.length) {
      unsupported.add("PowerPoint charts, SmartArt, and complex tables");
      graphicFrames.forEach((frame, index) =>
        objects.push({
          id: `slide-${slideIndex + 1}:graphic-${index + 1}`,
          type: "shape",
          ...sceneBounds(frame, slideWidth, slideHeight, canvasHeight),
          content: { text: "Imported graphic — replace or rebuild in Spectra" },
          style: { fill: "var(--bg-secondary)", stroke: "var(--border-strong)", radius: 10 },
          altText: "Unsupported PowerPoint graphic placeholder",
          readingOrder: objects.length,
        }),
      );
    }
    const externalLinks = [...relationships.values()].filter(
      (relation) => relation.external,
    );
    if (externalLinks.length) unsupported.add("Externally linked media");
    const notesRelation = [...relationships.values()].find((relation) =>
      relation.type.endsWith("/notesSlide"),
    );
    const notesBytes = notesRelation ? files[notesRelation.path] : undefined;
    const notes = notesBytes
      ? elements(parseXml(notesBytes, notesRelation!.path), "a:t")
          .map((node) => node.textContent ?? "")
          .filter((value) => value && !/^\d+$/.test(value))
          .join("\n")
      : "";
    const title =
      objects
        .filter((object) => object.type === "text")
        .map(presentationObjectText)
        .find(Boolean)
        ?.split("\n")[0]
        ?.slice(0, 300) ?? `Slide ${slideIndex + 1}`;
    return {
      id: `slide-${slideIndex + 1}`,
      title,
      objects,
      speakerNotes: notes,
      layoutId: "imported",
      transition: { kind: "none" },
      accessibility: {
        readingOrder: objects.map((object) => object.id),
      },
    };
  });
  if (importedMedia.size)
    fidelity.push({
      scope: "media",
      level: "exact",
      message: `${importedMedia.size} embedded media files were retained for native asset conversion.`,
    });
  const unsupportedFeatures = [...unsupported];
  unsupportedFeatures.forEach((feature) =>
    fidelity.push({
      scope: feature,
      level: "unsupported",
      message: `${feature} is retained in the original file and represented safely where possible.`,
    }),
  );
  return {
    format: "pptx",
    content: normalizePresentationContent({
      theme: { id: "pptx-import", name: "Imported PowerPoint" },
      slides,
      settings: { aspectRatio, showSlideNumbers: true },
    }),
    fidelityReport: fidelity,
    unsupportedFeatures,
    media: [...importedMedia.values()],
  };
}

function unit(value: string | null, fallback: number) {
  if (!value) return fallback;
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount)) return fallback;
  if (value.endsWith("cm")) return amount / 2.54;
  if (value.endsWith("mm")) return amount / 25.4;
  if (value.endsWith("pt")) return amount / 72;
  if (value.endsWith("px")) return amount / 96;
  return amount;
}

function parseOdp(files: Record<string, Uint8Array>): PresentationImportResult {
  const contentBytes = files["content.xml"];
  if (!contentBytes)
    throw new Error(
      "This file does not contain a valid OpenDocument presentation.",
    );
  const document = parseXml(contentBytes, "content.xml");
  const pages = elements(document, "draw:page");
  if (!pages.length)
    throw new Error("The OpenDocument file contains no slides.");
  // The slide size the file was made at (styles.xml), so a 4:3 deck stays 4:3.
  const layout = files["styles.xml"] ? elements(parseXml(files["styles.xml"], "styles.xml"), "style:page-layout-properties").find((properties) => properties.getAttribute("fo:page-width") && properties.getAttribute("fo:page-height")) : undefined;
  const pageWidth = unit(layout?.getAttribute("fo:page-width") ?? null, 13.333);
  const pageHeight = unit(layout?.getAttribute("fo:page-height") ?? null, 7.5);
  const aspectRatio: "4:3" | "16:9" = pageWidth / Math.max(0.1, pageHeight) < 1.55 ? "4:3" : "16:9";
  const canvasHeight = aspectRatio === "4:3" ? 750 : 562.5;
  const hiddenStyles = new Set(
    elements(document, "style:drawing-page-properties")
      .filter((properties) => properties.getAttribute("presentation:visibility") === "hidden")
      .map((properties) => (properties.parentNode as Element | null)?.getAttribute("style:name"))
      .filter((name): name is string => Boolean(name)),
  );
  const inNotes = (node: Element) => {
    for (let parent = node.parentNode as Element | null; parent && parent.nodeType === 1; parent = parent.parentNode as Element | null)
      if (parent.nodeName === "presentation:notes") return true;
    return false;
  };
  const media = new Map<string, PresentationImportedMedia>();
  const slides = pages.map((page, slideIndex) => {
    const objects: PresentationObject[] = [];
    const speakerNotes = elements(page, "presentation:notes")
      .flatMap((notes) => elements(notes, "draw:text-box"))
      .flatMap((box) => elements(box, "text:p").map((paragraph) => paragraph.textContent ?? ""))
      .join("\n")
      .trim();
    for (const frame of elements(page, "draw:frame")) {
      if (inNotes(frame)) continue;
      const x = (unit(frame.getAttribute("svg:x"), 1) / pageWidth) * 1_000;
      const y = (unit(frame.getAttribute("svg:y"), 1) / pageHeight) * canvasHeight;
      const width = (unit(frame.getAttribute("svg:width"), 4) / pageWidth) * 1_000;
      const height = (unit(frame.getAttribute("svg:height"), 2) / pageHeight) * canvasHeight;
      const image = elements(frame, "draw:image")[0];
      const textBox = elements(frame, "draw:text-box")[0];
      const sourcePath = image
        ?.getAttribute("xlink:href")
        ?.replace(/^\.\//, "");
      const objectIndex = objects.length;
      if (image && sourcePath) {
        objects.push({
          id: `slide-${slideIndex + 1}:media-${objectIndex + 1}`,
          type: "image",
          x,
          y,
          width,
          height,
          rotation: 0,
          content: { importMediaPath: sourcePath },
          altText: frame.getAttribute("draw:name") ?? "",
          readingOrder: objectIndex,
        });
        if (files[sourcePath])
          media.set(sourcePath, {
            archivePath: sourcePath,
            name: sourcePath.split("/").at(-1) ?? "media",
            mediaType: mediaType(sourcePath),
            bytes: files[sourcePath]!,
          });
      } else if (textBox) {
        const content = elements(textBox, "text:p")
          .map((node) => node.textContent ?? "")
          .filter(Boolean)
          .join("\n");
        objects.push({
          id: `slide-${slideIndex + 1}:object-${objectIndex + 1}`,
          type: "text",
          x,
          y,
          width,
          height,
          rotation: 0,
          content: { text: content || "Imported text" },
          style: {
            fontSize: 28,
            fontWeight: objectIndex === 0 ? 650 : 400,
            color: "var(--text-primary)",
            align: "left",
          },
          readingOrder: objectIndex,
        });
      }
    }
    const title =
      objects.map(presentationObjectText).find(Boolean)?.split("\n")[0] ??
      page.getAttribute("draw:name") ??
      `Slide ${slideIndex + 1}`;
    return {
      id: `slide-${slideIndex + 1}`,
      title: title.slice(0, 300),
      objects,
      speakerNotes,
      ...(hiddenStyles.has(page.getAttribute("draw:style-name") ?? "") ? { hidden: true } : {}),
      layoutId: "imported",
      transition: { kind: "none" as const },
      accessibility: { readingOrder: objects.map((object) => object.id) },
    };
  });
  return {
    format: "odp",
    content: normalizePresentationContent({
      theme: { id: "odp-import", name: "Imported OpenDocument" },
      slides,
      settings: { aspectRatio, showSlideNumbers: true },
    }),
    fidelityReport: [
      {
        scope: "slides and text",
        level: "adapted",
        message: `${slides.length} OpenDocument slides were converted into editable Spectra objects.`,
      },
      ...(media.size
        ? [
            {
              scope: "media",
              level: "exact" as const,
              message: `${media.size} embedded images were retained for native asset conversion.`,
            },
          ]
        : []),
      {
        scope: "advanced ODP effects",
        level: "unsupported",
        message:
          "Advanced master styling, transitions, and animations remain recoverable from the retained original.",
      },
    ],
    unsupportedFeatures: [
      "Advanced OpenDocument masters, transitions, and animations",
    ],
    media: [...media.values()],
  };
}

export async function importPresentationFile(
  file: File,
): Promise<PresentationImportResult> {
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  if (extension === "pptm" || extension === "ppsm")
    throw new Error(
      "Macro-enabled presentations are quarantined and cannot be converted in the browser.",
    );
  if (extension !== "pptx" && extension !== "odp")
    throw new Error("Choose a .pptx or .odp presentation export.");
  if (file.size > 80_000_000)
    throw new Error("Presentation imports cannot exceed 80 MB.");
  const files = await archiveFrom(await file.arrayBuffer());
  if (
    Object.keys(files).some((path) =>
      /(?:vbaProject\.bin|activeX|embeddings\/.+\.(?:exe|dll|js|vbs|cmd|bat))$/i.test(
        path,
      ),
    )
  )
    throw new Error(
      "The presentation contains executable or macro content and has been quarantined.",
    );
  return extension === "pptx" ? parsePptx(files) : parseOdp(files);
}

const PRESENTATION_EXPORT_COLORS: Record<string, string> = {
  "brand-primary": "6A4DE8",
  "brand-accent": "159B76",
  "bg-primary": "FBFAF8",
  "bg-secondary": "F6F4F0",
  "bg-tertiary": "EFEDE8",
  "bg-elevated": "FFFEFD",
  "text-primary": "211F1C",
  "text-secondary": "65615B",
  "text-tertiary": "716D67",
  "border-default": "E5E2DC",
  "border-strong": "D4D0C8",
  accent: "6A4DE8",
  "accent-coral": "EF684F",
  "accent-mint": "159B76",
};

function resolvedPresentationColor(value: string) {
  const trimmed = value.trim();
  const token = /^var\(--([\w-]+)\)$/.exec(trimmed);
  if (token) return PRESENTATION_EXPORT_COLORS[token[1] ?? ""];
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (!match) return undefined;
  const digits = match[1]!;
  return digits.length === 3
    ? digits
        .split("")
        .map((digit) => `${digit}${digit}`)
        .join("")
        .toUpperCase()
    : digits.slice(0, 6).toUpperCase();
}

function hex(value: unknown, fallback: string) {
  if (typeof value !== "string") return fallback;
  return resolvedPresentationColor(value) ?? fallback;
}

/**
 * A picture's own bytes. The copy the browser kept when the slide showed it was
 * stored without the leave to read it, so the bytes are asked for again.
 */
export async function pictureBytes(url: string) {
  const response = await (url.startsWith("/api/spectra") ? requestSpectra(url, { cache: "no-store" }) : fetch(url, { cache: "no-store" })).catch(() => undefined);
  if (!response?.ok)
    throw new Error("A picture in this presentation could not be read. Check your connection and try again.");
  return response.blob();
}

async function dataUrl(url: string) {
  const blob = await pictureBytes(url);
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(new Error("A presentation asset could not be read."));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

function assetMap(assets: SpectraArtifactAsset[]) {
  return new Map(assets.map((asset) => [asset.assetId, asset]));
}

function chartContent(object: PresentationObject): PresentationChartContent {
  const source = (object.content && typeof object.content === "object"
    ? object.content
    : {}) as Record<string, unknown>;
  const legacyCategories = Array.isArray(source.labels)
    ? source.labels.map(String)
    : [];
  const legacyValues = Array.isArray(source.values)
    ? source.values.map(Number)
    : [];
  const categories = Array.isArray(source.categories)
    ? source.categories.map(String)
    : legacyCategories.length
      ? legacyCategories
      : ["A", "B", "C"];
  const series = Array.isArray(source.series)
    ? source.series.flatMap((candidate, index) => {
        if (!candidate || typeof candidate !== "object") return [];
        const row = candidate as Record<string, unknown>;
        const values = Array.isArray(row.values)
          ? row.values.map(Number).filter(Number.isFinite)
          : [];
        return [{
          id: typeof row.id === "string" ? row.id : undefined,
          name: typeof row.name === "string" ? row.name : `Series ${index + 1}`,
          categories: Array.isArray(row.categories)
            ? row.categories.map(String)
            : categories,
          values,
        }];
      })
    : [{ name: "Series 1", categories, values: legacyValues }];
  return {
    chartType:
      source.chartType === "column" ||
      source.chartType === "line" ||
      source.chartType === "pie" ||
      source.chartType === "area"
        ? source.chartType
        : "bar",
    ...(typeof source.title === "string" ? { title: source.title } : {}),
    categories,
    series: series.length
      ? series
      : [{ name: "Series 1", categories, values: [0] }],
    ...(typeof source.showLegend === "boolean"
      ? { showLegend: source.showLegend }
      : {}),
    ...(typeof source.axisTitle === "string"
      ? { axisTitle: source.axisTitle }
      : {}),
    ...(typeof source.valueAxisTitle === "string"
      ? { valueAxisTitle: source.valueAxisTitle }
      : {}),
  };
}

function pptxHyperlink(
  value: unknown,
  slideNumbers: ReadonlyMap<string, number>,
) {
  const hyperlink = normalizePresentationHyperlink(value);
  if (!hyperlink) return undefined;
  if (hyperlink.kind === "external") return { url: hyperlink.url };
  const slide = slideNumbers.get(hyperlink.slideId);
  if (!slide) throw new Error(`The internal presentation link target "${hyperlink.slideId}" does not exist.`);
  return { slide };
}

function presentationTextRuns(
  object: PresentationObject,
  content: PresentationContent,
  slideNumbers: ReadonlyMap<string, number>,
  equations?: SlideEquation[],
) {
  const fallbackFontSize = Number(object.style?.fontSize ?? 28);
  const fallbackFont = presentationNativeFontFamily(
    object.style?.fontFamily,
    content.theme.fonts,
    fallbackFontSize,
  );
  const fallbackColor = hex(object.style?.color, "23322D");
  const paragraphs = presentationObjectParagraphs(object);
  const runs: Array<{
    text: string;
    options?: {
      fontFace?: string;
      fontSize?: number;
      bold?: boolean;
      italic?: boolean;
      underline?: { style: "sng" };
      strike?: boolean;
      color?: string;
      hyperlink?: { url?: string; slide?: number };
      breakLine?: boolean;
      align?: "left" | "center" | "right" | "justify";
      bullet?: boolean | { type: "number" } | { characterCode: string };
      indentLevel?: number;
    };
  }> = [];
  paragraphs.forEach((source, paragraphIndex) => {
    // pptxgenjs writes a paragraph's properties with each of its runs and ends
    // the paragraph after a run marked `breakLine`, so every run carries its
    // paragraph's bullet, level and alignment, and the last one ends it.
    const paragraph = nativePresentationParagraph(source, "bullet");
    const shape = {
      ...(paragraph.alignment ? { align: paragraph.alignment } : {}),
      ...(source.checked !== undefined
        ? { bullet: { characterCode: source.checked ? "2611" : "2610" } }
        : paragraph.bullet === "numbered"
          ? { bullet: { type: "number" as const } }
          : paragraph.bullet === "bullet"
            ? { bullet: true }
            : {}),
      ...(paragraph.level ? { indentLevel: paragraph.level } : {}),
      ...(paragraphIndex < paragraphs.length - 1 ? { breakLine: true } : {}),
    };
    const last = paragraph.runs.length - 1;
    paragraph.runs.forEach((run, runIndex) => {
      const options: NonNullable<(typeof runs)[number]["options"]> = {
        fontFace: presentationNativeFontFamily(
          run.fontFamily ?? object.style?.fontFamily,
          content.theme.fonts,
          run.fontSizePt ?? fallbackFontSize,
        ),
        fontSize: run.fontSizePt ?? fallbackFontSize,
        bold: run.bold ?? Number(object.style?.fontWeight ?? 400) >= 600,
        italic: run.italic ?? Boolean(object.style?.italic),
        underline:
          run.underline ?? Boolean(object.style?.underline)
            ? { style: "sng" }
            : undefined,
        strike: run.strike ?? object.style?.textDecoration === "line-through",
        color: hex(run.color ?? object.style?.color, fallbackColor),
        ...(run.hyperlink || object.hyperlink
          ? { hyperlink: pptxHyperlink(run.hyperlink ?? object.hyperlink, slideNumbers) }
          : {}),
        ...shape,
        ...(runIndex < last ? { breakLine: false } : {}),
      };
      const own = source.runs[runIndex];
      const latex = equations && (own?.math || source.block === "math") && own ? own.text.trim() : "";
      const math = latex ? latexToEquation(latex, source.block === "math" ? "block" : "inline") : null;
      if (math?.supported) equations!.push({ xml: math.xml, text: run.text, size: options.fontSize ?? fallbackFontSize, color: options.color ?? fallbackColor });
      runs.push({ text: math?.supported ? `${EQUATION}${equations!.length - 1}` : run.text, options });
    });
    // An empty paragraph is still a line.
    if (!paragraph.runs.length) runs.push({ text: "", options: shape });
  });
  return { runs, fallbackFont };
}

type SlideEquation = { xml: string; text: string; size: number; color: string };
/** Stands for an equation until it is written as PowerPoint's own. */
const EQUATION = "spectra-equation:";
const MCE = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const MATH = "http://schemas.openxmlformats.org/officeDocument/2006/math";

/** Puts the equations into a slide: PowerPoint's own where it knows them, their words for a program that doesn't. */
function writeEquations(root: XmlElement, equations: readonly SlideEquation[], parse: (xml: string) => { root: XmlElement }): boolean {
  const marked = (element: XmlElement) => descendantsOf(element).filter((node) => node.localName === "t" && node.namespaceUri() === DRAWINGML && node.text().startsWith(EQUATION));
  const shapes = new Set<XmlElement>();
  for (const text of marked(root)) {
    let shape = text;
    while (shape.parent && shape.parent.localName !== "spTree") shape = shape.parent;
    if (shape.parent) shapes.add(shape);
  }
  for (const shape of shapes) {
    const either = parse(`<mc:AlternateContent xmlns:mc="${MCE}"><mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14"/><mc:Fallback/></mc:AlternateContent>`).root;
    const plain = shape.clone();
    // Its names mean nothing until it stands in the slide.
    shape.parent!.insertBefore(either, shape);
    either.elements()[1]!.appendChild(plain);
    for (const text of marked(plain)) {
      const { text: words } = equations[Number(text.text().slice(EQUATION.length))]!;
      for (const child of [...text.children]) text.removeChild(child);
      text.appendChild(parse(`<x>${xmlEscape(words)}</x>`).root.children[0]!);
    }
    for (const text of marked(shape)) {
      const run = text.parent!, { xml, size, color } = equations[Number(text.text().slice(EQUATION.length))]!;
      const math = parse(`<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main">${xml.replace(/^<\?xml[^>]*>/, "")}</a14:m>`).root;
      for (const node of descendantsOf(math)) {
        if (node.namespaceUri() !== MATH || node.localName !== "r") continue;
        // Word's own letters' look has no meaning here; PowerPoint's says the size and the colour.
        for (const child of node.elements()) if (child.localName === "rPr" && child.namespaceUri() !== MATH) node.removeChild(child);
        const look = parse(`<a:rPr xmlns:a="${DRAWINGML}" lang="en-US" sz="${Math.round(size * 100)}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Cambria Math" panose="02040503050406030204" pitchFamily="18" charset="0"/></a:rPr>`).root;
        node.insertBefore(look, node.elements().find((child) => child.localName === "t") ?? null);
      }
      run.parent!.insertBefore(math, run);
      run.parent!.removeChild(run);
    }
    shape.parent!.removeChild(shape);
    either.elements()[0]!.appendChild(shape);
  }
  return shapes.size > 0;
}

const DRAWINGML = "http://schemas.openxmlformats.org/drawingml/2006/main";
const descendantsOf = (element: XmlElement): XmlElement[] => element.elements().flatMap((child) => [child, ...descendantsOf(child)]);

/** `share` of one colour over another, both as six digits. */
const mixed = (over: string, under: string, share: number) =>
  [0, 2, 4].map((at) => Math.round(parseInt(over.slice(at, at + 2), 16) * share + parseInt(under.slice(at, at + 2), 16) * (1 - share)).toString(16).padStart(2, "0")).join("").toUpperCase();

type Pptx = InstanceType<(typeof import("pptxgenjs"))["default"]>;
/** One cell as the library takes it, which has no types of its own here. */
type TableCell = { text: string | ReturnType<typeof presentationTextRuns>["runs"]; options?: Record<string, unknown> };
type ChartNumbers = { chartType: string; title?: string; axisTitle?: string; valueAxisTitle?: string; categories: string[]; series: Array<{ name: string; categories: string[]; values: ReadonlyArray<number | null> }>; showLegend?: boolean };

/** A graph as one of PowerPoint's own, in the colours it has on the slide. */
function addChart(pptx: Pptx, page: ReturnType<Pptx["addSlide"]>, chart: ChartNumbers, place: { x: number; y: number; w: number; h: number }, colors: string[] | undefined, text: string) {
  const palette = colors?.length ? colors : CHART_COLORS.map((color) => hex(color, "169B69"));
  const scatter = chart.chartType === "scatter", pie = chart.chartType === "pie";
  const many = pie ? Math.max(1, chart.series[0]?.values.length ?? 1) : Math.max(1, chart.series.length);
  const values = (list: ReadonlyArray<number | null>) => list.map((value) => value ?? 0);
  const type = scatter ? pptx.ChartType.scatter : chart.chartType === "line" ? pptx.ChartType.line : pie ? pptx.ChartType.pie : chart.chartType === "area" ? pptx.ChartType.area : pptx.ChartType.bar;
  const numbers = chart.categories.map((category, index) => { const value = Number(String(category).replace(",", ".")); return String(category).trim() && Number.isFinite(value) ? value : index + 1; });
  page.addChart(
    type,
    scatter
      ? [{ name: chart.axisTitle || "X", values: numbers }, ...chart.series.map((series) => ({ name: series.name, values: values(series.values) }))]
      : chart.series.map((series) => ({ name: series.name, labels: series.categories, values: values(series.values) })),
    {
      ...place,
      showLegend: chart.showLegend !== false,
      legendPos: "b",
      legendColor: text,
      legendFontSize: 12,
      showTitle: Boolean(chart.title),
      ...(chart.title ? { title: chart.title, titleColor: text, titleFontSize: 16 } : {}),
      catAxisLabelColor: text,
      valAxisLabelColor: text,
      valGridLine: { color: "D9D9D9", size: 0.5 },
      ...(chart.chartType === "column" ? { barDir: "col" as const } : chart.chartType === "bar" ? { barDir: "bar" as const } : {}),
      ...(scatter ? { lineSize: 0, lineDataSymbolSize: 8, lineDataSymbol: "circle" as const } : {}),
      ...(chart.axisTitle ? { catAxisTitle: chart.axisTitle, showCatAxisTitle: true, catAxisTitleColor: text, catAxisTitleFontSize: 12 } : {}),
      ...(chart.valueAxisTitle ? { valAxisTitle: chart.valueAxisTitle, showValAxisTitle: true, valAxisTitleColor: text, valAxisTitleFontSize: 12 } : {}),
      chartColors: Array.from({ length: many }, (_, index) => palette[index % palette.length]!),
    },
  );
}

const alignOf = (object: PresentationObject, own: "left" | "center") => {
  const align = object.style?.align;
  return align === "left" || align === "center" || align === "right" || align === "justify" ? align : own;
};

/**
 * Keep the selected object font in the same lane as the theme fallback. The
 * editor, canvas renderer, and PPTX writer all need the same answer or a font
 * choice can look correct in one representation and silently revert in the
 * next one.
 */
export function presentationFontFamily(
  value: unknown,
  fonts: PresentationContent["theme"]["fonts"] | undefined,
  fontSize: number,
) {
  if (typeof value === "string" && value.trim()) return value.trim();
  const themeFont = fontSize >= 44 ? fonts?.heading : fonts?.body;
  return themeFont?.trim() || "Manrope";
}

/** The native writer gets one concrete family; the browser keeps its CSS stack. */
export function presentationNativeFontFamily(
  value: unknown,
  fonts: PresentationContent["theme"]["fonts"] | undefined,
  fontSize: number,
) {
  const family = normalizeNativeFontFamily(
    presentationFontFamily(value, fonts, fontSize),
    fontSize >= 44 ? fonts?.heading ?? "Manrope" : fonts?.body ?? "Manrope",
  );
  return standInFont(family) ?? family;
}

/** What stands where an embed lies on a slide: the thing itself where PowerPoint has it, else its picture. */
export type SlidePiece =
  | { kind: "picture"; bytes: Uint8Array; svg?: string }
  | { kind: "chart"; chart: DocumentChart }
  | { kind: "table"; rows: Array<Array<{ text: string; bold?: boolean; italic?: boolean; color?: string; fill?: string; align?: string; rowSpan?: number; colSpan?: number }>>; widths: number[]; lines: boolean };

export type SlideExtras = {
  /** By the object's id. */
  embeds?: ReadonlyMap<string, SlidePiece>;
  /** The numbers a graph's sheet has now, by the object's id. */
  numbers?: ReadonlyMap<string, readonly number[]>;
  /** Hears what the file can't have. Without it, a picture that can't be read stops the export. */
  lost?: (what: "picture" | "video" | "embed", id: string) => void;
};

const dataOf = (bytes: Uint8Array, mediaType: string) => {
  let out = "";
  for (let at = 0; at < bytes.length; at += 0x8000) out += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return `${mediaType};base64,${btoa(out)}`;
};
/** Marks a picture that has its drawing, until the drawing is put beside it. */
const DRAWN = "spectra-drawing:";
const TABLE_TEXT = 21;

export async function buildPresentationPptx(
  content: PresentationContent,
  assets: SpectraArtifactAsset[],
  extras: SlideExtras = {},
) {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout =
    // PptxGenJS names it with a small x: "LAYOUT_4X3" is refused as an unknown layout.
    content.settings?.aspectRatio === "4:3" ? "LAYOUT_4x3" : "LAYOUT_WIDE";
  pptx.author = "Spectra";
  pptx.subject = "Spectra-native presentation export";
  const widthInches = content.settings?.aspectRatio === "4:3" ? 10 : 13.333;
  const heightInches = 7.5;
  const canvasHeight = content.settings?.aspectRatio === "4:3" ? 750 : 562.5;
  const byId = assetMap(assets);
  const slideNumbers = new Map(content.slides.map((slide, index) => [slide.id, index + 1] as const));
  // Image fetches used to happen inside the slide/object loop, so a deck with
  // several media objects paid the network and FileReader cost one at a time.
  // Resolve each referenced asset once before PptxGenJS starts building pages;
  // this keeps export ordering deterministic while allowing the browser to
  // overlap independent downloads.
  const imageAssetIds = new Set<string>();
  for (const slide of content.slides) {
    for (const object of slide.objects) {
      if (object.type !== "image" && object.type !== "video") continue;
      const source = (object.content && typeof object.content === "object"
        ? object.content
        : {}) as { assetId?: unknown };
      if (typeof source.assetId === "string" && byId.get(source.assetId)?.downloadUrl)
        imageAssetIds.add(source.assetId);
    }
  }
  const assetDataUrls = new Map<string, string>();
  await Promise.all(
    [...imageAssetIds].map(async (assetId) => {
      const url = byId.get(assetId)?.downloadUrl;
      if (!url) return;
      const data = await dataUrl(url).catch((error: unknown) => {
        if (!extras.lost) throw error;
        return null;
      });
      if (data) assetDataUrls.set(assetId, data);
    }),
  );
  // PowerPoint has nothing that runs a slide's diagram code: it gets the picture of it.
  const diagramPictures = new Map<string, string>();
  await Promise.all(
    content.slides.flatMap((slide) =>
      slide.objects.map(async (object) => {
        const code = diagramCode(object);
        const picture = code ? await diagramPicture(code, object.width, object.height) : null;
        if (picture) diagramPictures.set(object.id, picture.toDataURL("image/png"));
      }),
    ),
  );
  const drawings: string[] = [], equations: SlideEquation[] = [];
  for (const slide of content.slides) {
    const page = pptx.addSlide();
    // A slide skipped in the show stays skipped in PowerPoint.
    if (slide.hidden === true) page.hidden = true;
    page.background = {
      color: hex(
        slide.background ?? content.theme.tokens?.background,
        "FBFAF5",
      ),
    };
    for (const object of [...slide.objects].sort(
      (left, right) => (left.readingOrder ?? 0) - (right.readingOrder ?? 0),
    )) {
      if (object.hidden) continue;
      const x = (object.x / 1_000) * widthInches;
      const y = (object.y / canvasHeight) * heightInches;
      const w = (object.width / 1_000) * widthInches;
      const h = (object.height / canvasHeight) * heightInches;
      const options = { x, y, w, h, rotate: object.rotation };
      if (object.type === "text") {
        const fontSize = Number(object.style?.fontSize ?? 28);
        const rich = presentationTextRuns(object, content, slideNumbers, equations);
        page.addText(rich.runs.length ? rich.runs : presentationObjectText(object), {
          ...options,
          fontFace: presentationNativeFontFamily(
            object.style?.fontFamily,
            content.theme.fonts,
            fontSize,
          ),
          fontSize,
          bold: Number(object.style?.fontWeight ?? 400) >= 600,
          italic: Boolean(object.style?.italic),
          underline: object.style?.underline ? { style: "sng" } : undefined,
          color: hex(object.style?.color, "23322D"),
          align: alignOf(object, "left"),
          lineSpacingMultiple: Number(object.style?.lineHeight ?? 0.9),
          breakLine: false,
          // Where the page draws it: a text box writes from its top.
          valign: "top",
          margin: 0,
          fit: "shrink",
        });
      } else if (lineLook(object)) {
        const line = lineLook(object)!, link = object.hyperlink ? { hyperlink: pptxHyperlink(object.hyperlink, slideNumbers) } : {};
        page.addShape(pptx.ShapeType.line, {
          ...options, ...link, ...(line.straight === "horizontal" ? { h: 0 } : line.straight === "vertical" ? { w: 0 } : {}), flipH: line.flipH === true, flipV: line.flipV === true,
          line: { color: hex(line.color, "2B59C3"), width: line.width, transparency: Math.round((1 - Number(object.style?.opacity ?? 1)) * 100), ...(line.dashed ? { dashType: "dash" } : {}), ...(line.arrowStart ? { beginArrowType: "triangle" } : {}), ...(line.arrowEnd ? { endArrowType: "triangle" } : {}) },
        });
      } else if (object.type === "shape") {
        const shape = String(object.style?.shape ?? "rounded-rectangle"), radius = Number(object.style?.cornerRadius ?? object.style?.radius ?? 24);
        const preset = PRESENTATION_SHAPE_PRESETS[shape] ?? "roundRect", see = Math.round((1 - Number(object.style?.opacity ?? 1)) * 100);
        const edge = Number(object.style?.strokeWidth ?? 1) > 0 && object.style?.stroke !== "none" && !PRESENTATION_SHAPES_WITHOUT_EDGE.has(shape);
        page.addShape((preset === "roundRect" && shape !== "pill" && radius <= 0 ? "rect" : preset) as Parameters<typeof page.addShape>[0], {
          ...options,
          ...(object.hyperlink ? { hyperlink: pptxHyperlink(object.hyperlink, slideNumbers) } : {}),
          ...(preset === "roundRect" ? { rectRadius: shape === "pill" ? Math.min(w, h) / 2 : Math.min(Math.min(w, h) / 2, (radius / 1_000) * widthInches) } : {}),
          fill: object.style?.fill === "none" ? { type: "none" } : { color: hex(object.style?.fill, "DFEEE4"), transparency: see },
          line: edge ? { color: hex(object.style?.stroke, "82B79B"), width: Number(object.style?.strokeWidth ?? 1), transparency: see } : { type: "none" },
        });
        if (presentationObjectText(object)) {
          const rich = presentationTextRuns(object, content, slideNumbers, equations);
          page.addText(rich.runs.length ? rich.runs : presentationObjectText(object), {
            ...options,
            color: hex(object.style?.color, "23322D"),
            fontSize: Number(object.style?.fontSize ?? 18),
            align: alignOf(object, "center"),
            lineSpacingMultiple: Number(object.style?.lineHeight ?? 0.9),
            valign: "mid",
            // The room the page keeps round a shape's words, in points.
            margin: widthInches * 0.016 * 72,
          });
        }
      } else if (diagramPictures.has(object.id)) {
        page.addImage({ data: diagramPictures.get(object.id)!, altText: object.altText, ...options });
      } else if (object.type === "image") {
        const source = (object.content && typeof object.content === "object"
          ? object.content
          : {}) as { assetId?: string; crop?: { left?: number; top?: number; right?: number; bottom?: number } };
        const asset = source.assetId ? byId.get(source.assetId) : undefined;
        const imageData = source.assetId
          ? assetDataUrls.get(source.assetId)
          : undefined;
        if (!asset?.downloadUrl || !imageData) extras.lost?.("picture", object.id);
        else
          page.addImage({
            data: imageData,
            altText: object.altText,
            ...(object.hyperlink ? { hyperlink: pptxHyperlink(object.hyperlink, slideNumbers) } : {}),
            ...(object.style?.fit === "cover"
              ? { sizing: { type: "cover" as const, w, h } }
              : {}),
            ...options,
          });
      } else if (object.type === "video") {
        const { assetId } = (object.content && typeof object.content === "object" ? object.content : {}) as { assetId?: string };
        const data = assetId ? assetDataUrls.get(assetId) : undefined;
        const format = /^data:video\/(mp4|quicktime|webm|x-m4v)/.exec(data ?? "")?.[1];
        if (data && format) page.addMedia({ type: "video", data: data.replace(/^data:/, ""), extn: format === "quicktime" ? "mov" : format === "x-m4v" ? "m4v" : format, ...options });
        else extras.lost?.("video", object.id);
      } else if (object.type === "table") {
        const source = object.content as { rows?: unknown[][]; nativeLook?: { columns?: number[]; rows?: number[] } };
        const color = hex(object.style?.color ?? content.theme.tokens?.body, "23322D");
        const size = Number(object.style?.fontSize ?? TABLE_TEXT);
        const own = source.rows ?? [];
        const covered = new Set<string>();
        const rows = own.map((row, down) =>
          row.flatMap((cell, across): TableCell[] => {
            // What a merged cell reaches over is kept in its row and has no cell of its own.
            if (covered.has(`${down}:${across}`)) return [];
            if (!cell || typeof cell !== "object") return [{ text: String(cell ?? "") }];
            const value = cell as { text?: unknown; paragraphs?: unknown[]; style?: Record<string, unknown>; rowSpan?: number; colSpan?: number };
            const style = value.style ?? {};
            for (let y = 0; y < (value.rowSpan ?? 1); y += 1) for (let x2 = 0; x2 < (value.colSpan ?? 1); x2 += 1) if (y || x2) covered.add(`${down + y}:${across + x2}`);
            const points = typeof style.fontSizePt === "number" ? style.fontSizePt : typeof style.fontSize === "number" ? style.fontSize : undefined;
            const rich = value.paragraphs?.length
              ? presentationTextRuns({ ...object, type: "text", hyperlink: undefined, content: { paragraphs: value.paragraphs }, style: { ...object.style, fontSize: points ?? size, color: style.color ?? `#${color}`, ...(style.bold === true ? { fontWeight: 700 } : {}), ...(style.italic === true ? { italic: true } : {}) } } as PresentationObject, content, slideNumbers, equations).runs
              : [];
            return [{
              text: rich.length ? rich : String(value.text ?? ""),
              options: {
                ...(typeof style.fill === "string" && style.fill !== "none" ? { fill: { color: hex(style.fill, "F7F8F5") } } : {}),
                ...(typeof style.color === "string" ? { color: hex(style.color, color) } : {}),
                ...(points ? { fontSize: points } : {}),
                ...(typeof style.bold === "boolean" ? { bold: style.bold } : {}),
                ...(typeof style.italic === "boolean" ? { italic: style.italic } : {}),
                ...(style.underline === true ? { underline: { style: "sng" as const } } : {}),
                ...(style.align === "center" || style.align === "right" || style.align === "left" ? { align: style.align as "center" | "right" | "left" } : {}),
                ...(typeof value.rowSpan === "number" && value.rowSpan > 1 ? { rowspan: value.rowSpan } : {}),
                ...(typeof value.colSpan === "number" && value.colSpan > 1 ? { colspan: value.colSpan } : {}),
              },
            }];
          }),
        );
        const columns = Math.max(1, ...own.map((row) => row.length));
        const shares = source.nativeLook?.columns?.length === columns ? source.nativeLook.columns : Array.from({ length: columns }, () => 1 / columns);
        if (rows.length)
          page.addTable(rows as Parameters<typeof page.addTable>[0], {
            x, y, w,
            colW: shares.map((share) => share * w),
            rowH: own.map((_, index) => (source.nativeLook?.rows?.length === own.length ? source.nativeLook.rows[index]! : 1 / own.length) * h),
            border: { type: "solid", color: mixed(color, hex(slide.background ?? content.theme.tokens?.background, "FBFAF5"), 0.18), pt: 0.75 },
            color,
            fontSize: size,
            fontFace: presentationNativeFontFamily(object.style?.fontFamily, content.theme.fonts, size),
            valign: "middle",
            margin: [0.35 * size, 0.6 * size, 0.35 * size, 0.6 * size],
          });
      } else if (object.type === "chart") {
        const chart = chartContent(object), numbers = extras.numbers?.get(object.id);
        if (numbers && chart.series.length <= 1) chart.series = [{ ...(chart.series[0] ?? { name: "Series 1", categories: chart.categories }), values: [...numbers] }];
        const own = (object.content as { nativeColors?: unknown } | undefined)?.nativeColors;
        addChart(pptx, page, { ...chart, series: chart.series.map((series) => ({ ...series, categories: series.categories.length ? series.categories : chart.categories })) }, options, Array.isArray(own) ? own.map((color, index) => hex(color, hex(CHART_COLORS[index % CHART_COLORS.length], "169B69"))) : undefined, hex(content.theme.tokens?.body, "23322D"));
      } else if (extras.embeds?.has(object.id)) {
        const piece = extras.embeds.get(object.id)!;
        if (piece.kind === "picture") {
          if (piece.svg) drawings.push(piece.svg);
          page.addImage({ data: dataOf(piece.bytes, "image/png"), altText: object.altText, ...(piece.svg ? { objectName: `${DRAWN}${drawings.length - 1}` } : {}), ...options });
        } else if (piece.kind === "chart")
          addChart(pptx, page, { chartType: piece.chart.type, title: piece.chart.title, axisTitle: piece.chart.xTitle, valueAxisTitle: piece.chart.yTitle, categories: piece.chart.categories, series: piece.chart.series.map((series) => ({ name: series.name, categories: piece.chart.categories, values: series.values })), showLegend: piece.chart.showLegend ?? (piece.chart.type === "pie" || piece.chart.series.length > 1) }, options, undefined, "23322D");
        else {
          const wide = piece.widths.reduce((total, one) => total + one, 0) || 1;
          // The sheet at the size its cells have on the page, smaller where it wouldn't fit its place.
          const points = Math.max(6, Math.min(16, (w * 72) / wide * 13 * 0.95, (h * 72) / Math.max(1, piece.rows.length) / 1.7));
          page.addTable(piece.rows.map((row) => row.map(({ text, bold, italic, color, fill, align, rowSpan, colSpan }) => ({
            text,
            options: {
              ...(bold ? { bold } : {}), ...(italic ? { italic } : {}), ...(color ? { color: hex(color, "23322D") } : {}), ...(fill ? { fill: { color: hex(fill, "FFFFFF") } } : {}),
              ...(align === "center" || align === "right" || align === "left" ? { align: align as "center" | "right" | "left" } : {}),
              ...(rowSpan ? { rowspan: rowSpan } : {}), ...(colSpan ? { colspan: colSpan } : {}),
            },
          }))), {
            x, y, w, colW: piece.widths.map((one) => (one / wide) * w),
            border: piece.lines ? { type: "solid", color: "D9D9D9", pt: 0.5 } : { type: "none" },
            color: "23322D", fontSize: points, fontFace: presentationNativeFontFamily(undefined, content.theme.fonts, points), valign: "middle", margin: [points * 0.2, points * 0.45, points * 0.2, points * 0.45],
          });
        }
      } else if (object.type === "embed") extras.lost?.("embed", object.id);
    }
    const citationRows = (slide.citations ?? []).flatMap((citation) => {
      const label = citation.label.trim();
      if (!label) return [];
      let url: string | undefined;
      try {
        const candidate = new URL(citation.url ?? "");
        if (["https:", "http:"].includes(candidate.protocol) && !candidate.username && !candidate.password)
          url = candidate.toString();
      } catch { /* Uploaded evidence need not have a public URL. */ }
      return [{ label, url }];
    });
    if (citationRows.length) {
      // Keep the original canvas editable and the source labels visible in
      // the copy. Full attributions also travel in notes without truncation.
      const fullLabel = citationRows.map((citation) => citation.label.replace(/\s+/g, " ")).join(" · ");
      const footer = fullLabel.length > 180 ? `${fullLabel.slice(0, 177)}…` : fullLabel;
      page.addText(footer, {
        x: 0.3, y: heightInches - 0.2, w: widthInches - 0.6, h: 0.15,
        fontSize: 8, fontFace: presentationNativeFontFamily(undefined, content.theme.fonts, 8),
        color: hex(content.theme.tokens?.body, "23322D"), margin: 0, fit: "shrink",
        ...(citationRows.length === 1 && citationRows[0]!.url ? { hyperlink: { url: citationRows[0]!.url } } : {}),
      });
    }
    const sourceNotes = citationRows.map((citation) => `${citation.label}${citation.url ? ` — ${citation.url}` : ""}`).join("\n");
    const notes = sourceNotes ? `${slide.speakerNotes ?? ""}${slide.speakerNotes ? "\n\n" : ""}Sources:\n${sourceNotes}` : slide.speakerNotes;
    if (notes) page.addNotes(notes);
  }
  const bytes = (await pptx.write({
    outputType: "arraybuffer",
  })) as ArrayBuffer;
  // PptxGenJS can reuse the same cNvPr id for sibling objects when several
  // object families are emitted on one slide. PowerPoint shape identity is
  // slide-scoped, so repair only duplicate ids before exposing the package to
  // the native lens. This keeps later edits pointed at the intended object.
  const [{ Presentation }, { parseXml }] = await Promise.all([import("@ariadng/office/pptx"), import("@ariadng/office/xml")]);
  const nativeDeck = await Presentation.open(new Uint8Array(bytes));
  for (const slide of nativeDeck.slides()) {
    const nodes: Array<{ getAttribute(name: string): string | undefined; setAttribute(name: string, value: string): void; namespaceUri(): string | null; localName: string }> = [];
    const pending = [...slide.root().elements()];
    while (pending.length) {
      const node = pending.pop()!;
      if (node.namespaceUri() === "http://schemas.openxmlformats.org/presentationml/2006/main" && node.localName === "cNvPr") nodes.push(node);
      pending.push(...node.elements());
    }
    const ids = nodes.map((node) => Number(node.getAttribute("id") ?? 0)).filter(Number.isFinite);
    const used = new Set<number>();
    let next = Math.max(1, ...ids) + 1;
    for (const node of nodes) {
      const id = Number(node.getAttribute("id") ?? 0);
      if (used.has(id)) {
        node.setAttribute("id", String(next));
        next += 1;
        nativeDeck.office.markDirty(slide.partName);
      } else used.add(id);
      const drawing = node.getAttribute("name")?.startsWith(DRAWN) ? Number(node.getAttribute("name")!.slice(DRAWN.length)) : -1;
      if (drawing < 0) continue;
      node.setAttribute("name", `Picture ${id || next}`);
      nativeDeck.office.markDirty(slide.partName);
      const blip = descendantsOf((node as unknown as XmlElement).parent!.parent!).find((element) => element.localName === "blip");
      if (!blip || !drawings[drawing]) continue;
      const part = `/ppt/media/drawing${drawing + 1}.svg`;
      nativeDeck.office.package.addPart(part, "image/svg+xml", new TextEncoder().encode(drawings[drawing]));
      const relation = nativeDeck.office.package.getPart(slide.partName)!.relationships().add({ type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image", target: `../media/drawing${drawing + 1}.svg` });
      for (const old of blip.findAll(DRAWINGML, "extLst")) blip.removeChild(old);
      blip.appendChild(parseXml(`<a:extLst xmlns:a="${DRAWINGML}"><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${relation.id}"/></a:ext></a:extLst>`).root);
    }
  }
  if (equations.length)
    for (const slide of nativeDeck.slides()) if (writeEquations(slide.root(), equations, parseXml)) nativeDeck.office.markDirty(slide.partName);
  const nativeBytes = await nativeDeck.save();
  return new Blob([nativeBytes.buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

function xmlEscape(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function buildPresentationOdp(content: PresentationContent) {
  const canvasHeight = content.settings?.aspectRatio === "4:3" ? 750 : 562.5;
  const width = content.settings?.aspectRatio === "4:3" ? 10 : 13.333;
  const pages = content.slides
    .map(
      (slide) =>
        `<draw:page draw:name="${xmlEscape(slide.title)}" draw:master-page-name="Spectra" draw:style-name="${slide.hidden === true ? "dp-hidden" : "dp-shown"}">${slide.objects
          .filter((object) => !object.hidden)
          .map((object) => {
            const x = (object.x / 1_000) * width;
            const y = (object.y / canvasHeight) * 7.5;
            const w = (object.width / 1_000) * width;
            const h = (object.height / canvasHeight) * 7.5;
            return `<draw:frame draw:name="${xmlEscape(object.id)}" svg:x="${x}in" svg:y="${y}in" svg:width="${w}in" svg:height="${h}in"><draw:text-box><text:p>${xmlEscape(presentationObjectText(object) || `[${object.type}]`)}</text:p></draw:text-box></draw:frame>`;
          })
          .join("")}${
          // Speaker notes go with their slide, as Impress keeps them.
          slide.speakerNotes?.trim()
            ? `<presentation:notes><draw:frame presentation:class="notes" svg:x="1in" svg:y="5in" svg:width="6.5in" svg:height="4.5in"><draw:text-box>${slide.speakerNotes
                .split("\n")
                .map((line) => `<text:p>${xmlEscape(line)}</text:p>`)
                .join("")}</draw:text-box></draw:frame></presentation:notes>`
            : ""
        }</draw:page>`,
    )
    .join("");
  const namespaces = `xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"`;
  const automatic = `<office:automatic-styles><style:style style:name="dp-shown" style:family="drawing-page"><style:drawing-page-properties presentation:visibility="visible"/></style:style><style:style style:name="dp-hidden" style:family="drawing-page"><style:drawing-page-properties presentation:visibility="hidden"/></style:style></office:automatic-styles>`;
  // The slide size: 10 × 7.5 in for 4:3, 13.333 × 7.5 in for widescreen.
  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?><office:document-styles ${namespaces} office:version="1.3"><office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties fo:margin-top="0in" fo:margin-bottom="0in" fo:margin-left="0in" fo:margin-right="0in" fo:page-width="${width}in" fo:page-height="7.5in" style:print-orientation="landscape"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Spectra" style:page-layout-name="PM1"/></office:master-styles></office:document-styles>`;
  const contentXml = `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${namespaces} office:version="1.3">${automatic}<office:body><office:presentation>${pages}</office:presentation></office:body></office:document-content>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.presentation"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
  const bytes = zipSync(
    {
      mimetype: [
        strToU8("application/vnd.oasis.opendocument.presentation"),
        { level: 0 },
      ],
      "content.xml": strToU8(contentXml),
      "styles.xml": strToU8(stylesXml),
      "META-INF/manifest.xml": strToU8(manifest),
    },
    { level: 6 },
  );
  return new Blob([arrayBuffer(bytes)], {
    type: "application/vnd.oasis.opendocument.presentation",
  });
}
