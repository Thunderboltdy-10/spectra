"use client";

import { useEffect, useMemo, useState } from "react";
import { getArtifactAssets, getSpectraArtifact, type SpectraArtifact, type SpectraArtifactAsset, type SpectraArtifactEmbed } from "../data/api";

type Content = Record<string, unknown>;

const record = (value: unknown): Content =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Content) : {};

/* A long or imported document keeps its words outside its record, so an embed
   of it reads them once per version of the work, shared by every embed of it. */
const MOST_KEPT = 12;
const kept = new Map<string, Promise<Content | null>>();

function readContent(artifactId: string, updatedAt: number) {
  const key = `${artifactId}:${updatedAt}`;
  let reading = kept.get(key);
  if (!reading) {
    reading = getSpectraArtifact(artifactId)
      .then(({ artifact }) => {
        // Kept on a computer that didn't answer: what stands here is an empty page of its type.
        if (!artifact || artifact.bodyUnread) throw new Error("WORK_UNREAD");
        return record(artifact.content);
      })
      .catch(() => {
        kept.delete(key);
        return null;
      });
    kept.set(key, reading);
    while (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!);
  }
  return reading;
}

const assetsKept = new Map<string, Promise<SpectraArtifactAsset[]>>();
/** Addresses of pictures end after about an hour; they are asked for again well before. */
const ASSETS_LAST = 20 * 60_000;

function readAssets(artifactId: string) {
  let reading = assetsKept.get(artifactId);
  if (!reading) {
    reading = getArtifactAssets(artifactId).then((found) => found.assets);
    assetsKept.set(artifactId, reading);
    const forget = () => { if (assetsKept.get(artifactId) === reading) assetsKept.delete(artifactId); };
    reading.catch(forget);
    window.setTimeout(forget, ASSETS_LAST);
  }
  return reading;
}

const NO_ASSETS: SpectraArtifactAsset[] = [];

/** A work's own pictures, read once for every embed of it. */
export function useWorkAssets(artifactId: string | null): SpectraArtifactAsset[] {
  const [found, setFound] = useState<{ artifactId: string; assets: SpectraArtifactAsset[] } | null>(null);
  useEffect(() => {
    if (!artifactId) return;
    let live = true;
    readAssets(artifactId).then((assets) => { if (live) setFound({ artifactId, assets }); }, () => undefined);
    return () => { live = false; };
  }, [artifactId]);
  return found && found.artifactId === artifactId ? found.assets : NO_ASSETS;
}

/** A work's content, read whole before it is embedded; null while it is read, undefined when it can't be. */
export function useWorkContent(work: Pick<SpectraArtifact, "_id" | "updatedAt"> | null): Content | null | undefined {
  const [found, setFound] = useState<{ key: string; content: Content | undefined } | null>(null);
  const id = work?._id ?? "";
  const updatedAt = work?.updatedAt ?? 0;
  const key = `${id}:${updatedAt}`;
  useEffect(() => {
    if (!id) return;
    let live = true;
    void readContent(id, updatedAt).then((content) => { if (live) setFound({ key, content: content ?? undefined }); });
    return () => { live = false; };
  }, [id, key, updatedAt]);
  return found?.key === key ? found.content : null;
}

/** What the embed has to show, with a document's words read when its record leaves them out. */
export function useEmbedContent(embed: SpectraArtifactEmbed, near = true): Content {
  const source = embed.source;
  const content = useMemo(() => record(source?.snapshot?.content), [source?.snapshot?.content]);
  const missing =
    near &&
    source?.blueprintKey === "document" &&
    embed.state === "ready" &&
    embed.versionPolicy === "live" &&
    !embed.keptOn &&
    !(Array.isArray(content.blocks) && content.blocks.length) &&
    !content.tiptap;
  const artifactId = missing ? source.artifactId : null;
  const updatedAt = source?.updatedAt ?? 0;
  const [read, setRead] = useState<{ artifactId: string; content: Content } | null>(null);
  useEffect(() => {
    if (!artifactId) return;
    let live = true;
    void readContent(artifactId, updatedAt).then((found) => {
      if (live && found) setRead({ artifactId, content: found });
    });
    return () => {
      live = false;
    };
  }, [artifactId, updatedAt]);
  return artifactId && read?.artifactId === artifactId ? read.content : content;
}

/** The whole of each sheet and each table in a spreadsheet, as cells to choose. */
export function useSheetRanges(work: Pick<SpectraArtifact, "_id" | "updatedAt"> | null): Array<{ value: string; label: string; detail: string }> {
  const [found, setFound] = useState<{ key: string; ranges: ReturnType<typeof sheetRanges> } | null>(null);
  const id = work?._id ?? "";
  const updatedAt = work?.updatedAt ?? 0;
  const key = id ? `${id}:${updatedAt}` : "";
  useEffect(() => {
    if (!key) return;
    let live = true;
    void readContent(id, updatedAt).then((content) => {
      if (live) setFound({ key, ranges: sheetRanges(content) });
    });
    return () => {
      live = false;
    };
  }, [id, key, updatedAt]);
  return found && found.key === key ? found.ranges : [];
}

export function sheetRanges(content: Content | null) {
  const list = (value: unknown) => (Array.isArray(value) ? value.map(record) : []);
  return list(content?.sheets).flatMap((sheet) => {
    const name = typeof sheet.name === "string" && sheet.name ? sheet.name : "Sheet 1";
    const prefix = `${name}!`;
    let right = 0;
    let bottom = 0;
    for (const [address, value] of Object.entries(record(sheet.cells))) {
      const cell = record(value);
      const at = /^([A-Z]{1,3})([0-9]+)$/.exec(address);
      if (!at || (cell.value === undefined && !cell.formula)) continue;
      right = Math.max(right, [...at[1]!].reduce((column, letter) => column * 26 + letter.charCodeAt(0) - 64, 0));
      bottom = Math.max(bottom, Number(at[2]));
    }
    let letters = "";
    for (let column = right; column > 0; column = Math.floor((column - 1) / 26)) letters = String.fromCharCode(65 + ((column - 1) % 26)) + letters;
    const whole = right ? [{ value: `${prefix}A1:${letters}${bottom}`, label: name, detail: `A1:${letters}${bottom}` }] : [];
    const tables = list(sheet.tables).flatMap((table) =>
      typeof table.range === "string" && table.range
        ? [{ value: table.range.includes("!") ? table.range : `${prefix}${table.range}`, label: typeof table.name === "string" && table.name ? table.name : `Table in ${name}`, detail: table.range }]
        : [],
    );
    return [...whole, ...tables];
  });
}
