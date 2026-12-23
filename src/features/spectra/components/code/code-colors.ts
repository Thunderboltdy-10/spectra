import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

/*
 * The colours of code while it is written. CodeMirror's own are made for white
 * paper and can't be read on dark; these are Spectra's inks, which change with
 * the theme by themselves.
 */
export const codeColors = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: "var(--ink-violet)" },
    { tag: [t.string, t.special(t.string), t.regexp, t.inserted], color: "var(--ink-green)" },
    { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color, t.escape], color: "var(--ink-orange)" },
    { tag: [t.typeName, t.className, t.namespace, t.tagName, t.definition(t.variableName), t.function(t.variableName), t.function(t.propertyName)], color: "var(--ink-blue)" },
    { tag: [t.attributeName, t.propertyName, t.macroName, t.standard(t.variableName)], color: "color-mix(in oklab, var(--ink-blue) 62%, var(--text-primary))" },
    { tag: [t.comment, t.meta, t.processingInstruction, t.documentMeta], color: "var(--text-tertiary)", fontStyle: "italic" },
    { tag: [t.heading, t.strong], color: "var(--text-primary)", fontWeight: "600" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: [t.link, t.url], color: "var(--ink-blue)", textDecoration: "underline" },
    { tag: [t.deleted, t.invalid], color: "var(--ink-red)" },
  ]),
);
