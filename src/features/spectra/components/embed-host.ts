"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from "react";
import { useMutation } from "convex/react";
import type { Editor } from "@tiptap/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { spectraBus } from "../events";
import type { SpectraCommandOutcome } from "../events/contracts";
import { TEXT_HOLDS_EMBEDS, textEmbedIds, textEmbeds, withoutTextEmbed } from "../../../../shared/text-embeds";
import { HOLDS_EMBEDS } from "./use-add-reference";

/*
 * What a text field needs to know of the artifact it is in: whether "@" finds
 * an artifact to embed there, and whether it then stands among the words
 * (a question, a card, a task) or beside them (a slide, a board).
 */

export type EmbedHost = { artifactId: string; /** The words themselves hold it. */ inText: boolean; /** It can be changed here, so "@" works. */ takes: boolean; /** Which embeds stand in its other fields, given what this one says. */ others: (own: string) => ReadonlySet<string> };

export const EmbedHostContext = createContext<EmbedHost | null>(null);
export const useEmbedHost = () => useContext(EmbedHostContext);

export function useEmbedHostOf(artifactId: string, type: string, changeable: boolean, content?: () => unknown): EmbedHost {
  const read = useRef(content);
  read.current = content;
  return useMemo(() => {
    const inText = TEXT_HOLDS_EMBEDS.has(type);
    const others = (own: string) => {
      const left = textEmbeds(read.current?.()).map(({ embedId }) => embedId);
      for (const { embedId } of textEmbeds(own)) if (left.includes(embedId)) left.splice(left.indexOf(embedId), 1);
      return new Set(left);
    };
    return { artifactId, inText, takes: changeable && (inText || HOLDS_EMBEDS.has(type)), others };
  }, [artifactId, changeable, type]);
}

/** An empty field's words, saying "@" works where it does. */
export const withEmbedHint = (words: string, host: EmbedHost | null) =>
  words && host?.takes ? `${words}${/[.?!]$/.test(words) ? "" : ","} @ for an artifact` : words;

/** The field written in last: what was found with "@" goes there, although the search has the keyboard by then. */
let writtenIn: Editor | null = null;

/** Lets a field of text take the artifact found for it. */
export function useFieldTakesEmbeds(editor: Editor | null, host: EmbedHost | null) {
  const on = Boolean(editor && host?.inText && host.takes);
  const hostId = host?.artifactId;
  useEffect(() => {
    if (!on || !editor) return;
    const here = () => { writtenIn = editor; };
    editor.on("focus", here);
    if (editor.isFocused) here();
    const stop = spectraBus.handle("reference.insert", async ({ hostWorkId, reference }) => {
      if (hostWorkId !== hostId || !reference || writtenIn !== editor || editor.isDestroyed || !editor.isEditable) return;
      // At once, not a frame later: what is written without the keyboard here isn't taken for the person's.
      editor.view.focus();
      if (!editor.commands.insertContent({ type: "spectraReference", attrs: reference })) throw new Error("The artifact could not be embedded here.");
      return { status: "completed", message: "Embedded." } satisfies SpectraCommandOutcome;
    });
    return () => {
      editor.off("focus", here);
      if (writtenIn === editor) writtenIn = null;
      stop();
    };
  }, [editor, hostId, on]);
}

/**
 * Keeps the records of the embeds in an artifact's text in step with the text:
 * one taken out (its words, its card or its question deleted, or an undo of
 * putting it in) is let go of, and one that comes back is taken up again.
 * `change` changes the text; `leaving` is for a change made another way.
 */
export function useTextEmbedRecords<Content>({ artifactId, type, readOnly, content, onChange }: { artifactId: string; type: string; readOnly: boolean; content: Content; onChange: (next: unknown) => void }): { change: (next: unknown) => void; leaving: (next: unknown) => void } {
  const on = TEXT_HOLDS_EMBEDS.has(type) && !readOnly;
  const remove = useMutation(api.artifactEmbeds.removeMany);
  const restore = useMutation(api.artifactEmbeds.restore);
  const now = useRef({ content, onChange });
  now.current = { content, onChange };
  const letGo = useRef(new Set<string>());

  const leaving = useCallback((next: unknown) => {
    if (!on) return;
    const left = new Set(textEmbedIds(next));
    const gone = textEmbedIds(now.current.content).filter((embedId) => !left.has(embedId));
    gone.forEach((embedId) => letGo.current.add(embedId));
    for (let at = 0; at < gone.length; at += 60) void remove({ containerId: artifactId, embedIds: gone.slice(at, at + 60) as Id<"artifactEmbeds">[] }).catch(() => undefined);
  }, [artifactId, on, remove]);
  const change = useCallback((next: unknown) => {
    leaving(next);
    now.current.onChange(next);
  }, [leaving]);

  useEffect(() => {
    if (!on || !letGo.current.size) return;
    for (const embedId of textEmbedIds(content)) if (letGo.current.delete(embedId)) void restore({ embedId: embedId as Id<"artifactEmbeds"> }).catch(() => undefined);
  }, [content, on, restore]);

  useEffect(() => {
    if (!on) return;
    return spectraBus.handle("reference.remove", ({ hostWorkId, embedId }) => {
      if (hostWorkId !== artifactId) return;
      const next = withoutTextEmbed(now.current.content, embedId);
      if (next !== now.current.content) change(next);
      return { status: "completed", message: "Embed removed." } satisfies SpectraCommandOutcome;
    });
  }, [artifactId, change, on]);

  return { change: on ? change : onChange, leaving };
}
