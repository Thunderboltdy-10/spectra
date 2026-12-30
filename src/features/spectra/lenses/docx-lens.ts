import { Document, Paragraph, type Run, WML_NAMESPACE } from "@ariadng/office/docx";
import { comparePackageVerdicts as comparePackages } from "./package-verdicts";
import { changedStretch } from "./chrome-text";
import { parseXml, serializeNode, XmlElement, XmlText } from "@ariadng/office/xml";
import { OFFICE_ARCHIVE_LIMITS, prepareBoundedArchiveBytes } from "../../../../shared/parser-limits";
import { authoredSemanticValue, CELL_PARAGRAPH_BREAK, cellParagraphs } from "../../../../shared/document-projection.mjs";
import { firstNativeFontFamily } from "../office-fonts";
import { appendNoteReference, nativeNote, noteReferences, removeNativeNote, storyText, upsertNativeNote, wordElements, wordAttr, wordText } from "./docx-academic";
import { appendCommentBoundary, appendRevision, deleteNativeComment, hasUnsupportedRevision, nativeComment, supportedRevision, upsertNativeComment } from "./docx-academic-review";
import type { WordCommentData } from "./docx-academic-schema";
import { academicMappingParts, appendWordBibliography, appendWordCitation, bibliographyContainer, citationMappings, collectWordSources, projectAcademicFields, wordSourceParts, writeCitationMapping } from "./docx-citations";
import type { WordSource, WordCitationInline } from "./docx-citation-schema";
import { applyDocumentAcademicOperations } from "../commands/office/document-academic-operations";
import { chartMeaning } from "./document-chart";
import { equationLetters, equationWords, latexToEquation } from "./equation-interchange";
import { appendDocxChart, docxChartIn, updateDocxChart } from "./docx-charts";
import { stableHex, writtenBlockHex } from "./written-block-ids";
import { docxOperationsBetween } from "./document-projection";
import { crossReferenceAnchor, internalAnchor, isCrossReferenceAnchor } from "./word-bookmarks";
import { closeUpStyles, closesUp, docxStyleCatalogue, paragraphStyleRoles, wordListCounter } from "./docx-styles";
import { blockStyle, directFormatBlocks, styleParagraphValue } from "./direct-run-format";
import { CHROME_DISTANCE_TWIPS, MARGIN_TWIPS, MAX_PAGE_TWIPS, PAGE_SIZES_TWIPS, nearestMargins, nearestPaper, type PageGeometry } from "./page-geometry";
import type {
  LensCapabilitySet,
  LensCompatibilityProfile,
  LensExternalDiff,
  LensFidelityEntry,
  LensFidelityMap,
  LensOpenResult,
  LensPreservedCarry,
  SpectraLens,
} from "./types";
import {
  docxProjectionSchema,
  docxProjectionBlockSchema,
  docxInsertTableOperationSchema,
  type DocxParagraphFormat,
  type DocxProjection,
  type DocxProjectionBlock,
  type DocxRichInline,
  type DocxRunFormat,
  type DocxSemanticDelta,
} from "./projection-contracts";
import {
  collectWordComments,
  collectWordNotes,
  collectWordRevisions,
  revisionPlaceholderDetail,
  revisionPlaceholderLabel,
  type WordNote,
} from "./docx-word-review";

const W14_NAMESPACE =
  "http://schemas.microsoft.com/office/word/2010/wordml";
const OMML_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/math";
const DRAWINGML_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/main";
const WORDPROCESSING_DRAWING_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const OFFICE_RELATIONSHIP_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HYPERLINK_RELATIONSHIP =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
const HEADER_RELATIONSHIP =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header";
const FOOTER_RELATIONSHIP =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer";
const HEADER_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml";
const FOOTER_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml";

export type DocxNativePlaceholder = {
  id: string;
  label: string;
  detail: string;
  feature: string;
};

export type { DocxParagraphFormat, DocxProjection, DocxProjectionBlock, DocxRichInline, DocxRunFormat, DocxSemanticDelta } from "./projection-contracts";

export type DocxAssetResolver = (request: {
  assetId: string;
  mediaType: "image/png" | "image/jpeg";
  altText?: string;
}) => Promise<Uint8Array | undefined>;

export type DocxWriteOptions = {
  resolveAsset?: DocxAssetResolver;
};

export class DocxLensError extends Error {
  constructor(
    public readonly code:
      | "DOCX_PASSWORD_PROTECTED"
      | "DOCX_CORRUPT"
      | "DOCX_REGION_READ_ONLY"
      | "DOCX_UNSUPPORTED_EDIT"
      | "DOCX_TABLE_WRITE_UNSUPPORTED"
      | "DOCX_IDENTITY_AMBIGUOUS"
      | "DOCX_IDENTITY_UNSTABLE"
      | "DOCX_READBACK_MISMATCH"
      | "DOCX_KEEP_SPECTRA_WRITE_PENDING",
    message: string,
  ) {
    super(message);
    this.name = "DocxLensError";
  }
}

function isElement(value: { kind: string }): value is XmlElement {
  return value.kind === "element";
}

/** Every element under this one, in document order. */
function descendants(element: XmlElement): XmlElement[] {
  const found: XmlElement[] = [];
  const walk = (parent: XmlElement) => {
    for (const child of parent.children) {
      if (!isElement(child)) continue;
      found.push(child);
      walk(child);
    }
  };
  walk(element);
  return found;
}

function hasWml(element: XmlElement, ...names: string[]) {
  const wanted = new Set(names);
  // The local name is a field; the namespace is resolved through the
  // ancestors, so it is only asked of a name that matches.
  return [element, ...descendants(element)].some(
    (candidate) =>
      wanted.has(candidate.localName) &&
      candidate.namespaceUri() === WML_NAMESPACE,
  );
}

function serializedOmml(element: XmlElement) {
  const clone = element.clone();
  const namespaces = {
    m: OMML_NAMESPACE,
    w: WML_NAMESPACE,
    r: OFFICE_RELATIONSHIP_NAMESPACE,
    a: DRAWINGML_NAMESPACE,
  } as const;
  for (const [prefix, namespace] of Object.entries(namespaces))
    if (!clone.resolvePrefix(prefix))
      clone.setAttribute(`xmlns:${prefix}`, namespace);
  return serializeNode(clone);
}

function bytesLookEncrypted(payload: Uint8Array) {
  const compoundFileHeader = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  return compoundFileHeader.every((byte, index) => payload[index] === byte);
}

export async function sha256Payload(payload: Uint8Array) {
  const stable = Uint8Array.from(payload);
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", stable.buffer)),
  )
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function prospectiveParagraphId(paragraph: Paragraph, path: string) {
  const nativeId = paragraph.element.getAttributeNs(W14_NAMESPACE, "paraId");
  return nativeId?.toUpperCase() ?? stableHex(`spectra-docx:${path}`);
}

function paragraphRegionId(paragraph: Paragraph, path: string) {
  const nativeId = paragraph.element.getAttributeNs(W14_NAMESPACE, "paraId");
  return nativeId
    ? `docx:paragraph:${nativeId.toLowerCase()}`
    : `docx:paragraph:${prospectiveParagraphId(paragraph, path).toLowerCase()}`;
}

type NativeTableCell = {
  element: XmlElement;
  text(): string;
  paragraphElements(): readonly XmlElement[];
};
type NativeTableRow = { cells(): readonly NativeTableCell[] };
type NativeTable = {
  element: XmlElement;
  depth: number;
  rows(): readonly NativeTableRow[];
  rowCount(): number;
  columnCount(): number;
};
type FlowEntry = { element: XmlElement; carrier: XmlElement; path: string };

function shallowWmlChildren(root: XmlElement, name: string) {
  const found: XmlElement[] = [];
  const visit = (element: XmlElement) => {
    for (const child of element.elements()) {
      if (child.namespaceUri() === WML_NAMESPACE && child.localName === name) {
        found.push(child);
        continue;
      }
      if (child.namespaceUri() === WML_NAMESPACE && ["p", "tbl"].includes(child.localName)) continue;
      visit(child);
    }
  };
  visit(root);
  return found;
}

/** WordprocessingML property containers: their children describe text, never are text. */
const WML_PROPERTY_ELEMENTS = new Set(["pPr", "rPr", "sectPr", "tblPr", "tblGrid", "trPr", "tcPr", "tblPrEx"]);

function insideProperties(element: XmlElement, root: XmlElement) {
  for (let current: XmlElement | null = element; current && current !== root; current = current.parent)
    if (current.namespaceUri() === WML_NAMESPACE && WML_PROPERTY_ELEMENTS.has(current.localName)) return true;
  return false;
}

function projectedWmlText(root: XmlElement) {
  return [root, ...descendants(root)]
    .filter((element) => element.namespaceUri() === WML_NAMESPACE && !insideProperties(element, root))
    .map((element) => {
      if (element.localName === "t") return element.text();
      if (element.localName === "tab") return "\t";
      if (element.localName === "br" || element.localName === "cr") return "\n";
      return "";
    })
    .join("");
}

const OMML_PROPERTY_ELEMENTS = new Set([
  "accPr",
  "barPr",
  "borderBoxPr",
  "boxPr",
  "ctrlPr",
  "dPr",
  "eqArrPr",
  "fPr",
  "funcPr",
  "groupChrPr",
  "limLowPr",
  "limUppPr",
  "mPr",
  "naryPr",
  "phantPr",
  "radPr",
  "rPr",
  "sPrePr",
  "sSubPr",
  "sSubSupPr",
  "sSupPr",
]);

const OMML_SYMBOLS: Readonly<Record<string, string>> = {
  "〈": "\\langle{}",
  "〉": "\\rangle{}",
  "\u2329": "\\langle{}",
  "\u232A": "\\rangle{}",
  "α": "\\alpha{}",
  "β": "\\beta{}",
  "γ": "\\gamma{}",
  "δ": "\\delta{}",
  "ϵ": "\\epsilon{}",
  "ε": "\\varepsilon{}",
  "ζ": "\\zeta{}",
  "η": "\\eta{}",
  "θ": "\\theta{}",
  "ϑ": "\\vartheta{}",
  "ι": "\\iota{}",
  "κ": "\\kappa{}",
  "λ": "\\lambda{}",
  "μ": "\\mu{}",
  "ν": "\\nu{}",
  "ξ": "\\xi{}",
  "ο": "o",
  "π": "\\pi{}",
  "ϖ": "\\varpi{}",
  "ρ": "\\rho{}",
  "ϱ": "\\varrho{}",
  "σ": "\\sigma{}",
  "ς": "\\varsigma{}",
  "τ": "\\tau{}",
  "υ": "\\upsilon{}",
  "φ": "\\phi{}",
  "ϕ": "\\varphi{}",
  "χ": "\\chi{}",
  "ψ": "\\psi{}",
  "ω": "\\omega{}",
  "Γ": "\\Gamma{}",
  "Δ": "\\Delta{}",
  "Θ": "\\Theta{}",
  "Λ": "\\Lambda{}",
  "Ξ": "\\Xi{}",
  "Π": "\\Pi{}",
  "Σ": "\\Sigma{}",
  "Υ": "\\Upsilon{}",
  "Φ": "\\Phi{}",
  "Ψ": "\\Psi{}",
  "Ω": "\\Omega{}",
  "∞": "\\infty{}",
  "≠": "\\ne{}",
  "≤": "\\le{}",
  "≥": "\\ge{}",
  "≈": "\\approx{}",
  "≡": "\\equiv{}",
  "∈": "\\in{}",
  "∉": "\\notin{}",
  "∋": "\\ni{}",
  "⊂": "\\subset{}",
  "⊆": "\\subseteq{}",
  "⊃": "\\supset{}",
  "⊇": "\\supseteq{}",
  "∪": "\\cup{}",
  "∩": "\\cap{}",
  "∅": "\\varnothing{}",
  "∀": "\\forall{}",
  "∃": "\\exists{}",
  "∄": "\\nexists{}",
  "¬": "\\neg{}",
  "∧": "\\land{}",
  "∨": "\\lor{}",
  "⇒": "\\Rightarrow{}",
  "⇔": "\\Leftrightarrow{}",
  "⇏": "\\nRightarrow{}",
  "→": "\\to{}",
  "←": "\\leftarrow{}",
  "⟶": "\\longrightarrow{}",
  "⟵": "\\longleftarrow{}",
  "⟷": "\\longleftrightarrow{}",
  "↦": "\\mapsto{}",
  "↻": "\\circlearrowright{}",
  "⋩": "\\gneqq{}",
  "∂": "\\partial{}",
  "∇": "\\nabla{}",
  "±": "\\pm{}",
  "∓": "\\mp{}",
  "×": "\\times{}",
  "÷": "\\div{}",
  "⋅": "\\cdot{}",
  "·": "\\cdot{}",
  "…": "\\ldots{}",
  "′": "'",
  "″": "''",
  "∘": "\\circ{}",
  "∶": "\\mathbin{:}",
  "⁡": "",
  "〖": "",
  "〗": "",
  "−": "-",
  "ℂ": "\\mathbb{C}",
  "ℍ": "\\mathbb{H}",
  "ℕ": "\\mathbb{N}",
  "ℙ": "\\mathbb{P}",
  "ℚ": "\\mathbb{Q}",
  "ℝ": "\\mathbb{R}",
  "ℤ": "\\mathbb{Z}",
};

function ommlTextToLatex(value: string, equationArray = false, functionNames = true) {
  const normalized = value.replace(/[^\S\u2003]+/gu, " ");
  let latex = "";
  for (const character of normalized) {
    const symbol = OMML_SYMBOLS[character];
    if (symbol !== undefined) {
      latex += symbol;
      continue;
    }
    if (character === " " || character === "\u2003") {
      latex += character === " " ? "\\," : "\\quad{}";
      continue;
    }
    if (character === "\\") {
      latex += "\\backslash{}";
      continue;
    }
    if ("%#{}".includes(character) || (character === "&" && !equationArray)) {
      latex += `\\${character}`;
      continue;
    }
    latex += character;
  }
  if (!functionNames) return latex;
  return latex.replace(
    /\b(sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|log|ln|exp|min|max|det|gcd)\b/g,
    // Closed with {} so the next run's text can't fuse onto the command ("\sin" then "x" is not "\sinx").
    (_match, name: string) => `\\${name}{}`,
  );
}

function ommlChild(element: XmlElement, localName: string) {
  return element.find(OMML_NAMESPACE, localName);
}

function ommlChildren(element: XmlElement, localName: string) {
  return element.findAll(OMML_NAMESPACE, localName);
}

function ommlValue(
  element: XmlElement | undefined,
  localName: string,
  fallback = "",
) {
  if (!element) return fallback;
  const property = [element, ...descendants(element)].find(
    (candidate) =>
      candidate.namespaceUri() === OMML_NAMESPACE &&
      candidate.localName === localName,
  );
  return (
    property?.getAttributeNs(OMML_NAMESPACE, "val") ??
    property?.getAttribute("m:val") ??
    property?.getAttribute("val") ??
    fallback
  );
}

function latexGroup(value: string) {
  return `{${value || "\\,"}}`;
}

function latexDelimiter(value: string) {
  if (!value || value === ".") return ".";
  const mapped: Record<string, string> = {
    "(": "(",
    ")": ")",
    "[": "[",
    "]": "]",
    "{": "\\{",
    "}": "\\}",
    "|": "|",
    "‖": "\\Vert",
    "⟨": "\\langle",
    "⟩": "\\rangle",
    // Word's equation editor often writes the CJK or technical angle brackets.
    "〈": "\\langle",
    "〉": "\\rangle",
    "\u2329": "\\langle",
    "\u232A": "\\rangle",
    "❬": "\\langle",
    "❭": "\\rangle",
    "∣": "|",
    "∥": "\\Vert",
    "⌈": "\\lceil",
    "⌉": "\\rceil",
    "⌊": "\\lfloor",
    "⌋": "\\rfloor",
    "〖": "(",
    "〗": ")",
  };
  // The native property is the delimiter identity. Do not silently turn an
  // unfamiliar native delimiter into parentheses; the untouched subtree can
  // still be preserved, and a future explicit edit can reject it honestly.
  return mapped[value] ?? value;
}

/** Delimiters \left and \right accept; any other is written beside the group as a character. */
const SIZED_DELIMITER = /^(?:[()[\]|./]|\\[{}]|\\(?:Vert|vert|langle|rangle|lceil|rceil|lfloor|rfloor|uparrow|downarrow|updownarrow|Uparrow|Downarrow|Updownarrow|backslash))$/u;

function naryOperator(value: string) {
  const mapped: Record<string, string> = {
    "∫": "\\int",
    "∬": "\\iint",
    "∭": "\\iiint",
    "∮": "\\oint",
    "∑": "\\sum",
    "∏": "\\prod",
    "∐": "\\coprod",
    "⋃": "\\bigcup",
    "⋂": "\\bigcap",
    "⋁": "\\bigvee",
    "⋀": "\\bigwedge",
    "⨁": "\\bigoplus",
    "⨂": "\\bigotimes",
    "⨀": "\\bigodot",
    "⨄": "\\biguplus",
    "⨆": "\\bigsqcup",
    "∯": "\\oiint",
    "∰": "\\oiiint",
  };
  return mapped[value] ?? ommlTextToLatex(value || "∫");
}

const OMML_MATRIX_ENVIRONMENTS: Readonly<Record<string, string>> = {
  "()": "pmatrix",
  "[]": "bmatrix",
  "\\{\\}": "Bmatrix",
  "||": "vmatrix",
  "\\Vert\\Vert": "Vmatrix",
};

/** Function names LaTeX knows by command; any other name is written as an operator name. */
const OMML_FUNCTION_NAMES = new Set([
  "sin", "cos", "tan", "cot", "sec", "csc", "sinh", "cosh", "tanh", "coth", "csch", "sech",
  "arcsin", "arccos", "arctan", "log", "ln", "lg", "exp", "min", "max", "det", "gcd", "lim",
  "sup", "inf", "arg", "deg", "dim", "ker", "hom", "Pr", "limsup", "liminf",
]);

const ommlSwitch = (properties: XmlElement | undefined, name: string) => {
  const property = properties?.elements().find((child) => child.localName === name);
  return Boolean(property) && !["0", "false", "off"].includes(property!.getAttributeNs(property!.namespaceUri() ?? "", "val") ?? "1");
};

/** A run's letters in the look Word gives them: words, upright units, bold vectors. */
function renderOmmlRun(element: XmlElement, equationArray: boolean): string | undefined {
  const properties = ommlChild(element, "rPr");
  if (!properties) return undefined;
  const parts = element.elements().filter((child) => child.localName !== "rPr");
  if (parts.some((child) => child.namespaceUri() !== OMML_NAMESPACE || child.localName !== "t")) return undefined;
  const text = parts.map((part) => part.text()).join("");
  if (!/\p{L}/u.test(text) || (equationArray && text.includes("&")) || OMML_FUNCTION_NAMES.has(text.trim())) return undefined;
  if (ommlSwitch(properties, "nor")) {
    const word = element.find(WML_NAMESPACE, "rPr");
    return equationWords(text.replace(/\s+/gu, " "), ommlSwitch(word, "b") ? "boldText" : ommlSwitch(word, "i") ? "italicText" : "text");
  }
  const letters = (pattern: RegExp, style: Parameters<typeof equationLetters>[1]) => {
    let latex = "";
    let end = 0;
    for (const match of text.matchAll(pattern)) {
      latex += ommlTextToLatex(text.slice(end, match.index), equationArray);
      const spelled = ommlTextToLatex(match[0], equationArray, false);
      latex += style === "upright" && OMML_FUNCTION_NAMES.has(match[0]) ? ommlTextToLatex(match[0], equationArray) : equationLetters(spelled, style);
      end = match.index + match[0].length;
    }
    return latex + ommlTextToLatex(text.slice(end), equationArray);
  };
  const script = ommlValue(properties, "scr");
  if (script === "script") return letters(/[A-Z]+/gu, "script");
  if (script === "fraktur") return letters(/[A-Za-z]+/gu, "fraktur");
  if (script === "sans-serif") return letters(/[A-Za-z0-9]+/gu, "sans");
  if (script === "monospace") return letters(/[A-Za-z0-9]+/gu, "mono");
  const style = ommlValue(properties, "sty");
  if (style === "p") return letters(/[A-Za-z]+/gu, "upright");
  if (style === "b") return letters(/[A-Za-z0-9]+/gu, "bold");
  if (style === "bi") return letters(/[\p{L}0-9]+/gu, "boldItalic");
  return undefined;
}

function renderOmmlElement(element: XmlElement, equationArray = false): string {
  if (element.namespaceUri() !== OMML_NAMESPACE) return "";
  const renderSlot = (name: string) => {
    const slot = ommlChild(element, name);
    return slot ? renderOmmlElement(slot, equationArray) : "";
  };
  const renderChildren = () =>
    element
      .elements()
      .map((child) => renderOmmlElement(child, equationArray))
      .join("");

  if (element.localName === "t") return ommlTextToLatex(element.text(), equationArray);
  if (element.localName === "r") return renderOmmlRun(element, equationArray) ?? renderChildren();
  if (element.localName === "alnAt") return "&";
  if (OMML_PROPERTY_ELEMENTS.has(element.localName)) return "";
  if (
    [
      "oMath",
      "oMathPara",
      "r",
      "e",
      "num",
      "den",
      "sub",
      "sup",
      "deg",
      "fName",
      "lim",
    ].includes(element.localName)
  )
    return renderChildren();

  // An empty base (scripts set before what follows them) stays empty.
  const scriptBase = () => `{${renderSlot("e")}}`;
  if (element.localName === "sSup")
    return `${scriptBase()}^{${renderSlot("sup")}}`;
  if (element.localName === "sSub")
    return `${scriptBase()}_{${renderSlot("sub")}}`;
  if (element.localName === "sSubSup")
    return `${scriptBase()}_{${renderSlot("sub")}}^{${renderSlot("sup")}}`;
  if (element.localName === "sPre")
    return `{}_{${renderSlot("sub")}}^{${renderSlot("sup")}}${latexGroup(renderSlot("e"))}`;
  if (element.localName === "f") {
    const numerator = renderSlot("num");
    const denominator = renderSlot("den");
    const fractionType = ommlValue(ommlChild(element, "fPr"), "type", "bar");
    if (fractionType === "noBar") return `\\binom{${numerator}}{${denominator}}`;
    if (fractionType === "skw" || fractionType === "lin")
      return `${latexGroup(numerator)}/${latexGroup(denominator)}`;
    return `\\frac{${numerator}}{${denominator}}`;
  }
  if (element.localName === "rad") {
    const degree = renderSlot("deg");
    const base = renderSlot("e");
    return degree ? `\\sqrt[${degree}]{${base}}` : `\\sqrt{${base}}`;
  }
  if (element.localName === "d") {
    const properties = ommlChild(element, "dPr");
    const beginning = latexDelimiter(ommlValue(properties, "begChr", "("));
    const ending = latexDelimiter(ommlValue(properties, "endChr", ")"));
    const separator = ommlTextToLatex(ommlValue(properties, "sepChr", ","));
    const entries = ommlChildren(element, "e").map((entry) => renderOmmlElement(entry));
    const matrix = entries.length === 1
      ? entries[0]!.match(/^\\begin\{matrix\}([\s\S]*)\\end\{matrix\}$/u)
      : null;
    if (matrix) {
      const environment = OMML_MATRIX_ENVIRONMENTS[`${beginning}${ending}`];
      if (environment) return `\\begin{${environment}}${matrix[1]}\\end{${environment}}`;
    }
    // A brace that opens and never closes, around stacked lines, is a cases block.
    const lines = entries.length === 1 && beginning === "\\{" && ending === "."
      ? entries[0]!.match(/^\\begin\{aligned\}([\s\S]*)\\end\{aligned\}$/u)
      : null;
    if (lines) return `\\begin{cases}${lines[1]}\\end{cases}`;
    // A pair of round brackets holding one bar-less fraction is a binomial coefficient.
    const only = entries.length === 1 ? ommlChildren(element, "e")[0]?.elements().filter((child) => child.namespaceUri() === OMML_NAMESPACE) : undefined;
    if (beginning === "(" && ending === ")" && only?.length === 1 && only[0]!.localName === "f"
      && ommlValue(ommlChild(only[0]!, "fPr"), "type", "bar") === "noBar")
      return entries[0]!;
    // A command delimiter (\langle) needs a space before the letter that follows it.
    const spaced = (delimiter: string) => (/^\\[A-Za-z]+$/u.test(delimiter) ? `${delimiter} ` : delimiter);
    const body = entries.join(` ${separator} `);
    if (!SIZED_DELIMITER.test(beginning) || !SIZED_DELIMITER.test(ending)) {
      const literal = (delimiter: string) => (delimiter === "." ? "" : SIZED_DELIMITER.test(delimiter) ? delimiter : ommlTextToLatex(delimiter));
      return `${literal(beginning)}${body}${literal(ending)}`;
    }
    return `\\left${spaced(beginning)}${body}\\right${spaced(ending)}`;
  }
  if (element.localName === "nary") {
    const properties = ommlChild(element, "naryPr");
    const operator = naryOperator(ommlValue(properties, "chr", "∫"));
    const subscript = renderSlot("sub");
    const superscript = renderSlot("sup");
    const base = renderSlot("e");
    return `${operator}${subscript ? `_{${subscript}}` : ""}${superscript ? `^{${superscript}}` : ""}${base ? latexGroup(base) : ""}`;
  }
  if (element.localName === "m") {
    const rows = ommlChildren(element, "mr").map((row) =>
      ommlChildren(row, "e").map((cell) => renderOmmlElement(cell)).join(" & "),
    );
    return `\\begin{matrix}${rows.join(" \\\\ ")}\\end{matrix}`;
  }
  if (element.localName === "eqArr") {
    const rows = ommlChildren(element, "e").map((row) => renderOmmlElement(row, true));
    return `\\begin{aligned}${rows.join(" \\\\ ")}\\end{aligned}`;
  }
  if (element.localName === "func") {
    // The name may wear scripts (log₂, sin²) or a limit set under it (lim over x→0).
    const fName = ommlChild(element, "fName");
    const dressed = fName
      ?.elements()
      .find((child) => child.namespaceUri() === OMML_NAMESPACE && ["limLow", "limUpp", "sSub", "sSup", "sSubSup"].includes(child.localName));
    const nameElement = dressed ? ommlChild(dressed, "e") : fName;
    const rawName = nameElement
      ? [nameElement, ...descendants(nameElement)]
          .filter((candidate) => candidate.namespaceUri() === OMML_NAMESPACE && candidate.localName === "t")
          .map((candidate) => candidate.text())
          .join("")
          .trim()
      : "";
    const slotOf = (name: string) => {
      const slot = dressed ? ommlChild(dressed, name) : undefined;
      return slot ? renderOmmlElement(slot, equationArray) : "";
    };
    const scripts = !dressed
      ? ""
      : dressed.localName === "limLow"
        ? `_{${slotOf("lim")}}`
        : dressed.localName === "limUpp"
          ? `^{${slotOf("lim")}}`
          : `${dressed.localName !== "sSup" ? `_{${slotOf("sub")}}` : ""}${dressed.localName !== "sSub" ? `^{${slotOf("sup")}}` : ""}`;
    const name = OMML_FUNCTION_NAMES.has(rawName)
      ? `\\${rawName}`
      : `\\operatorname{${rawName.replace(/[^A-Za-z0-9 ]/g, "") || "f"}}`;
    return `${name}${scripts}${latexGroup(renderSlot("e"))}`;
  }
  if (element.localName === "bar") {
    const position = ommlValue(ommlChild(element, "barPr"), "pos", "top");
    return position === "bot"
      ? `\\underline{${renderSlot("e")}}`
      : `\\overline{${renderSlot("e")}}`;
  }
  if (element.localName === "acc") {
    const character = ommlValue(ommlChild(element, "accPr"), "chr", "̂");
    const commands: Record<string, string> = {
      "̂": "hat",
      "̌": "check",
      "̃": "tilde",
      "̄": "bar",
      "̅": "bar",
      "̇": "dot",
      "̈": "ddot",
      "⃗": "vec",
      "́": "acute",
      "̀": "grave",
      "̆": "breve",
      "̊": "mathring",
      "⃛": "dddot",
      "⃖": "overleftarrow",
      "⃡": "overleftrightarrow",
    };
    const command = commands[character];
    return command
      ? `\\${command}{${renderSlot("e")}}`
      : `\\overset{${ommlTextToLatex(character)}}{${renderSlot("e")}}`;
  }
  if (element.localName === "groupChr") {
    const properties = ommlChild(element, "groupChrPr");
    const character = ommlValue(properties, "chr", "⏟");
    const position = ommlValue(properties, "pos", "bot");
    const base = renderSlot("e");
    if (character === "⏞" || (character === "⏟" && position === "top"))
      return `\\overbrace{${base}}`;
    if (character === "⏟") return `\\underbrace{${base}}`;
    return position === "top"
      ? `\\overset{${ommlTextToLatex(character)}}{${base}}`
      : `\\underset{${ommlTextToLatex(character)}}{${base}}`;
  }
  if (element.localName === "limLow")
    return `${latexGroup(renderSlot("e"))}_{${renderSlot("lim")}}`;
  if (element.localName === "limUpp")
    return `${latexGroup(renderSlot("e"))}^{${renderSlot("lim")}}`;
  if (element.localName === "borderBox")
    return `\\boxed{${renderSlot("e")}}`;
  if (["box", "phant"].includes(element.localName)) return renderSlot("e");
  return renderChildren();
}

export function ommlToLatex(element: XmlElement) {
  return renderOmmlElement(element).trim();
}

function positiveInteger(value: string | undefined) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

const CHART_NAMESPACE = "http://schemas.openxmlformats.org/drawingml/2006/chart";

/**
 * The charts drawn in a paragraph: their part and size. Spectra shows them and
 * never writes them; the drawing run stays as Word wrote it.
 */
const DIAGRAM_NAMESPACE = "http://schemas.openxmlformats.org/drawingml/2006/diagram";
const VML_NAMESPACE = "urn:schemas-microsoft-com:vml";
const EMU_PER_POINT = 12_700;
const WORD_OBJECT_TEXT_LIMIT = 2_000;

/** Word-only content Spectra shows but does not edit: charts, text boxes, SmartArt and embedded objects. */
export type WordObject = {
  partName?: string;
  kind?: "textBox" | "smartArt" | "object";
  text?: string;
  widthEmu: number;
  heightEmu: number;
};

function insideFallback(element: XmlElement, stop: XmlElement) {
  for (let node = element.parent; node && node !== stop; node = node.parent)
    if (node.localName === "Fallback" || node.localName === "txbxContent") return true;
  return false;
}

function textBoxText(element: XmlElement) {
  const box = descendants(element).find((candidate) => candidate.namespaceUri() === WML_NAMESPACE && candidate.localName === "txbxContent");
  if (!box) return undefined;
  const lines = box.elements()
    .filter((child) => child.namespaceUri() === WML_NAMESPACE && child.localName === "p")
    .map((line) => descendants(line).filter((node) => node.namespaceUri() === WML_NAMESPACE && node.localName === "t").map((node) => node.text()).join(""));
  return lines.join("\n").trim().slice(0, WORD_OBJECT_TEXT_LIMIT);
}

/** A VML shape's size from its style ("width:120pt;height:40pt"). */
function vmlSize(element: XmlElement) {
  const shape = descendants(element).find((candidate) => candidate.namespaceUri() === VML_NAMESPACE && ["shape", "rect", "roundrect"].includes(candidate.localName));
  const style = shape?.getAttribute("style") ?? "";
  const length = (name: string) => {
    const match = new RegExp(String.raw`(?:^|;)\s*${name}\s*:\s*([\d.]+)(pt|in|px|cm|mm)?`, "iu").exec(style);
    if (!match) return 0;
    const value = Number(match[1]);
    const unit = (match[2] ?? "px").toLowerCase();
    const points = unit === "pt" ? value : unit === "in" ? value * 72 : unit === "cm" ? value * 72 / 2.54 : unit === "mm" ? value * 72 / 25.4 : value * 0.75;
    return Math.round(points * EMU_PER_POINT);
  };
  return { widthEmu: length("width"), heightEmu: length("height") };
}

/**
 * The Word-only objects in a paragraph, in reading order. A chart names its
 * part so it can be drawn; the others carry their kind (and a text box its
 * words) and show as a frame at their real size. Fallback copies Word keeps
 * for older readers are not counted twice.
 */
export function wordChartsIn(document: Document, paragraph: XmlElement): WordObject[] {
  const sized = (object: Omit<WordObject, "widthEmu" | "heightEmu">, widthEmu: number, heightEmu: number, fallback: [number, number]): WordObject => ({
    ...object,
    widthEmu: Number.isInteger(widthEmu) && widthEmu > 0 ? widthEmu : fallback[0],
    heightEmu: Number.isInteger(heightEmu) && heightEmu > 0 ? heightEmu : fallback[1],
  });
  return descendants(paragraph).flatMap((element): WordObject[] => {
    if (element.namespaceUri() !== WML_NAMESPACE || insideFallback(element, paragraph)) return [];
    if (element.localName === "drawing") {
      const extent = descendants(element).find((candidate) => candidate.namespaceUri() === WORDPROCESSING_DRAWING_NAMESPACE && candidate.localName === "extent");
      const widthEmu = Number(extent?.getAttribute("cx"));
      const heightEmu = Number(extent?.getAttribute("cy"));
      const reference = descendants(element).find((candidate) => candidate.namespaceUri() === CHART_NAMESPACE && candidate.localName === "chart");
      const relationshipId = reference?.getAttributeNs(OFFICE_RELATIONSHIP_NAMESPACE, "id");
      if (relationshipId) {
        const part = document.office.package.relatedPart(document.office.mainPart, relationshipId);
        if (!part || !/^\/word\/charts\/chart\d{1,5}\.xml$/iu.test(part.name)) return [];
        return [sized({ partName: part.name }, widthEmu, heightEmu, [5_486_400, 3_200_400])];
      }
      if (descendants(element).some((candidate) => candidate.namespaceUri() === DIAGRAM_NAMESPACE && candidate.localName === "relIds"))
        return [sized({ kind: "smartArt" }, widthEmu, heightEmu, [5_486_400, 3_200_400])];
      const text = textBoxText(element);
      if (text !== undefined) return [sized({ kind: "textBox", text }, widthEmu, heightEmu, [2_743_200, 914_400])];
      return [];
    }
    if (element.localName === "pict" || element.localName === "object") {
      const { widthEmu, heightEmu } = vmlSize(element);
      const text = textBoxText(element);
      if (text !== undefined) return [sized({ kind: "textBox", text }, widthEmu, heightEmu, [2_743_200, 914_400])];
      if (element.localName === "object") return [sized({ kind: "object" }, widthEmu, heightEmu, [1_828_800, 1_371_600])];
    }
    return [];
  });
}

function imageOccurrenceId(drawing: XmlElement) {
  const docPr = descendants(drawing).find(
    (candidate) =>
      candidate.namespaceUri() === WORDPROCESSING_DRAWING_NAMESPACE &&
      candidate.localName === "docPr",
  );
  const nativeId = docPr?.getAttribute("id")?.trim();
  return nativeId
    ? `docpr:${nativeId}`
    : `drawing:${stableHex(serializeNode(drawing))}`;
}

function nativeImageContent(
  document: Document,
  drawing: XmlElement,
): DocxRichInline[] {
  const placement = descendants(drawing).some(
    (candidate) =>
      candidate.namespaceUri() === WORDPROCESSING_DRAWING_NAMESPACE &&
      candidate.localName === "anchor",
  )
    ? "anchored"
    : "inline";
  const extent = descendants(drawing).find(
    (candidate) =>
      candidate.namespaceUri() === WORDPROCESSING_DRAWING_NAMESPACE &&
      candidate.localName === "extent",
  );
  const properties = descendants(drawing).find(
    (candidate) =>
      candidate.namespaceUri() === WORDPROCESSING_DRAWING_NAMESPACE &&
      candidate.localName === "docPr",
  );
  const widthEmu = positiveInteger(extent?.getAttribute("cx"));
  const heightEmu = positiveInteger(extent?.getAttribute("cy"));
  const altText =
    properties?.getAttribute("descr")?.trim() ||
    properties?.getAttribute("title")?.trim() ||
    properties?.getAttribute("name")?.trim() ||
    "Word image";
  const cropElement = descendants(drawing).find(
    (candidate) =>
      candidate.namespaceUri() === DRAWINGML_NAMESPACE &&
      candidate.localName === "srcRect",
  );
  const crop = cropElement
    ? Object.fromEntries(
        (["l", "t", "r", "b"] as const).flatMap((axis) => {
          const value = Number(cropElement.getAttribute(axis));
          return Number.isFinite(value) && value >= 0 && value <= 100000
            ? [[{ l: "left", t: "top", r: "right", b: "bottom" }[axis], value / 100000]]
            : [];
        }),
      )
    : undefined;
  return descendants(drawing).flatMap((candidate) => {
    if (
      candidate.namespaceUri() !== DRAWINGML_NAMESPACE ||
      candidate.localName !== "blip"
    )
      return [];
    const relationshipId = candidate.getAttributeNs(
      OFFICE_RELATIONSHIP_NAMESPACE,
      "embed",
    );
    if (!relationshipId) return [];
    const part = document.office.package.relatedPart(
      document.office.mainPart,
      relationshipId,
    );
    if (
      !part ||
      !part.name.toLowerCase().startsWith("/word/media/") ||
      !["image/png", "image/jpeg"].includes(part.contentType.toLowerCase())
    )
      return [];
    return [
      {
        kind: "image" as const,
        occurrenceId: imageOccurrenceId(drawing),
        partName: part.name,
        mediaType: part.contentType.toLowerCase() as "image/png" | "image/jpeg",
        altText,
        ...(widthEmu ? { widthEmu } : {}),
        ...(heightEmu ? { heightEmu } : {}),
        placement,
        ...(crop && Object.keys(crop).length ? { crop } : {}),
      },
    ];
  });
}

function imageDrawing(
  document: Document,
  root: XmlElement,
  partName: string,
  occurrenceId?: string,
) {
  return descendants(root).find(
    (candidate) =>
      candidate.namespaceUri() === WML_NAMESPACE &&
      candidate.localName === "drawing" &&
      nativeImageContent(document, candidate).some(
        (image) =>
          image.kind === "image" &&
          image.partName === partName &&
          (!occurrenceId || image.occurrenceId === occurrenceId),
      ),
  );
}

function mergeRichText(content: DocxRichInline[]) {
  const merged: DocxRichInline[] = [];
  for (const item of content) {
    if (!item.kind || (item.kind === "text" && !item.text)) continue;
    const previous = merged.at(-1);
    if (
      item.kind === "text" &&
      previous?.kind === "text" &&
      JSON.stringify(item.format ?? null) === JSON.stringify(previous.format ?? null) &&
      item.href === previous.href
    ) {
      previous.text += item.text;
      continue;
    }
    merged.push(item);
  }
  return merged;
}

const BULLET_FONT = /^(?:symbol|wingdings(?: d)?|webdings)$/i;

function runVerticalAlign(run: Run): "superscript" | "subscript" | undefined {
  const value = run.element
    .find(WML_NAMESPACE, "rPr")
    ?.find(WML_NAMESPACE, "vertAlign")
    ?.getAttributeNs(WML_NAMESPACE, "val");
  return value === "superscript" || value === "subscript" ? value : undefined;
}

/**
 * A run's formatting as Word shows its text. The office library lets a list
 * level's `w:rPr` (a bold "1.", a Symbol bullet) fall through to the item's
 * words; in Word it formats only the number. Resolve with numbering switched
 * off for the moment of the read, then put the paragraph back exactly.
 */
function textRunFormat(run: Run): ReturnType<Run["format"]> {
  let paragraph = run.element.parent;
  while (paragraph && !(paragraph.localName === "p" && paragraph.namespaceUri() === WML_NAMESPACE)) paragraph = paragraph.parent;
  const properties = paragraph?.find(WML_NAMESPACE, "pPr");
  // Numbering reaches a paragraph through its own numPr or its style.
  const plain = !paragraph || !properties || !(properties.find(WML_NAMESPACE, "numPr") || properties.find(WML_NAMESPACE, "pStyle"));
  // With numbering off, a run's look depends only on its paragraph's style and
  // its own properties (and the styles part, fixed while a projection runs).
  let top: XmlElement | null = paragraph ?? run.element;
  while (top?.parent) top = top.parent;
  const cache = top ? runFormatCaches.get(top) : undefined;
  const key = cache
    ? `${plain ? 1 : 0}|${properties?.find(WML_NAMESPACE, "pStyle")?.getAttributeNs(WML_NAMESPACE, "val") ?? ""}|${(() => {
        const rPr = run.element.find(WML_NAMESPACE, "rPr");
        return rPr ? serializeNode(rPr) : "";
      })()}`
    : "";
  const known = cache?.get(key);
  if (known) return { ...known };
  const resolved = plain ? run.format() : textRunFormatWithoutNumbering(run, properties!);
  cache?.set(key, resolved);
  return cache ? { ...resolved } : resolved;
}

/** Run formats resolved during one projection pass, by the part's root element. */
const runFormatCaches = new WeakMap<XmlElement, Map<string, ReturnType<Run["format"]>>>();

function textRunFormatWithoutNumbering(run: Run, properties: XmlElement): ReturnType<Run["format"]> {
  const original = properties.find(WML_NAMESPACE, "numPr");
  const off = new XmlElement("numPr", properties.prefix);
  properties.insertBefore(off, original ?? properties.children[0] ?? null);
  const numId = new XmlElement("numId", properties.prefix);
  off.appendChild(numId);
  numId.setAttributeNs(WML_NAMESPACE, "val", "0");
  if (original) properties.removeChild(original);
  try {
    return run.format();
  } finally {
    if (original) properties.insertBefore(original, off);
    properties.removeChild(off);
  }
}

function compactRunFormat(run: Run): DocxRunFormat | undefined {
  const resolved = textRunFormat(run);
  const format: DocxRunFormat = {
    ...(resolved.bold ? { bold: true } : {}),
    ...(resolved.italic ? { italic: true } : {}),
    ...(resolved.strike ? { strike: true } : {}),
    ...(resolved.underline !== null ? { underline: true } : {}),
    // A list level's bullet font (Symbol, Wingdings) resolves onto its runs.
    ...(resolved.font && !(BULLET_FONT.test(resolved.font) && !run.element.find(WML_NAMESPACE, "rPr")?.find(WML_NAMESPACE, "rFonts"))
      ? { fontFamily: resolved.font } : {}),
    ...(resolved.sizePt ? { fontSizePoints: resolved.sizePt } : {}),
    ...(resolved.color ? { color: resolved.color } : {}),
    ...(resolved.highlight ? { highlight: resolved.highlight } : {}),
    ...(runVerticalAlign(run) ? { verticalAlign: runVerticalAlign(run) } : {}),
    ...(resolved.smallCaps ? { smallCaps: true } : {}),
    ...(resolved.caps ? { allCaps: true } : {}),
  };
  const shading = run.element
    .find(WML_NAMESPACE, "rPr")
    ?.find(WML_NAMESPACE, "shd")
    ?.getAttributeNs(WML_NAMESPACE, "fill");
  if (shading && shading.toLowerCase() !== "auto") format.shading = shading.toUpperCase();
  return Object.keys(format).length ? format : undefined;
}

function hyperlinkHref(document: Document, element: XmlElement) {
  const relationshipId = element.getAttributeNs(
    OFFICE_RELATIONSHIP_NAMESPACE,
    "id",
  );
  // A link to a place in this document: Word's cross-reference to a bookmark.
  const anchor = element.getAttributeNs(WML_NAMESPACE, "anchor");
  if (!relationshipId) return anchor && internalAnchor(`#${anchor}`) ? `#${anchor}` : undefined;
  const relationship = document.office.mainPart.relationships().byId(relationshipId);
  if (!relationship || relationship.type !== HYPERLINK_RELATIONSHIP || relationship.targetMode !== "External")
    return undefined;
  return /^(?:https?:|mailto:)/i.test(relationship.target)
    ? relationship.target
    : undefined;
}

type NativeFieldInline = Extract<DocxRichInline, { kind: "field" }>;

/** Largest field (its runs as XML) carried as an atom; a larger one keeps its paragraph read-only. */
const NATIVE_FIELD_XML_LIMIT = 32_000;

/** The first field marker a run holds (begin, separate or end), if any. */
const fieldCharTypeOf = (node: XmlElement) => {
  if (node.localName !== "r") return undefined;
  const marker = node.find(WML_NAMESPACE, "fldChar");
  return marker ? wordAttr(marker, "fldCharType") : undefined;
};

/**
 * A field's runs as one XML string that parses on its own: a `w:fieldRuns`
 * wrapper declares every prefix the runs use.
 */
function serializedFieldRuns(nodes: readonly XmlElement[]) {
  const wrapper = new XmlElement("fieldRuns", "w");
  const prefixes = new Set<string>(["w"]);
  for (const node of nodes)
    for (const element of [node, ...descendants(node)]) {
      if (element.prefix) prefixes.add(element.prefix);
      for (const attribute of element.attributes)
        if (attribute.prefix && attribute.prefix !== "xmlns" && attribute.prefix !== "xml") prefixes.add(attribute.prefix);
    }
  for (const prefix of prefixes) {
    const namespace = nodes[0]?.resolvePrefix(prefix);
    if (namespace) wrapper.setAttribute(`xmlns:${prefix}`, namespace);
  }
  for (const node of nodes) wrapper.appendChild(node.clone());
  return serializeNode(wrapper);
}

/**
 * Word fields Spectra does not model, found among a paragraph's own runs:
 * a `w:fldSimple`, or a `begin … separate … end` run sequence that starts and
 * ends in this paragraph (nested fields ride inside the outer one). A field
 * that runs past the paragraph, sits inside a link or control, or is very
 * large is not taken here, which keeps its paragraph read-only as before.
 */
function nativeFieldsOf(root: XmlElement, regionId: string, taken: ReadonlySet<XmlElement>) {
  const fields = new Map<XmlElement, NativeFieldInline>();
  const skipped = new Set<XmlElement>();
  const children = root.elements();
  let index = 0;
  const add = (start: XmlElement, nodes: XmlElement[], instruction: string, text: string) => {
    const xml = serializedFieldRuns(nodes);
    if (xml.length > NATIVE_FIELD_XML_LIMIT) return;
    fields.set(start, { kind: "field", fieldId: `${regionId}-field-${index}`, instruction: instruction.trim(), text, xml });
    index += 1;
    for (const node of nodes.slice(1)) skipped.add(node);
  };
  for (let start = 0; start < children.length; start += 1) {
    const child = children[start]!;
    if (taken.has(child) || child.namespaceUri() !== WML_NAMESPACE) continue;
    if (child.localName === "fldSimple") {
      add(child, [child], wordAttr(child, "instr") ?? "", wordText(child));
      continue;
    }
    if (fieldCharTypeOf(child) !== "begin") continue;
    // Word may write a whole field in one run or spread it over many; the
    // markers are read in order inside each run.
    let depth = 0;
    let separated = false;
    let instruction = "";
    let text = "";
    let end = -1;
    // Words sharing a run with the field's first or last marker would be
    // carried inside the field, out of the paragraph's text: such a field is
    // not taken.
    let mixed = false;
    for (let cursor = start; cursor < children.length && end < 0; cursor += 1) {
      const node = children[cursor]!;
      if (taken.has(node)) break;
      const parts = node.localName === "r" && node.namespaceUri() === WML_NAMESPACE ? node.elements() : [node];
      for (const part of parts) {
        if (part.localName === "fldChar") {
          const type = wordAttr(part, "fldCharType");
          if (type === "begin") depth += 1;
          else if (type === "separate" && depth === 1) separated = true;
          else if (type === "end") {
            depth -= 1;
            if (depth === 0) end = cursor;
          }
          continue;
        }
        if (depth === 0) {
          if (part.localName !== "rPr") mixed = true;
          continue;
        }
        if (part.localName === "instrText") {
          if (depth === 1 && !separated) instruction += part.text();
          continue;
        }
        if (separated && part.localName !== "rPr") text += wordText(part);
      }
      if (depth === 0 && end < 0) break;
    }
    if (end < 0 || mixed) continue;
    add(child, children.slice(start, end + 1), instruction, text);
    start = end;
  }
  return { fields, skipped };
}

/** A contents list with page numbers keeps them at the right-hand margin, dots across, where nothing lays it out anew. */
function contentsTabs(document: Document, paragraph: XmlElement) {
  const properties = paragraph.find(WML_NAMESPACE, "pPr") ?? new XmlElement("pPr", "w");
  if (!properties.parent) paragraph.insertBefore(properties, paragraph.children[0] ?? null);
  if (properties.find(WML_NAMESPACE, "tabs")) return;
  const section = document.body().find(WML_NAMESPACE, "sectPr");
  const margins = section?.find(WML_NAMESPACE, "pgMar");
  const width = (numberAttribute(section?.find(WML_NAMESPACE, "pgSz"), WML_NAMESPACE, "w") ?? 11_906)
    - (numberAttribute(margins, WML_NAMESPACE, "left") ?? 1_440) - (numberAttribute(margins, WML_NAMESPACE, "right") ?? 1_440);
  const tab = new XmlElement("tab", "w");
  for (const [name, value] of [["val", "right"], ["leader", "dot"], ["pos", String(Math.max(1_440, Math.round(width)))]] as const) tab.setAttribute(`w:${name}`, value);
  orderedChild(properties, "tabs", PPR_ORDER).appendChild(tab);
}

/** Writes a carried field's runs back into a paragraph, exactly as they were. */
export function appendNativeField(document: Document, paragraph: XmlElement, { xml, instruction }: { xml: string; instruction: string }) {
  if (/^TOC\b/iu.test(instruction) && xml.includes("<w:fldSimple") && xml.includes("<w:tab/>")) contentsTabs(document, paragraph);
  const wrapper = parseXml(xml).root;
  for (const node of [...wrapper.elements()]) {
    const used = new Set<string>();
    for (const element of [node, ...descendants(node)]) {
      if (element.prefix) used.add(element.prefix);
      for (const attribute of element.attributes)
        if (attribute.prefix && attribute.prefix !== "xmlns" && attribute.prefix !== "xml") used.add(attribute.prefix);
    }
    const namespaces = [...used].map((prefix) => [prefix, node.resolvePrefix(prefix)] as const);
    paragraph.appendChild(node);
    // A prefix the target document does not declare (a field pasted from
    // another file) is declared on the run itself.
    for (const [prefix, namespace] of namespaces)
      if (namespace && node.resolvePrefix(prefix) !== namespace) node.setAttribute(`xmlns:${prefix}`, namespace);
  }
}

function projectedRichContent(
  document: Document,
  root: XmlElement,
  paragraph?: Paragraph,
  noteBodies?: ReadonlyMap<string, WordNote>,
  comments?: ReadonlyMap<string, WordCommentData>,
  sourceInfo?: { sources: WordSource[]; usedSources: WordSource[]; mappings: Map<string, WordCitationInline["sourceRef"]>; regionId: string },
) {
  const content: DocxRichInline[] = [];
  const fields = sourceInfo ? projectAcademicFields(root, sourceInfo.regionId, sourceInfo.sources, sourceInfo.mappings, sourceInfo.usedSources) : undefined;
  const otherFields = sourceInfo && fields
    ? nativeFieldsOf(root, sourceInfo.regionId, new Set([...fields.fields.keys(), ...fields.skipped]))
    : undefined;
  const formats = new Map(
    (paragraph?.runs() ?? []).map((run) => [run.element, compactRunFormat(run)] as const),
  );
  const visit = (
    element: XmlElement,
    href?: string,
    format?: DocxRunFormat,
  ) => {
    if (fields?.skipped.has(element)) return;
    if (fields?.fields.has(element)) { content.push(fields.fields.get(element)!); return; }
    if (otherFields?.skipped.has(element)) return;
    if (otherFields?.fields.has(element)) { content.push(otherFields.fields.get(element)!); return; }
    const namespace = element.namespaceUri();
    // Properties are not words: a tab stop in w:pPr/w:tabs is not a tab.
    if (namespace === WML_NAMESPACE && WML_PROPERTY_ELEMENTS.has(element.localName)) return;
    if (namespace === OMML_NAMESPACE && element.localName === "oMathPara") {
      content.push({
        kind: "equation",
        latex: ommlToLatex(element),
        display: "block",
        ommlXml: serializedOmml(element),
        ommlSourceLatex: ommlToLatex(element),
      });
      return;
    }
    if (namespace === OMML_NAMESPACE && element.localName === "oMath") {
      content.push({
        kind: "equation",
        latex: ommlToLatex(element),
        display: "inline",
        ommlXml: serializedOmml(element),
        ommlSourceLatex: ommlToLatex(element),
      });
      return;
    }
    if (namespace === WML_NAMESPACE) {
      const revision = supportedRevision(element, document);
      if (revision) { content.push(revision); return; }
      if (["commentRangeStart", "commentRangeEnd", "commentReference"].includes(element.localName)) {
        const commentId = wordAttr(element, "id");
        if (commentId) content.push({ kind: "commentBoundary", commentId,
          boundary: element.localName === "commentRangeStart" ? "start" : element.localName === "commentRangeEnd" ? "end" : "reference",
          ...(element.localName === "commentRangeStart" && comments?.has(commentId) ? { comment: comments.get(commentId)! } : {}),
        });
        return;
      }
      if (element.localName === "t") {
        content.push({
          kind: "text",
          text: element.text(),
          ...(format ? { format } : {}),
          ...(href ? { href } : {}),
        });
        return;
      }
      if (element.localName === "tab") {
        content.push({
          kind: "text",
          text: "\t",
          ...(format ? { format } : {}),
          ...(href ? { href } : {}),
        });
        return;
      }
      if (["br", "cr"].includes(element.localName)) {
        content.push({
          kind: "text",
          text: "\n",
          ...(format ? { format } : {}),
          ...(href ? { href } : {}),
        });
        return;
      }
      if (element.localName === "noBreakHyphen") {
        content.push({ kind: "text", text: "‑" });
        return;
      }
      if (element.localName === "softHyphen") {
        content.push({ kind: "text", text: "­" });
        return;
      }
      if (
        element.localName === "footnoteReference" ||
        element.localName === "endnoteReference"
      ) {
        const noteType =
          element.localName === "endnoteReference" ? "endnote" : "footnote";
        const noteId = element.getAttributeNs(WML_NAMESPACE, "id") ?? "";
        if (noteId) {
          const body = noteBodies?.get(`${noteType}:${noteId}`);
          content.push({
            kind: "noteRef",
            noteType,
            noteId,
            text: body?.text ?? "",
            ...(body?.content ? { content: body.content } : {}),
            ...(body?.readOnlyReason ? { readOnlyReason: body.readOnlyReason } : {}),
          });
        }
        return;
      }
      if (element.localName === "drawing") {
        content.push(...nativeImageContent(document, element));
        return;
      }
      // Text boxes, OLE objects and VML fallbacks have their own preserved
      // surfaces. Their descendant text is not part of the paragraph flow.
      if (["pict", "object", "txbxContent"].includes(element.localName))
        return;
    }
    if (element.namespaceUri() === WML_NAMESPACE && element.localName === "hyperlink") {
      const nextHref = hyperlinkHref(document, element);
      element.elements().forEach((child) => visit(child, nextHref ?? href, format));
      return;
    }
    if (element.namespaceUri() === WML_NAMESPACE && element.localName === "r") {
      const nextFormat = formats.get(element);
      element.elements().forEach((child) => visit(child, href, nextFormat));
      return;
    }
    if (element.localName === "AlternateContent") {
      const branch =
        element.elements().find((child) => child.localName === "Choice") ??
        element.elements().find((child) => child.localName === "Fallback");
      if (branch) visit(branch);
      return;
    }
    element.elements().forEach((child) => visit(child, href, format));
  };
  root.elements().forEach((child) => visit(child));
  return mergeRichText(content);
}

export function semanticRichText(content: readonly DocxRichInline[]) {
  return content
    .map((item) => {
      if (item.kind === "text") return item.text;
      if (item.kind === "equation") return item.latex;
      if (item.kind === "noteRef") return "";
      if (item.kind === "commentBoundary") return "";
      if (item.kind === "revision") return item.revisionKind === "ins" ? item.text : "";
      if (item.kind === "citation" || item.kind === "bibliography" || item.kind === "field") return item.text;
      return item.altText;
    })
    .join("");
}

export function hasRichSemantics(content: readonly DocxRichInline[]) {
  return content.some(
    (item) =>
      item.kind !== "text" ||
      item.text.includes(CELL_PARAGRAPH_BREAK) ||
      Boolean(item.href) ||
      Boolean(item.format && Object.keys(item.format).length),
  );
}

function noteBodyMap(notes: readonly WordNote[]) {
  return new Map(notes.map((note) => [`${note.type}:${note.id}`, note] as const));
}

/**
 * Word's merges, one entry per physical cell (`w:tc`): how many grid columns it
 * spans (`w:gridSpan`) and rows (`w:vMerge` restart and the continues below
 * it). A continued cell is `covered`. Kept only when the table merges cells.
 */
function cellSpansOf(table: NativeTable) {
  const read = tableRows(table).map((row) => {
    let column = 0;
    return tableCells(row).map((cell) => {
      const properties = cell.find(WML_NAMESPACE, "tcPr");
      const span = Math.max(1, Number.parseInt(properties?.find(WML_NAMESPACE, "gridSpan")?.getAttributeNs(WML_NAMESPACE, "val") ?? "1", 10) || 1);
      const merge = properties?.find(WML_NAMESPACE, "vMerge");
      const vMerge = merge ? (merge.getAttributeNs(WML_NAMESPACE, "val") === "restart" ? "restart" : "continue") : null;
      const entry = { column, span, vMerge };
      column += span;
      return entry;
    });
  });
  if (!read.some((row) => row.some((cell) => cell.span > 1 || cell.vMerge))) return {};
  const cellSpans = read.map((row, rowIndex) =>
    row.map((cell) => {
      if (cell.vMerge === "continue" && rowIndex > 0) return { covered: true as const };
      let rowspan = 1;
      if (cell.vMerge === "restart")
        while (read[rowIndex + rowspan]?.some((below) => below.column === cell.column && below.vMerge === "continue")) rowspan += 1;
      return {
        ...(cell.span > 1 ? { colspan: cell.span } : {}),
        ...(rowspan > 1 ? { rowspan } : {}),
      };
    }),
  );
  return { cellSpans };
}

const BORDER_SIDES = ["top", "left", "bottom", "right", "start", "end", "insideH", "insideV"];
const drawsSide = (side: XmlElement) =>
  BORDER_SIDES.includes(side.localName) && !["none", "nil"].includes(side.getAttributeNs(WML_NAMESPACE, "val") ?? "none");

/**
 * Whether Word draws any line around or inside a table: its own borders, its
 * table style's (through basedOn), or a cell's. A table with none is a layout
 * table, and the page shows it without a grid. Word's default table style
 * draws nothing, so a table that says nothing has no lines.
 */
function tableBordersOf(document: Document, table: { element: XmlElement }) {
  const properties = table.element.find(WML_NAMESPACE, "tblPr");
  const own = properties?.find(WML_NAMESPACE, "tblBorders");
  if (own) return own.elements().some(drawsSide) || cellBorders(table) ? {} : { borders: "none" as const };
  const styles = document._internal().styles()?.doc.root;
  let styleId = properties?.find(WML_NAMESPACE, "tblStyle")?.getAttributeNs(WML_NAMESPACE, "val") ?? undefined;
  const seen = new Set<string>();
  while (styles && styleId && !seen.has(styleId)) {
    seen.add(styleId);
    const style = styles.elements().find((element) => element.localName === "style" && element.getAttributeNs(WML_NAMESPACE, "styleId") === styleId);
    const borders = style?.find(WML_NAMESPACE, "tblPr")?.find(WML_NAMESPACE, "tblBorders");
    if (borders) return borders.elements().some(drawsSide) || cellBorders(table) ? {} : { borders: "none" as const };
    styleId = style?.find(WML_NAMESPACE, "basedOn")?.getAttributeNs(WML_NAMESPACE, "val") ?? undefined;
  }
  return cellBorders(table) ? {} : { borders: "none" as const };
}

function cellBorders(table: { element: XmlElement }) {
  return descendants(table.element).some((element) =>
    element.localName === "tcBorders" && element.namespaceUri() === WML_NAMESPACE && element.elements().some(drawsSide));
}

/**
 * The space inside a table's cells, in points (top, right, bottom, left): the
 * table's own default, else its first cell's, else Word's 0 / 5.4 pt.
 */
function cellPaddingOf(table: { element: XmlElement; rows(): readonly { cells(): readonly NativeTableCell[] }[] }) {
  const margins = table.element.find(WML_NAMESPACE, "tblPr")?.find(WML_NAMESPACE, "tblCellMar") ??
    table.rows()[0]?.cells()[0]?.element.find(WML_NAMESPACE, "tcPr")?.find(WML_NAMESPACE, "tcMar");
  if (!margins) return {};
  const side = (names: string[], fallback: number) => {
    const element = margins.elements().find((child) => names.includes(child.localName));
    const twips = Number(element?.getAttributeNs(WML_NAMESPACE, "w"));
    const type = element?.getAttributeNs(WML_NAMESPACE, "type") ?? "dxa";
    return element && Number.isFinite(twips) && type === "dxa" ? Math.round((twips / 20) * 10) / 10 : fallback;
  };
  const padding = [side(["top"], 0), side(["right", "end"], 5.4), side(["bottom"], 0), side(["left", "start"], 5.4)];
  return padding.every((value) => value >= 0 && value <= 72) ? { cellPadding: padding } : {};
}

/**
 * What a table's style says of the paragraphs in its cells: the space before and
 * after in points, and the line as a multiple of single. Word puts a table style
 * over the document's defaults and under what the default paragraph style says.
 */
function cellSpacingOf(document: Document, table: { element: XmlElement }) {
  const attribute = (element: XmlElement | undefined, name: string) => element?.getAttributeNs(WML_NAMESPACE, name) ?? undefined;
  const styles = document._internal().styles()?.doc.root.elements().filter((element) => element.localName === "style" && element.namespaceUri() === WML_NAMESPACE) ?? [];
  const byDefault = (type: string) => styles.find((style) => attribute(style, "type") === type && ["1", "true", "on"].includes(attribute(style, "default") ?? ""));
  const spacingOf = (style: XmlElement | undefined) => style?.find(WML_NAMESPACE, "pPr")?.find(WML_NAMESPACE, "spacing");
  const normal = spacingOf(byDefault("paragraph"));
  const said: Record<string, string | undefined> = {};
  const seen = new Set<string>();
  let styleId = attribute(table.element.find(WML_NAMESPACE, "tblPr")?.find(WML_NAMESPACE, "tblStyle"), "val") ?? attribute(byDefault("table"), "styleId");
  while (styleId && !seen.has(styleId)) {
    seen.add(styleId);
    const style = styles.find((element) => attribute(element, "styleId") === styleId);
    for (const name of ["before", "after", "line", "lineRule"]) said[name] ??= attribute(spacingOf(style), name);
    styleId = attribute(style?.find(WML_NAMESPACE, "basedOn"), "val");
  }
  const number = (name: string, per: number, most: number) => {
    const value = Number(said[name]) / per;
    return said[name] === undefined || attribute(normal, name) !== undefined || !(value >= 0 && value <= most) ? undefined : Math.round(value * 100) / 100;
  };
  const before = number("before", 20, 200), after = number("after", 20, 200);
  const line = (said.lineRule ?? "auto") === "auto" ? number("line", 240, 6) : undefined;
  return { cellSpacing: { ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }), ...(line ? { line } : {}) } };
}

/** A row's own properties, made when it has none. */
function rowProperties(row: XmlElement) {
  const found = row.find(WML_NAMESPACE, "trPr");
  if (found) return found;
  const properties = new XmlElement("trPr", row.prefix);
  row.insertBefore(properties, row.children.find((child) => isElement(child) && child.localName === "tc") ?? null);
  return properties;
}

const HEADED_TABLE = "SpectraTableGrid";

/**
 * Whether a table's first row is its headings: repeated on each page it runs
 * on to, and in bold. The bold is the table's style's, as Word's "Header Row"
 * box has it, so the words themselves stay as they were written.
 */
export function giveTableHeadings(document: Document, table: XmlElement, on: boolean) {
  const row = shallowWmlChildren(table, "tr")[0];
  const properties = table.find(WML_NAMESPACE, "tblPr");
  if (!row || !properties) return;
  const repeated = rowProperties(row);
  let header = repeated.find(WML_NAMESPACE, "tblHeader");
  if (!header) repeated.appendChild((header = new XmlElement("tblHeader", row.prefix)));
  header.setAttributeNs(WML_NAMESPACE, "val", on ? "1" : "0");
  let look = properties.find(WML_NAMESPACE, "tblLook");
  if (!look) {
    look = new XmlElement("tblLook", properties.prefix);
    const later = properties.elements().find((child) => ["tblCaption", "tblDescription", "tblPrChange"].includes(child.localName));
    properties.insertBefore(look, later ?? null);
  }
  // Both ways Word has written it: the named flag, and its bit in the older number.
  const bits = Number.parseInt(look.getAttributeNs(WML_NAMESPACE, "val") ?? "0", 16) || 0;
  look.setAttributeNs(WML_NAMESPACE, "val", (on ? bits | 0x20 : bits & ~0x20).toString(16).toUpperCase().padStart(4, "0"));
  look.setAttributeNs(WML_NAMESPACE, "firstRow", on ? "1" : "0");
  const styles = document._internal().styles();
  const style = properties.find(WML_NAMESPACE, "tblStyle");
  const id = style?.getAttributeNs(WML_NAMESPACE, "val");
  const find = (wanted: string) => styles?.doc.root.elements().find((element) => element.localName === "style" && element.getAttributeNs(WML_NAMESPACE, "styleId") === wanted);
  // "Table Grid" says nothing of a first row: the same grid with one that is bold. Any other style has its own.
  if (!on || !styles || !style || !id || find(id)?.find(WML_NAMESPACE, "name")?.getAttributeNs(WML_NAMESPACE, "val")?.toLowerCase() !== "table grid") return;
  if (!find(HEADED_TABLE)) {
    const headed = parseXml(
      `<w:style xmlns:w="${WML_NAMESPACE}" w:type="table" w:customStyle="1" w:styleId="${HEADED_TABLE}"><w:name w:val="Table Grid with headings"/><w:basedOn w:val="${id}"/><w:uiPriority w:val="39"/>` +
      `<w:tblPr/><w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:bCs/></w:rPr></w:tblStylePr></w:style>`,
    ).root;
    // Said again here: not every program follows a table style to the one it is based on.
    const spacing = find(id)?.find(WML_NAMESPACE, "pPr");
    if (spacing) headed.insertBefore(spacing.clone(), headed.find(WML_NAMESPACE, "tblPr") ?? null);
    styles.doc.root.appendChild(headed);
    document._internal().markDirty(styles);
  }
  style.setAttributeNs(WML_NAMESPACE, "val", HEADED_TABLE);
}

/** Gives a new table Word's own "Table Grid", as Word does, adding the style to a file that has none. Its rows stay whole across pages, as on Spectra's. */
export function giveTableGrid(document: Document, table: XmlElement) {
  for (const row of shallowWmlChildren(table, "tr")) {
    const properties = rowProperties(row);
    if (!properties.find(WML_NAMESPACE, "cantSplit")) properties.insertBefore(new XmlElement("cantSplit", row.prefix), properties.children[0] ?? null);
  }
  const styles = document._internal().styles();
  const properties = table.find(WML_NAMESPACE, "tblPr");
  if (!styles || !properties || properties.find(WML_NAMESPACE, "tblStyle")) return;
  const attribute = (element: XmlElement | undefined, name: string) => element?.getAttributeNs(WML_NAMESPACE, name) ?? undefined;
  const known = styles.doc.root.elements().filter((element) => element.localName === "style" && attribute(element, "type") === "table");
  let id = attribute(known.find((style) => attribute(style.find(WML_NAMESPACE, "name"), "val")?.toLowerCase() === "table grid"), "styleId");
  if (!id) {
    id = "TableGrid";
    if (styles.doc.root.elements().some((element) => attribute(element, "styleId") === id)) return;
    const parent = attribute(known.find((style) => ["1", "true", "on"].includes(attribute(style, "default") ?? "")), "styleId");
    const line = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`;
    styles.doc.root.appendChild(parseXml(
      `<w:style xmlns:w="${WML_NAMESPACE}" w:type="table" w:styleId="${id}"><w:name w:val="Table Grid"/>${parent ? `<w:basedOn w:val="${parent}"/>` : ""}<w:uiPriority w:val="39"/>` +
      `<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(line).join("")}</w:tblBorders></w:tblPr></w:style>`,
    ).root);
    document._internal().markDirty(styles);
  }
  const style = new XmlElement("tblStyle", properties.prefix);
  properties.insertBefore(style, properties.children[0] ?? null);
  style.setAttributeNs(WML_NAMESPACE, "val", id);
}

const LINE_SIDES = { grid: ["top", "left", "bottom", "right", "insideH", "insideV"], horizontal: ["top", "bottom", "insideH"], outer: ["top", "left", "bottom", "right"], none: [] } as const;

/**
 * A table's own lines as one of the looks Spectra offers (every line, the rows
 * only, the outside only, none), with their colour when all of them share one.
 * Lines from a table style or from single cells are Word's own and say nothing.
 */
function tableLinesOf(table: { element: XmlElement }): { borders?: keyof typeof LINE_SIDES; borderColor?: string } {
  const own = table.element.find(WML_NAMESPACE, "tblPr")?.find(WML_NAMESPACE, "tblBorders");
  if (!own || cellBorders(table)) return {};
  const drawn = own.elements().filter(drawsSide);
  const sides = new Set(drawn.map((side) => side.localName === "start" ? "left" : side.localName === "end" ? "right" : side.localName));
  const lines = (Object.keys(LINE_SIDES) as (keyof typeof LINE_SIDES)[]).find((look) =>
    LINE_SIDES[look].length === sides.size && LINE_SIDES[look].every((side) => sides.has(side)));
  if (!lines || lines === "none") return {};
  const colours = new Set(drawn.map((side) => (side.getAttributeNs(WML_NAMESPACE, "color") ?? "auto").toUpperCase()));
  const [colour] = colours;
  return { borders: lines, ...(colours.size === 1 && colour && /^[0-9A-F]{6}$/u.test(colour) && colour !== "000000" ? { borderColor: colour } : {}) };
}

const TABLE_PROPERTIES_AFTER_BORDERS = ["shd", "tblLayout", "tblCellMar", "tblLook", "tblCaption", "tblDescription", "tblPrChange"];
const CELL_PROPERTIES_AFTER_SHADING = ["noWrap", "tcMar", "textDirection", "tcFitText", "vAlign", "hideMark", "headers", "cellIns", "cellDel", "cellMerge", "tcPrChange"];

function wordChild(parent: XmlElement, localName: string) {
  return parent.elements().find((element) => element.localName === localName && element.namespaceUri() === WML_NAMESPACE);
}

function ownProperties(element: XmlElement, localName: "tblPr" | "tcPr") {
  const existing = wordChild(element, localName);
  if (existing) return existing;
  const properties = new XmlElement(localName, "w");
  element.insertBefore(properties, element.children[0] ?? null);
  return properties;
}

/**
 * Writes a table's look: its lines as the table's own borders (a cell's own
 * borders go, so the whole table draws one way) and each cell's fill.
 */
function setTableLook(document: Document, table: NativeTable, look: Extract<DocxSemanticDelta, { kind: "set-table-look" }>) {
  if (look.borders !== undefined || look.borderColor !== undefined) {
    const lines: keyof typeof LINE_SIDES = look.borders ?? tableLinesOf(table).borders ?? "grid";
    const colour = look.borderColor ?? "auto";
    const properties = ownProperties(table.element, "tblPr");
    const previous = wordChild(properties, "tblBorders");
    if (previous) properties.removeChild(previous);
    const borders = new XmlElement("tblBorders", "w");
    for (const side of LINE_SIDES.grid) {
      const line = new XmlElement(side, "w");
      const drawn = (LINE_SIDES[lines] as readonly string[]).includes(side);
      line.setAttribute("w:val", drawn ? "single" : "nil");
      if (drawn) {
        line.setAttribute("w:sz", "4");
        line.setAttribute("w:space", "0");
        line.setAttribute("w:color", colour);
      }
      borders.appendChild(line);
    }
    const later = properties.elements().find((child) => TABLE_PROPERTIES_AFTER_BORDERS.includes(child.localName));
    properties.insertBefore(borders, later ?? null);
    for (const cell of descendants(table.element).filter((element) => element.localName === "tcBorders" && element.namespaceUri() === WML_NAMESPACE))
      cell.parent?.removeChild(cell);
  }
  if (look.headerRow !== undefined) giveTableHeadings(document, table.element, look.headerRow);
  if (look.cellShading) {
    tableRows(table).forEach((row, rowIndex) =>
      tableCells(row).forEach((cell, columnIndex) => {
        const fill = look.cellShading![rowIndex]?.[columnIndex] ?? null;
        const existing = wordChild(cell, "tcPr");
        const previous = existing && wordChild(existing, "shd");
        if (!fill) {
          if (previous) existing!.removeChild(previous);
          return;
        }
        const properties = existing ?? ownProperties(cell, "tcPr");
        if (previous) properties.removeChild(previous);
        const shading = new XmlElement("shd", "w");
        shading.setAttribute("w:val", "clear");
        shading.setAttribute("w:color", "auto");
        shading.setAttribute("w:fill", fill);
        const later = properties.elements().find((child) => CELL_PROPERTIES_AFTER_SHADING.includes(child.localName));
        properties.insertBefore(shading, later ?? null);
      }));
  }
  document._markMainDirty();
}

/** Each cell's fill, kept only when a cell has one. */
function cellShadingOf(table: { rows(): readonly { cells(): readonly NativeTableCell[] }[] }) {
  let shaded = false;
  const cellShading = table.rows().map((row) =>
    row.cells().map((cell) => {
      const fill = cell.element.find(WML_NAMESPACE, "tcPr")?.find(WML_NAMESPACE, "shd")?.getAttributeNs(WML_NAMESPACE, "fill");
      if (!fill || !/^[0-9a-f]{6}$/i.test(fill)) return null;
      shaded = true;
      return fill.toUpperCase();
    }),
  );
  return shaded ? { cellShading } : {};
}

/**
 * Each cell's paragraph style, kept only when a cell names one. A cell's words
 * are compared against it, so text typed in an Arial cell style reads as plain.
 */
function cellStylesOf(table: { rows(): readonly { cells(): readonly NativeTableCell[] }[] }) {
  let styled = false;
  const cellStyles = table.rows().map((row) =>
    row.cells().map((cell) => {
      const id = cell.paragraphElements()[0]?.find(WML_NAMESPACE, "pPr")?.find(WML_NAMESPACE, "pStyle")?.getAttributeNs(WML_NAMESPACE, "val");
      if (id) styled = true;
      return id ?? null;
    }),
  );
  return styled ? { cellStyles } : {};
}

/** How each table cell lines up, read once and kept only when one isn't left-aligned. */
function cellAlignmentsOf(
  document: Document,
  table: { rows(): readonly { cells(): readonly NativeTableCell[] }[] },
) {
  let aligned = false;
  const cellAlignments = table.rows().map((row) =>
    row.cells().map((cell) => {
      const paragraph = cell.paragraphElements()[0];
      const alignment = paragraph ? Paragraph._wrap(document, paragraph).format().alignment : null;
      if (alignment === "center" || alignment === "right" || alignment === "justify") {
        aligned = true;
        return alignment;
      }
      return null;
    }),
  );
  return aligned ? { cellAlignments } : {};
}

function projectedCellRichContent(
  document: Document,
  cell: NativeTableCell,
  noteBodies?: ReadonlyMap<string, WordNote>,
  comments?: ReadonlyMap<string, WordCommentData>,
) {
  const paragraphs = cell.paragraphElements();
  if (!paragraphs.length)
    return projectedRichContent(document, cell.element, undefined, noteBodies, comments);
  return mergeRichText(
    paragraphs.flatMap((paragraph, index) => {
      const wrapped = Paragraph._wrap(document, paragraph);
      return [
        ...(index ? [{ kind: "text" as const, text: CELL_PARAGRAPH_BREAK }] : []),
        ...projectedRichContent(document, paragraph, wrapped, noteBodies, comments),
      ];
    }),
  );
}

function wrappedTable(element: XmlElement): NativeTable {
  const rows = () => shallowWmlChildren(element, "tr").map((row) => ({
    cells: () => shallowWmlChildren(row, "tc").map((cell) => ({
      element: cell,
      paragraphElements: () => shallowWmlChildren(cell, "p"),
      text: () => shallowWmlChildren(cell, "p").map((paragraph) =>
        projectedWmlText(paragraph),
      ).join("\n"),
    })),
  }));
  return {
    element,
    depth: 0,
    rows,
    rowCount: () => rows().length,
    columnCount: () => Math.max(0, ...rows().map((row) => row.cells().length)),
  };
}

function topLevelFlow(root: XmlElement): FlowEntry[] {
  const entries: FlowEntry[] = [];
  const visit = (element: XmlElement, carrier: XmlElement, path: string) => {
    if (element.namespaceUri() === WML_NAMESPACE && ["p", "tbl"].includes(element.localName)) {
      entries.push({ element, carrier, path });
      return;
    }
    const children = element.elements();
    if (element.namespaceUri() === WML_NAMESPACE && element.localName === "sdtContent") {
      children.forEach((child, index) => visit(child, carrier, `${path}/${child.localName}[${index}]`));
      return;
    }
    if (element.localName === "AlternateContent") {
      const branch = children.find((child) => child.localName === "Choice") ??
        children.find((child) => child.localName === "Fallback");
      if (branch) visit(branch, carrier, `${path}/branch`);
      return;
    }
    children.forEach((child, index) =>
      visit(child, carrier, `${path}/${child.localName}[${index}]`),
    );
  };
  root.elements().forEach((child, index) =>
    visit(child, child, `/body/${child.localName}[${index}]`),
  );
  return entries;
}

function tableAnchor(table: NativeTable) {
  return table
    .rows()
    .flatMap((row) => row.cells())
    .flatMap((cell) => cell.paragraphElements())[0];
}

function tableRegionId(table: NativeTable, path: string) {
  const anchor = tableAnchor(table);
  const anchorId =
    anchor?.getAttributeNs(W14_NAMESPACE, "paraId")?.toUpperCase() ??
    stableHex(`spectra-docx-table:${path}`);
  return `docx:table:${anchorId.toLowerCase()}`;
}

type NativeRegion = FlowEntry & {
  id: string;
  paragraph?: Paragraph;
  table?: NativeTable;
};

function nativeRegions(document: Document): NativeRegion[] {
  const tables = new Map(
    document
      .tables()
      .filter((table) => table.depth === 0)
      .map((table) => [table.element, table] as const),
  );
  const regions: NativeRegion[] = [];
  for (const entry of topLevelFlow(document.body())) {
    if (entry.element.localName === "p") {
      const paragraph = Paragraph._wrap(document, entry.element);
      regions.push({
        ...entry,
        id: paragraphRegionId(paragraph, entry.path),
        paragraph,
      });
      continue;
    }
    const table = tables.get(entry.element) ?? wrappedTable(entry.element);
    if (table)
      regions.push({ ...entry, id: tableRegionId(table, entry.path), table });
  }
  return regions;
}

function ensureStableRegionIds(document: Document) {
  const aliases = new Map<string, string>();
  const usedIds = new Set<string>();
  let injected = false;
  let identityStable = true;
  for (const region of nativeRegions(document)) {
    const anchor = region.paragraph?.element ?? (region.table ? tableAnchor(region.table) : undefined);
    if (!anchor) {
      identityStable = false;
      continue;
    }
    const existing = anchor.getAttributeNs(W14_NAMESPACE, "paraId")?.toUpperCase();
    if (existing) {
      if (/^[0-9A-F]{8}$/.test(existing) && !usedIds.has(existing)) {
        usedIds.add(existing);
        aliases.set(region.id, region.id.replace(/[^:]+$/, existing.toLowerCase()));
        continue;
      }
    }
    identityStable = false;
    injected = true;
    // Copying a paragraph outside Word repeats its id; the first one keeps it.
    const repeated = Boolean(existing) && aliases.has(region.id);
    let id = existing ? undefined : region.id.split(":").at(-1)?.toUpperCase();
    if (!id || !/^[0-9A-F]{8}$/.test(id))
      id = stableHex(`spectra-docx-region:${region.path}`);
    let salt = 1;
    while (usedIds.has(id)) {
      id = stableHex(`spectra-docx-region:${region.path}:${salt}`);
      salt += 1;
    }
    usedIds.add(id);
    anchor.setAttributeNs(W14_NAMESPACE, "paraId", id);
    if (!repeated) aliases.set(region.id, region.id.replace(/[^:]+$/, id.toLowerCase()));
  }
  if (injected) document._markMainDirty();
  return { aliases, injected, identityStable };
}

function uniqueRegionById(document: Document, regionId: string) {
  return uniqueRegionAmong(nativeRegions(document).filter((region) => region.id === regionId), regionId);
}

function uniqueRegionAmong(matches: readonly NativeRegion[], regionId: string) {
  if (matches.length !== 1)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      matches.length
        ? `The Word region ${regionId} is not uniquely identifiable.`
        : `The Word region ${regionId} no longer exists.`,
    );
  return matches[0]!;
}

/**
 * Edits that change only the inside of the paragraph or table they target.
 * A bibliography rewrite is excluded: it removes the paragraphs beside it.
 */
function inPlaceRegionEdit(operation: DocxSemanticDelta) {
  switch (operation.kind) {
    case "replace-paragraph":
      return !operation.inlineContent?.some((item) => item.kind === "bibliography");
    case "apply-style":
    case "format-runs":
    case "format-paragraph":
      return true;
    case "edit-table-cell":
      return !operation.inlineContent?.some((item) => item.kind === "bibliography");
    default:
      return false;
  }
}

/** True while a region read earlier is still in the body under the same ID. */
function regionStillCurrent(document: Document, region: NativeRegion, regionId: string) {
  const body = document.body();
  let node: XmlElement | null | undefined = region.element;
  while (node && node !== body) node = node.parent as XmlElement | null | undefined;
  if (!node) return false;
  const id = region.paragraph
    ? paragraphRegionId(region.paragraph, region.path)
    : region.table
      ? tableRegionId(region.table, region.path)
      : undefined;
  return id === regionId;
}

/**
 * One walk of the body answers every region lookup of a save until an
 * operation might add, remove or move a region; the index is then rebuilt
 * from the XML, never patched. Walking the body for every operation made
 * rewriting a long essay quadratic in its length.
 */
function nativeRegionIndex(document: Document) {
  let index: Map<string, NativeRegion[]> | undefined;
  const build = () => {
    index = new Map();
    for (const region of nativeRegions(document)) {
      const matches = index.get(region.id);
      if (matches) matches.push(region);
      else index.set(region.id, [region]);
    }
    return index;
  };
  return {
    unique(regionId: string) {
      const cached = index?.get(regionId);
      if (cached?.length === 1 && regionStillCurrent(document, cached[0]!, regionId)) return cached[0]!;
      // A miss, an ambiguity or a stale entry is answered by the XML itself.
      return uniqueRegionAmong(build().get(regionId) ?? [], regionId);
    },
    invalidate() {
      index = undefined;
    },
  };
}

function movableCarrier(document: Document, region: NativeRegion) {
  const body = document.body();
  const sharing = nativeRegions(document).filter(
    (candidate) => candidate.carrier === region.carrier,
  );
  if (region.carrier.parent !== body || sharing.length !== 1)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "This Word region shares a native wrapper with other content and cannot be moved or deleted safely.",
    );
  return region.carrier;
}

/**
 * What to take out of the body to delete or move a region: its whole wrapper
 * when it is alone in it, else the paragraph itself, so the wrapper (a content
 * control around several paragraphs) keeps the rest.
 */
function removableElement(document: Document, region: NativeRegion) {
  const bibliography = bibliographyContainer(region.element);
  if (bibliography) return bibliography.parent && bibliography.parent.elements().length > 1 ? bibliography : region.carrier;
  const sharing = nativeRegions(document).filter((candidate) => candidate.carrier === region.carrier);
  if (sharing.length === 1) return movableCarrier(document, region);
  const parent = region.element.parent;
  if (!parent || parent === document.body() || parent.localName !== "sdtContent") return movableCarrier(document, region);
  // A control's content may not be left without a paragraph of its own.
  return parent.elements().length > 1 ? region.element : movableCarrier(document, region);
}

function insertedRegionId(document: Document, regionId: string | undefined) {
  const seed = regionId ?? crypto.randomUUID();
  const native = regionId?.match(/^docx:(?:paragraph|table):([a-f0-9]{8})$/i)?.[1];
  const usedIds = new Set(
    descendants(document.body()).flatMap((element) => {
      const id = element.getAttributeNs(W14_NAMESPACE, "paraId");
      return id ? [id.toUpperCase()] : [];
    }),
  );
  let id = (native ?? writtenBlockHex(seed)).toUpperCase();
  let salt = 1;
  while (usedIds.has(id)) {
    id = writtenBlockHex(seed, salt);
    salt += 1;
  }
  return id;
}

function placeInsertedRegion(document: Document, element: XmlElement, afterRegionId?: string | null) {
  if (afterRegionId === undefined) return;
  const body = document.body();
  const reference = afterRegionId === null
    ? nativeRegions(document).find((region) => region.element !== element)?.carrier ?? body.find(WML_NAMESPACE, "sectPr")
    : (() => {
        const after = uniqueRegionById(document, afterRegionId);
        const sharing = bibliographyContainer(after.element)
          ? []
          : nativeRegions(document).filter((candidate) => candidate.carrier === after.carrier);
        // Inside a shared wrapper (a content control around several
        // paragraphs) the new paragraph goes beside its neighbour, unless
        // that neighbour is the wrapper's last region: then it follows the
        // wrapper, so a refreshed field never swallows it.
        if (after.carrier.parent === body && sharing.length > 1 && sharing.at(-1) !== after && after.element.parent) {
          const parent = after.element.parent;
          parent.insertBefore(element, parent.children[parent.children.indexOf(after.element) + 1] ?? null);
          return element;
        }
        const carrier = after.carrier.parent === body ? after.carrier : movableCarrier(document, after);
        const position = body.children.indexOf(carrier);
        return body.children[position + 1] ?? null;
      })();
  if (reference !== element) body.insertBefore(element, reference ?? null);
  document._markMainDirty();
}

// The first item of each new list, per document being written. Later items
// copy its paragraph properties so the whole group shares one numbering.
const insertedListHeads = new WeakMap<Document, Map<string, Paragraph>>();

function insertListParagraph(document: Document, list: NonNullable<Extract<DocxSemanticDelta, { kind: "insert-paragraph" }>["list"]>, text: string) {
  const heads = insertedListHeads.get(document) ?? new Map<string, Paragraph>();
  insertedListHeads.set(document, heads);
  const head = heads.get(list.group);
  if (!head) {
    const item = { text, level: list.level };
    const [paragraph] = list.format === "bullet" ? document.addBulletList([item]) : document.addNumberedList([item]);
    if (!paragraph) throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "Word could not create the list.");
    heads.set(list.group, paragraph);
    return paragraph;
  }
  const paragraph = document.addParagraph(text);
  const properties = head.element.find(WML_NAMESPACE, "pPr");
  if (properties) {
    const existing = paragraph.element.find(WML_NAMESPACE, "pPr");
    if (existing) paragraph.element.removeChild(existing);
    const copy = properties.clone();
    // Attach first: a detached clone cannot resolve its `w:` prefix, so the
    // level lookup found nothing and every nested item landed at level 0.
    paragraph.element.insertBefore(copy, paragraph.element.children[0] ?? null);
    copy.find(WML_NAMESPACE, "numPr")?.find(WML_NAMESPACE, "ilvl")?.setAttributeNs(WML_NAMESPACE, "val", String(list.level));
  }
  return paragraph;
}

/** A new paragraph shaped like an existing one: Enter in a Word list makes the next item of that same list. */
function insertParagraphLike(document: Document, likeRegionId: string, text: string, listLevel?: number) {
  const like = nativeRegions(document).find((region) => region.id === likeRegionId);
  const paragraph = document.addParagraph(text);
  const properties = like?.element.localName === "p" ? like.element.find(WML_NAMESPACE, "pPr") : undefined;
  if (!properties) return paragraph;
  const existing = paragraph.element.find(WML_NAMESPACE, "pPr");
  if (existing) paragraph.element.removeChild(existing);
  const copy = properties.clone();
  paragraph.element.insertBefore(copy, paragraph.element.children[0] ?? null);
  // A section break belongs to the paragraph that ends the section, never its twin.
  const section = copy.find(WML_NAMESPACE, "sectPr");
  if (section) copy.removeChild(section);
  if (listLevel !== undefined)
    copy.find(WML_NAMESPACE, "numPr")?.find(WML_NAMESPACE, "ilvl")?.setAttributeNs(WML_NAMESPACE, "val", String(listLevel));
  return paragraph;
}

async function insertParagraph(
  document: Document,
  operation: Extract<DocxSemanticDelta, { kind: "insert-paragraph" }>,
  options?: DocxWriteOptions,
) {
  const paragraph = operation.likeRegionId
    ? insertParagraphLike(document, operation.likeRegionId, operation.text, operation.listLevel)
    : operation.list
    ? insertListParagraph(document, operation.list, operation.text)
    : document.addParagraph(operation.text, {
        ...(operation.style
          ? { style: await resolveParagraphStyleId(document, operation.style) }
          : {}),
      });
  if (operation.inlineContent) await replaceParagraphRich(document, paragraph, operation.inlineContent, options);
  // `addParagraph` writes text verbatim; a line break or tab must become Word's own token.
  else if (/[\t\n]/.test(operation.text)) replaceParagraphText(document, paragraph, operation.text);
  if (operation.chart) {
    for (const run of paragraph.element.findAll(WML_NAMESPACE, "r")) paragraph.element.removeChild(run);
    await appendDocxChart(document, paragraph.element, operation.chart);
  }
  // AI/cloud projections can give an inserted block an identity whose stable
  // Word paraId is already present on the native placeholder it replaces.
  // Pick a deterministic unused ID before the later delete/reorder operations
  // resolve that old region, so the temporary package never has ambiguous
  // native anchors.
  const paraId = insertedRegionId(document, operation.regionId);
  paragraph.element.setAttributeNs(W14_NAMESPACE, "paraId", paraId);
  placeInsertedRegion(document, paragraph.element, operation.afterRegionId);
  return `docx:paragraph:${paraId.toLowerCase()}`;
}

async function insertTable(
  document: Document,
  input: Extract<DocxSemanticDelta, { kind: "insert-table" }>,
  options?: DocxWriteOptions,
) {
  const operation = docxInsertTableOperationSchema.parse(input);
  const paraId = insertedRegionId(document, operation.regionId);
  const table = document.addTable(operation.rows.length, operation.rows[0]!.length);
  giveTableGrid(document, table.element);
  for (const [rowIndex, row] of table.rows().entries()) {
    for (const [columnIndex, cell] of row.cells().entries()) {
      const rich = operation.richRows?.[rowIndex]?.[columnIndex];
      if (rich) await replaceTableCellRich(document, cell, rich, options);
      else await replaceTableCellText(document, cell, operation.rows[rowIndex]![columnIndex]!);
    }
  }
  if (operation.headerRow !== undefined) giveTableHeadings(document, table.element, operation.headerRow);
  if (operation.columnWidths) applyTableColumnWidths(document, table.element, operation.columnWidths);
  tableAnchor(table)!.setAttributeNs(W14_NAMESPACE, "paraId", paraId);
  placeInsertedRegion(document, table.element, operation.afterRegionId);
  document._markMainDirty();
  return `docx:table:${paraId.toLowerCase()}`;
}

/** The last section's writable width in twips (Word's default Letter page otherwise). */
function sectionTextWidthTwips(document: Document) {
  const section = document.body().find(WML_NAMESPACE, "sectPr");
  const width = numberAttribute(section?.find(WML_NAMESPACE, "pgSz"), WML_NAMESPACE, "w") ?? 12_240;
  const margins = section?.find(WML_NAMESPACE, "pgMar");
  const left = numberAttribute(margins, WML_NAMESPACE, "left") ?? 1_440;
  const right = numberAttribute(margins, WML_NAMESPACE, "right") ?? 1_440;
  return Math.max(1_440, width - left - right);
}

/**
 * Column widths dragged in the editor, as Word's grid and cell widths. Pixel
 * widths keep their proportions; a table wider than the page is scaled to fit,
 * and columns nobody sized share what is left.
 */
export function applyTableColumnWidths(
  document: Document,
  table: XmlElement,
  widths: readonly (number | null)[],
) {
  const total = sectionTextWidthTwips(document);
  const known = widths.map((width) => (width ? width * 15 : null));
  const knownSum = known.reduce<number>((sum, width) => sum + (width ?? 0), 0);
  const unknownCount = known.filter((width) => width === null).length;
  const minimum = 360;
  const scale = knownSum + unknownCount * minimum > total ? (total - unknownCount * minimum) / Math.max(1, knownSum) : 1;
  const rest = Math.max(minimum, (total - knownSum * scale) / Math.max(1, unknownCount));
  const twips = known.map((width) => Math.max(minimum, Math.round(width === null ? rest : width * scale)));
  const grid = table.find(WML_NAMESPACE, "tblGrid");
  grid?.findAll(WML_NAMESPACE, "gridCol").forEach((column, index) => {
    if (twips[index]) column.setAttributeNs(WML_NAMESPACE, "w", String(twips[index]));
  });
  for (const row of table.findAll(WML_NAMESPACE, "tr"))
    row.findAll(WML_NAMESPACE, "tc").forEach((cell, index) => {
      const width = cell.find(WML_NAMESPACE, "tcPr")?.find(WML_NAMESPACE, "tcW");
      if (width && twips[index]) {
        width.setAttributeNs(WML_NAMESPACE, "w", String(twips[index]));
        width.setAttributeNs(WML_NAMESPACE, "type", "dxa");
      }
    });
  const properties = table.find(WML_NAMESPACE, "tblPr");
  const layout = properties?.find(WML_NAMESPACE, "tblLayout");
  if (properties && !layout) {
    const fixed = new XmlElement("tblLayout", properties.prefix);
    // Schema order: tblLayout comes before cell margins, look and captions.
    const later = properties.elements().find((child) =>
      ["tblCellMar", "tblLook", "tblCaption", "tblDescription"].includes(child.localName));
    properties.insertBefore(fixed, later ?? null);
    fixed.setAttributeNs(WML_NAMESPACE, "type", "fixed");
  }
  document._markMainDirty();
}

function safeStyleId(value: string) {
  if (!/^[A-Za-z0-9_.-]{1,120}$/.test(value))
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "That Word style identifier cannot be represented safely.",
    );
  return value;
}

const MC_NAMESPACE = "http://schemas.openxmlformats.org/markup-compatibility/2006";

/**
 * Word 2010's paragraph ids (`w14:paraId`) are declared once on the document
 * root, as Word writes them, and marked ignorable for older readers. Without
 * the declaration every paragraph Spectra writes carries its own `ns1:`
 * namespace, which Word accepts but rewrites on its next save.
 */
export function declareWordml2010(document: Document) {
  const root = document.body().parent;
  if (!root) return;
  const declares = (namespace: string) =>
    root.attributes.find((attribute) => attribute.prefix === "xmlns" && attribute.value === namespace)?.localName;
  // Paragraphs written with their own declaration ("xmlns:ns1") take the root's.
  let used = false;
  let changed = false;
  const stack = [...root.elements()];
  while (stack.length) {
    const element = stack.pop()!;
    for (const attribute of [...element.attributes]) {
      if (attribute.prefix !== "xmlns" || attribute.value !== W14_NAMESPACE || attribute.localName === "w14") continue;
      const local = attribute.localName;
      element.removeAttribute(`xmlns:${local}`);
      for (const owned of element.attributes) if (owned.prefix === local) owned.prefix = "w14";
      changed = true;
    }
    if (!used && element.attributes.some((attribute) => attribute.prefix === "w14")) used = true;
    for (const child of element.elements()) stack.push(child);
  }
  if (!used || declares(W14_NAMESPACE) === "w14") {
    if (changed) document._markMainDirty();
    return;
  }
  root.setAttribute("xmlns:w14", W14_NAMESPACE);
  const mc = declares(MC_NAMESPACE) ?? (root.setAttribute("xmlns:mc", MC_NAMESPACE), "mc");
  const ignorable = root.attributes.find((attribute) => attribute.prefix === mc && attribute.localName === "Ignorable");
  const listed = ignorable?.value.split(/\s+/u).filter(Boolean) ?? [];
  if (!listed.includes("w14")) root.setAttribute(`${mc}:Ignorable`, [...listed, "w14"].join(" "));
  document._markMainDirty();
}

export async function resolveParagraphStyleId(document: Document, requested: string) {
  const safeRequested = safeStyleId(requested);
  const stylesPart = document.office.package.getPart("/word/styles.xml");
  if (!stylesPart)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "This Word file has no native style catalogue, so Spectra will not write a dangling paragraph style reference.",
    );
  const styles = await document.office.xml(stylesPart.name);
  const definitions = [styles.root, ...descendants(styles.root)]
    .filter(
      (element) =>
        element.namespaceUri() === WML_NAMESPACE &&
        element.localName === "style" &&
        element.getAttributeNs(WML_NAMESPACE, "type") === "paragraph",
    )
    .flatMap((element) => {
      const id = element.getAttributeNs(WML_NAMESPACE, "styleId");
      if (!id) return [];
      return [{
        id,
        name: element.find(WML_NAMESPACE, "name")?.getAttributeNs(WML_NAMESPACE, "val"),
      }];
    });
  const exact = definitions.find((definition) => definition.id === safeRequested);
  if (exact) return exact.id;
  const headingAlias = safeRequested.match(/^Heading([1-6])$/i)?.[1];
  if (headingAlias) {
    // A localised file names its heading styles in its own language
    // ("berschrift2"); Word's built-in name stays "heading 2".
    const builtIn = definitions.find((definition) => definition.name?.trim().toLocaleLowerCase() === `heading ${headingAlias}`);
    if (builtIn) return builtIn.id;
    const numeric = definitions.find((definition) => definition.id === headingAlias);
    if (numeric) return numeric.id;
  }
  const byName = definitions.find(
    (definition) => definition.name?.toLocaleLowerCase() === safeRequested.toLocaleLowerCase(),
  );
  if (byName) return byName.id;
  // Word's built-in headings are only written to styles.xml once used. A
  // heading level the file never used gets Word's own definition, so the
  // reference resolves and Word lists it as "Heading N".
  const builtInHeading = Number(safeRequested.match(/^Heading([1-9])$/)?.[1]);
  if (builtInHeading) {
    const level = builtInHeading;
    const basedOn = definitions.some((definition) => definition.id === "Normal")
      ? '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'
      : "";
    const size = [32, 26, 24, 22, 22, 22, 22, 21, 21][level - 1];
    const style = parseXml(
      `<w:style xmlns:w="${WML_NAMESPACE}" w:type="paragraph" w:styleId="Heading${level}">` +
        `<w:name w:val="heading ${level}"/>${basedOn}<w:uiPriority w:val="9"/><w:unhideWhenUsed/><w:qFormat/>` +
        `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${level <= 2 ? 240 : 160}" w:after="80"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
        `<w:rPr><w:b/>${level >= 4 ? "<w:i/>" : ""}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`,
    ).root;
    styles.root.appendChild(style);
    document.office.markDirty(stylesPart.name);
    return `Heading${level}`;
  }
  // A file that never wrote a Normal style draws body text from its document
  // defaults: a paragraph with no style is Normal there.
  if (safeRequested.toLocaleLowerCase() === "normal") return undefined;
  throw new DocxLensError(
    "DOCX_UNSUPPORTED_EDIT",
    `The Word style ${safeRequested} does not exist in this file, so Spectra will not create a dangling style reference.`,
  );
}

async function setParagraphStyle(document: Document, paragraph: Paragraph, style: string) {
  const styleId = await resolveParagraphStyleId(document, style);
  let properties = paragraph.element.find(WML_NAMESPACE, "pPr");
  if (styleId === undefined) {
    const current = properties?.find(WML_NAMESPACE, "pStyle");
    if (current) {
      properties!.removeChild(current);
      document._markMainDirty();
    }
    return;
  }
  if (!properties) {
    properties = new XmlElement("pPr", "w");
    paragraph.element.insertBefore(properties, paragraph.element.children[0] ?? null);
  }
  let styleElement = properties.find(WML_NAMESPACE, "pStyle");
  if (!styleElement) {
    styleElement = new XmlElement("pStyle", "w");
    properties.insertBefore(styleElement, properties.children[0] ?? null);
  }
  styleElement.setAttributeNs(WML_NAMESPACE, "val", styleId);
  document._markMainDirty();
}

/**
 * Run children Spectra is able to write back.
 *
 * Everything a run may hold that is not in this set — a VML text box, a
 * DrawingML picture or chart, an embedded OLE object, an OMML equation, a
 * symbol glyph, a footnote reference — is content this lens does not model. It
 * lives inside `w:r`, so `setText` on that run would delete it: the paragraph
 * looks like text in the projection and is a picture in the file.
 */
const WRITABLE_RUN_CHILDREN = new Set([
  "rPr", "t", "br", "tab", "cr", "noBreakHyphen", "softHyphen", "lastRenderedPageBreak",
]);

/**
 * True when every child of this run is text Spectra can reproduce.
 *
 * A `false` answer is a preservation guarantee, not a limitation to work
 * around: the run is left exactly as Word wrote it, and new text goes into a
 * new run beside it.
 */
function writableRun(run: Run) {
  return run.element
    .elements()
    .every(
      (child) =>
        child.namespaceUri() === WML_NAMESPACE &&
        WRITABLE_RUN_CHILDREN.has(child.localName),
    );
}

function replaceRunText(document: Document, run: Run, text: string) {
  const properties = run.element.find(WML_NAMESPACE, "rPr");
  for (const child of [...run.element.children]) {
    if (child !== properties) run.element.removeChild(child);
  }
  const chunks = text.split(/([\t\n])/);
  for (const chunk of chunks) {
    if (!chunk) continue;
    if (chunk === "\t") {
      run.element.appendChild(new XmlElement("tab", "w"));
      continue;
    }
    if (chunk === "\n") {
      run.element.appendChild(new XmlElement("br", "w"));
      continue;
    }
    const value = new XmlElement("t", "w");
    if (/^\s|\s$/.test(chunk)) value.setAttribute("xml:space", "preserve");
    value.appendChild(new XmlText(chunk));
    run.element.appendChild(value);
  }
  document._markMainDirty();
}

function replaceParagraphText(document: Document, paragraph: Paragraph, text: string) {
  const runs = paragraph.runs().filter(writableRun);
  if (runs.length) {
    replaceRunText(document, runs[0]!, text);
    for (const run of runs.slice(1)) replaceRunText(document, run, "");
    return;
  }
  const run = new XmlElement("r", "w");
  paragraph.element.appendChild(run);
  replaceRunText(document, paragraph.runs().at(-1)!, text);
}

const CUSTOM_XML_PROPS_RELATIONSHIP =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps";
const CUSTOM_XML_PROPS_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/customXml";

function dataBindingsForCell(cell: XmlElement) {
  const bindings = new Set<XmlElement>();
  for (const element of descendants(cell)) {
    if (element.namespaceUri() === WML_NAMESPACE && element.localName === "dataBinding")
      bindings.add(element);
  }
  for (let ancestor = cell.parent; ancestor; ancestor = ancestor.parent) {
    if (ancestor.namespaceUri() === WML_NAMESPACE && ancestor.localName === "sdt") {
      for (const element of descendants(ancestor)) {
        if (element.namespaceUri() === WML_NAMESPACE && element.localName === "dataBinding")
          bindings.add(element);
      }
    }
    if (ancestor.namespaceUri() === WML_NAMESPACE && ancestor.localName === "tbl") break;
  }
  return [...bindings];
}

function xpathNamespaces(prefixMappings: string | undefined) {
  const namespaces = new Map<string, string>();
  if (!prefixMappings?.trim()) return namespaces;
  const expression = /xmlns:([A-Za-z_][\w.-]*)\s*=\s*(['"])(.*?)\2/g;
  let consumed = "";
  for (const match of prefixMappings.matchAll(expression)) {
    namespaces.set(match[1]!, match[3]!);
    consumed += match[0];
  }
  if (!namespaces.size || consumed.replace(/\s/g, "") !== prefixMappings.replace(/\s/g, ""))
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "This bound Word cell uses namespace mappings Spectra cannot resolve safely.",
    );
  return namespaces;
}

function resolveBoundElement(root: XmlElement, xpath: string, prefixMappings?: string) {
  if (!xpath.startsWith("/") || /\/\/|@|\*|\(|\)|\||::/.test(xpath))
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "This bound Word cell uses an XPath Spectra cannot update safely.",
    );
  const namespaces = xpathNamespaces(prefixMappings);
  const steps = xpath.slice(1).split("/").filter(Boolean).map((raw) => {
    const match = raw.match(/^([A-Za-z_][\w.-]*)(?::([A-Za-z_][\w.-]*))?(?:\[(\d+)\])?$/);
    if (!match)
      throw new DocxLensError(
        "DOCX_UNSUPPORTED_EDIT",
        "This bound Word cell uses an XPath step Spectra cannot update safely.",
      );
    const prefix = match[2] ? match[1]! : null;
    const localName = match[2] ?? match[1]!;
    const namespace = prefix ? namespaces.get(prefix) : null;
    if (prefix && namespace === undefined)
      throw new DocxLensError(
        "DOCX_UNSUPPORTED_EDIT",
        `The bound Word cell uses the undeclared XPath prefix ${prefix}.`,
      );
    return { localName, namespace, index: Number(match[3] ?? 1) };
  });
  if (!steps.length)
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "This bound Word cell has an empty XPath.");
  const first = steps.shift()!;
  let current: XmlElement | undefined =
    root.localName === first.localName && root.namespaceUri() === first.namespace && first.index === 1
      ? root
      : undefined;
  for (const step of steps) {
    current = current?.elements().filter(
      (element) => element.localName === step.localName && element.namespaceUri() === step.namespace,
    )[step.index - 1];
  }
  if (!current)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "The bound Word cell no longer resolves to exactly one Custom XML element.",
    );
  if (current.elements().length)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "The bound Word cell targets structured Custom XML, so Spectra will not flatten it into text.",
    );
  return current;
}

async function customXmlTargets(document: Document, cell: NativeTableCell) {
  const bindings = dataBindingsForCell(cell.element);
  const targets: Array<{ partName: string; element: XmlElement }> = [];
  for (const binding of bindings) {
    const itemId = binding.getAttributeNs(WML_NAMESPACE, "storeItemID")?.toLocaleLowerCase();
    const xpath = binding.getAttributeNs(WML_NAMESPACE, "xpath");
    if (!itemId || !xpath)
      throw new DocxLensError(
        "DOCX_UNSUPPORTED_EDIT",
        "This bound Word cell is missing its Custom XML identity or XPath.",
      );
    const matches: Array<{ partName: string; root: XmlElement }> = [];
    for (const part of document.office.package.parts()) {
      if (!/^\/customxml\/item\d*\.xml$/i.test(part.name)) continue;
      const propsRelationships = part.relationships().byType(CUSTOM_XML_PROPS_RELATIONSHIP);
      for (const relationship of propsRelationships) {
        const propsPart = document.office.package.relatedPart(part, relationship.id);
        if (!propsPart) continue;
        const props = await document.office.xml(propsPart.name);
        const candidateId =
          props.root.getAttributeNs(CUSTOM_XML_PROPS_NAMESPACE, "itemID") ??
          props.root.getAttribute("itemID");
        if (candidateId?.toLocaleLowerCase() !== itemId) continue;
        matches.push({ partName: part.name, root: (await document.office.xml(part.name)).root });
      }
    }
    if (matches.length !== 1)
      throw new DocxLensError(
        "DOCX_UNSUPPORTED_EDIT",
        "The bound Word cell does not map to one unique Custom XML data store.",
      );
    const match = matches[0]!;
    targets.push({
      partName: match.partName,
      element: resolveBoundElement(
        match.root,
        xpath,
        binding.getAttributeNs(WML_NAMESPACE, "prefixMappings"),
      ),
    });
  }
  return targets;
}

async function boundCustomXmlPartNames(document: Document) {
  const itemIds = new Set<string>();
  for (const element of descendants(document.body())) {
    if (element.localName !== "dataBinding" || element.namespaceUri() !== WML_NAMESPACE)
      continue;
    const itemId = element.getAttributeNs(WML_NAMESPACE, "storeItemID")?.toLocaleLowerCase();
    if (itemId) itemIds.add(itemId);
  }
  if (!itemIds.size) return [];
  const names: string[] = [];
  for (const part of document.office.package.parts()) {
    if (!/^\/customxml\/item\d*\.xml$/i.test(part.name)) continue;
    const propsRelationships = part.relationships().byType(CUSTOM_XML_PROPS_RELATIONSHIP);
    for (const relationship of propsRelationships) {
      const propsPart = document.office.package.relatedPart(part, relationship.id);
      if (!propsPart) continue;
      const props = await document.office.xml(propsPart.name);
      const candidateId =
        props.root.getAttributeNs(CUSTOM_XML_PROPS_NAMESPACE, "itemID") ??
        props.root.getAttribute("itemID");
      if (!candidateId || !itemIds.has(candidateId.toLocaleLowerCase())) continue;
      names.push(part.name);
    }
  }
  return names;
}

/**
 * The cell's paragraphs for `count` pieces of new content, kept one for one:
 * piece i rewrites paragraph i (its style, spacing and id stay), a piece past
 * the end gets a new paragraph shaped like the last one, and a paragraph no
 * piece reaches is removed.
 */
function cellParagraphTargets(document: Document, cell: NativeTableCell, count: number) {
  const existing = cell.paragraphElements();
  if (!existing.length)
    throw new DocxLensError(
      "DOCX_TABLE_WRITE_UNSUPPORTED",
      "This Word table cell has no writable paragraph container.",
    );
  const targets = existing.slice(0, count);
  const template = existing.at(-1)!;
  while (targets.length < count) {
    const previous = targets.at(-1)!;
    const paragraph = new XmlElement("p", template.prefix);
    const parent = previous.parent!;
    parent.insertBefore(paragraph, parent.children[parent.children.indexOf(previous) + 1] ?? null);
    const properties = template.find(WML_NAMESPACE, "pPr");
    if (properties) {
      const copy = properties.clone();
      paragraph.appendChild(copy);
      const section = copy.find(WML_NAMESPACE, "sectPr");
      if (section) copy.removeChild(section);
    }
    targets.push(paragraph);
  }
  for (const extra of existing.slice(count)) extra.parent?.removeChild(extra);
  if (existing.length !== count) document._markMainDirty();
  return targets.map((element) => Paragraph._wrap(document, element));
}

/**
 * New cell content split into its paragraphs. Content from an older client
 * marks no paragraph ends; in a cell of several paragraphs and no line
 * breaks, each "\n" can only have been one of them.
 */
function cellContentParagraphs(cell: NativeTableCell, content: readonly DocxRichInline[]) {
  if (content.some((item) => item.kind === "text" && item.text.includes(CELL_PARAGRAPH_BREAK)))
    return cellParagraphs(content) as DocxRichInline[][];
  const paragraphs = cell.paragraphElements();
  const breaks = paragraphs.some((paragraph) => hasWml(paragraph, "br", "cr"));
  if (paragraphs.length < 2 || breaks) return [[...content]];
  return cellParagraphs(content.map((item) =>
    item.kind === "text" ? { ...item, text: item.text.replaceAll("\n", CELL_PARAGRAPH_BREAK) } : item,
  )) as DocxRichInline[][];
}

async function replaceTableCellText(
  document: Document,
  cell: NativeTableCell,
  text: string,
) {
  const targets = await customXmlTargets(document, cell);
  const plain = text.replaceAll(CELL_PARAGRAPH_BREAK, "\n");
  for (const target of targets) {
    for (const child of [...target.element.children]) target.element.removeChild(child);
    target.element.appendChild(new XmlText(plain));
    document.office.markDirty(target.partName);
  }
  const pieces = cellContentParagraphs(cell, [{ kind: "text", text }]).map((runs) =>
    runs.map((item) => item.kind === "text" ? item.text : "").join(""),
  );
  const paragraphs = cellParagraphTargets(document, cell, pieces.length);
  pieces.forEach((piece, index) => replaceParagraphText(document, paragraphs[index]!, piece));
}

async function replaceTableCellRich(
  document: Document,
  cell: NativeTableCell,
  inlineContent: readonly DocxRichInline[],
  options?: DocxWriteOptions,
) {
  const pieces = cellContentParagraphs(cell, inlineContent);
  const paragraphs = cellParagraphTargets(document, cell, pieces.length);
  for (const [index, piece] of pieces.entries())
    await replaceParagraphRich(document, paragraphs[index]!, piece, options);
}

function tableRows(table: NativeTable) {
  return shallowWmlChildren(table.element, "tr");
}

function tableCells(row: XmlElement) {
  return shallowWmlChildren(row, "tc");
}

/**
 * The cell an edit names. A row Word keeps shorter than the table's grid has no
 * cell there until someone writes in it; nothing written needs none.
 */
function writableTableCell(document: Document, table: NativeTable, rowIndex: number, columnIndex: number, written: boolean) {
  const found = table.rows()[rowIndex]?.cells()[columnIndex];
  if (found || !written) return found;
  if (!tableRows(table).length || columnIndex > 62 || rowIndex > 4_000)
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The target Word table cell no longer exists.");
  while (tableRows(table).length <= rowIndex) insertTableRow(document, table);
  const target = tableRows(table)[rowIndex]!;
  while (tableCells(target).length <= columnIndex) target.appendChild(emptyTableCell(tableCells(target).at(-1)));
  document._markMainDirty();
  return table.rows()[rowIndex]?.cells()[columnIndex];
}

const wordNumber = (element: XmlElement | undefined) => Number(element?.getAttributeNs(WML_NAMESPACE, "val")) || 0;

/** Each cell of a row with the grid column it starts in. */
function gridCells(row: XmlElement) {
  let column = wordNumber(row.find(WML_NAMESPACE, "trPr")?.find(WML_NAMESPACE, "gridBefore"));
  return tableCells(row).map((cell) => {
    const properties = cell.find(WML_NAMESPACE, "tcPr");
    const merge = properties?.find(WML_NAMESPACE, "vMerge");
    const entry = { cell, column, merge: merge ? (merge.getAttributeNs(WML_NAMESPACE, "val") === "restart" ? "restart" as const : "continue" as const) : null };
    column += Math.max(1, wordNumber(properties?.find(WML_NAMESPACE, "gridSpan")));
    return entry;
  });
}

/** A table whose rows can come and go: cells merged across or down are followed, a table inside a cell is not. */
function rowsOfEditableTable(table: NativeTable) {
  if (descendants(table.element).some((element) => element.namespaceUri() === WML_NAMESPACE && (element.localName === "tbl" || element.localName === "hMerge")))
    throw new DocxLensError("DOCX_TABLE_WRITE_UNSUPPORTED", "This Word table has a merged, nested or irregular grid. Its existing structure is preserved.");
  return tableRows(table);
}

function ordinaryTableTopology(table: NativeTable) {
  const rows = tableRows(table);
  const columns = rows[0] ? tableCells(rows[0]).length : 0;
  const grid = table.element.find(WML_NAMESPACE, "tblGrid");
  const gridColumns = grid?.elements().filter((element) => element.namespaceUri() === WML_NAMESPACE && element.localName === "gridCol") ?? [];
  const advanced = descendants(table.element).some((element) => element.namespaceUri() === WML_NAMESPACE && (
    ["tbl", "vMerge", "hMerge"].includes(element.localName) ||
    (element.localName === "gridSpan" && wordAttr(element, "val") !== "1") ||
    (["gridBefore", "gridAfter"].includes(element.localName) && wordAttr(element, "val") !== "0")
  ));
  if (!columns || rows.some((row) => tableCells(row).length !== columns) || (grid && gridColumns.length !== columns) || advanced)
    throw new DocxLensError("DOCX_TABLE_WRITE_UNSUPPORTED", "This Word table has a merged, nested or irregular grid. Its existing structure is preserved.");
  return { rows, columns, grid, gridColumns };
}

function emptyTableCell(template?: XmlElement) {
  const cell = new XmlElement("tc", "w");
  const properties = template?.find(WML_NAMESPACE, "tcPr");
  if (properties) cell.appendChild(properties.clone());
  const paragraph = new XmlElement("p", "w");
  const run = new XmlElement("r", "w");
  const text = new XmlElement("t", "w");
  text.appendChild(new XmlText(""));
  run.appendChild(text);
  paragraph.appendChild(run);
  cell.appendChild(paragraph);
  return cell;
}

function insertTableRow(document: Document, table: NativeTable, rowIndex?: number) {
  const rows = rowsOfEditableTable(table);
  if (!rows.length) throw new DocxLensError("DOCX_TABLE_WRITE_UNSUPPORTED", "The Word table has no row template.");
  const index = rowIndex === undefined ? rows.length : Math.min(rowIndex, rows.length);
  const template = rows[Math.max(0, index - 1)] ?? rows[0]!;
  const below = rows[index] ? gridCells(rows[index]!) : [];
  const row = new XmlElement("tr", "w");
  for (const { cell, column, merge } of gridCells(template)) {
    const added = emptyTableCell(cell);
    const carried = added.elements().find((child) => child.localName === "tcPr")?.elements().find((child) => child.localName === "vMerge");
    // Inside a merge that goes on below, the new cell belongs to it; under its end it stands alone.
    if (carried) {
      const goesOn = merge && below.some((entry) => entry.column === column && entry.merge === "continue");
      if (goesOn) carried.removeAttributeNs(WML_NAMESPACE, "val");
      else carried.parent?.removeChild(carried);
    }
    row.appendChild(added);
  }
  const before = template.find(WML_NAMESPACE, "trPr")?.find(WML_NAMESPACE, "gridBefore");
  (rows[0]!.parent ?? table.element).insertBefore(row, rows[index] ?? null);
  if (before) {
    const properties = new XmlElement("trPr", "w");
    row.insertBefore(properties, row.children[0] ?? null);
    properties.appendChild(before.clone());
  }
  document._markMainDirty();
}

function deleteTableRow(document: Document, table: NativeTable, rowIndex: number) {
  const rows = rowsOfEditableTable(table);
  if (rows.length <= 1 || !rows[rowIndex])
    throw new DocxLensError("DOCX_TABLE_WRITE_UNSUPPORTED", "A Word table must keep at least one row.");
  // A merge that starts in this row starts in the next one instead.
  const below = rows[rowIndex + 1] ? gridCells(rows[rowIndex + 1]!) : [];
  for (const { column, merge } of gridCells(rows[rowIndex]!)) {
    if (merge !== "restart") continue;
    const next = below.find((entry) => entry.column === column && entry.merge === "continue");
    next?.cell.find(WML_NAMESPACE, "tcPr")?.find(WML_NAMESPACE, "vMerge")?.setAttributeNs(WML_NAMESPACE, "val", "restart");
  }
  rows[rowIndex]!.parent?.removeChild(rows[rowIndex]!);
  document._markMainDirty();
}

function insertTableColumn(document: Document, table: NativeTable, columnIndex?: number) {
  const { rows, columns, grid, gridColumns } = ordinaryTableTopology(table);
  const index = columnIndex === undefined ? columns : Math.min(columnIndex, columns);
  for (const row of rows) {
    const cells = tableCells(row);
    const template = cells[Math.max(0, Math.min(index - 1, cells.length - 1))];
    row.insertBefore(emptyTableCell(template), cells[index] ?? null);
  }
  if (grid) {
    const template = gridColumns[Math.max(0, index - 1)]!;
    grid.insertBefore(template.clone(), gridColumns[index] ?? null);
  }
  document._markMainDirty();
}

function deleteTableColumn(document: Document, table: NativeTable, columnIndex: number) {
  const { rows, columns, grid, gridColumns } = ordinaryTableTopology(table);
  if (columns <= 1)
    throw new DocxLensError("DOCX_TABLE_WRITE_UNSUPPORTED", "A Word table must keep at least one column.");
  if (columnIndex >= columns)
    throw new DocxLensError("DOCX_TABLE_WRITE_UNSUPPORTED", "The target Word table column no longer exists.");
  for (const row of rows) {
    const cells = tableCells(row);
    if (cells[columnIndex]) row.removeChild(cells[columnIndex]!);
  }
  if (grid) grid.removeChild(gridColumns[columnIndex]!);
  document._markMainDirty();
}

function updateImage(
  document: Document,
  region: NativeRegion,
  operation: Extract<DocxSemanticDelta, { kind: "update-image" }>,
) {
  const drawings = descendants(region.element).filter(
    (element) => element.namespaceUri() === WML_NAMESPACE && element.localName === "drawing",
  );
  const drawing = drawings.find((candidate) =>
    nativeImageContent(document, candidate).some(
      (image) =>
        image.kind === "image" &&
        image.partName === operation.partName &&
        (!operation.occurrenceId || image.occurrenceId === operation.occurrenceId),
    ),
  );
  if (!drawing)
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", `The Word image ${operation.partName} no longer exists.`);
  applyImagePresentation(drawing, operation);
  document._markMainDirty();
}

async function releaseUnownedImagePart(document: Document, partName: string) {
  const packageModel = document.office.package;
  const parts = packageModel.parts();
  for (const owner of parts) {
    const relationships = owner.relationships().all();
    for (const relationship of relationships) {
      if (packageModel.relatedPart(owner, relationship.id)?.name !== partName)
        continue;
      let used = false;
      if (owner.name === document.office.mainPart.name) {
        used = descendants(document.body()).some(
          (candidate) =>
            candidate.namespaceUri() === DRAWINGML_NAMESPACE &&
            candidate.localName === "blip" &&
            candidate.getAttributeNs(OFFICE_RELATIONSHIP_NAMESPACE, "embed") === relationship.id,
        );
      } else if (owner.contentType.includes("xml")) {
        try {
          const xml = await document.office.xml(owner.name);
          used = descendants(xml.root).some(
            (candidate) =>
              candidate.namespaceUri() === DRAWINGML_NAMESPACE &&
              candidate.localName === "blip" &&
              candidate.getAttributeNs(OFFICE_RELATIONSHIP_NAMESPACE, "embed") === relationship.id,
          );
        } catch {
          // An unrelated or unreadable XML part does not own a live drawing.
        }
      }
      if (!used) owner.relationships().remove(relationship.id);
    }
  }
  const stillOwned = packageModel.parts().some((owner) =>
    owner.relationships().all().some(
      (relationship) => packageModel.relatedPart(owner, relationship.id)?.name === partName,
    ),
  );
  if (!stillOwned) packageModel.removePart(partName);
}

async function deleteImage(
  document: Document,
  region: NativeRegion,
  operation: Extract<DocxSemanticDelta, { kind: "delete-image" }>,
) {
  const drawing = imageDrawing(
    document,
    region.element,
    operation.partName,
    operation.occurrenceId,
  );
  if (!drawing)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      `The Word image ${operation.partName} no longer exists in the selected region.`,
    );
  const run = drawing.parent?.localName === "r" ? drawing.parent : undefined;
  if (!run || run.elements().some((child) => child !== drawing && child.localName !== "rPr"))
    throw new DocxLensError(
      "DOCX_REGION_READ_ONLY",
      "This Word picture shares a run with native content that Spectra cannot safely remove.",
    );
  const paragraph = run.parent?.localName === "p" ? run.parent : undefined;
  if (!paragraph)
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The Word picture has no editable paragraph container.");
  paragraph.removeChild(run);
  await releaseUnownedImagePart(document, operation.partName);
  document._markMainDirty();
}

async function insertImage(
  document: Document,
  region: NativeRegion,
  operation: Extract<DocxSemanticDelta, { kind: "insert-image" }>,
  options?: DocxWriteOptions,
) {
  const paragraph = region.paragraph ?? (() => {
    if (!region.table || operation.row === undefined || operation.column === undefined) return undefined;
    const cell = region.table.rows()[operation.row]?.cells()[operation.column];
    const element = cell?.paragraphElements()[0];
    return element ? Paragraph._wrap(document, element) : undefined;
  })();
  if (!paragraph)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "A new Word picture can only be inserted into a paragraph or an editable text cell.",
    );
  if (operation.partName) {
    const source = imageDrawing(document, document.body(), operation.partName);
    const sourceRun = source?.parent?.localName === "r" ? source.parent : undefined;
    if (!sourceRun || sourceRun.elements().some((child) => child !== source && child.localName !== "rPr"))
      throw new DocxLensError(
        "DOCX_UNSUPPORTED_EDIT",
        "The retained Word picture cannot be restored without copying unrelated run content.",
      );
    const restored = sourceRun.clone();
    // Looked up once attached: a detached clone cannot resolve its prefixes.
    paragraph.element.appendChild(restored);
    const docPr = descendants(restored).find(
      (candidate) =>
        candidate.namespaceUri() === WORDPROCESSING_DRAWING_NAMESPACE &&
        candidate.localName === "docPr",
    );
    const nativeId = operation.occurrenceId?.match(/^docpr:(\d+)$/)?.[1];
    if (docPr && nativeId) docPr.setAttribute("id", nativeId);
    document._markMainDirty();
    return;
  }
  if (!operation.assetId)
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The authored Word picture has no durable asset identity.");
  await appendAuthoredImage(document, paragraph.element, {
    kind: "image",
    assetId: operation.assetId,
    mediaType: operation.mediaType,
    altText: operation.altText ?? "",
    ...(operation.widthEmu ? { widthEmu: operation.widthEmu } : {}),
    ...(operation.heightEmu ? { heightEmu: operation.heightEmu } : {}),
    placement: "inline",
    ...(operation.crop ? { crop: operation.crop } : {}),
  }, options);
  document._markMainDirty();
}

async function replaceImage(
  document: Document,
  region: NativeRegion,
  operation: Extract<DocxSemanticDelta, { kind: "replace-image" }>,
  options?: DocxWriteOptions,
) {
  const target = imageDrawing(
    document,
    region.element,
    operation.partName,
    operation.occurrenceId,
  );
  if (!target)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      `The Word image ${operation.partName} no longer exists in the selected region.`,
    );
  const replacement = await resolveAuthoredImage(document, {
    kind: "image",
    assetId: operation.assetId,
    mediaType: operation.mediaType,
    altText: operation.altText ?? "",
    ...(operation.widthEmu ? { widthEmu: operation.widthEmu } : {}),
    ...(operation.heightEmu ? { heightEmu: operation.heightEmu } : {}),
    placement: "inline",
    ...(operation.crop ? { crop: operation.crop } : {}),
  }, options);
  const replacementDrawing = imageDrawing(document, document.body(), replacement.partName);
  const replacementBlip = replacementDrawing && descendants(replacementDrawing).find(
    (candidate) => candidate.namespaceUri() === DRAWINGML_NAMESPACE && candidate.localName === "blip",
  );
  const targetBlip = descendants(target).find(
    (candidate) => candidate.namespaceUri() === DRAWINGML_NAMESPACE && candidate.localName === "blip",
  );
  const replacementRelId = replacementBlip?.getAttributeNs(OFFICE_RELATIONSHIP_NAMESPACE, "embed");
  if (!replacementDrawing || !replacementBlip || !targetBlip || !replacementRelId)
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The replacement Word image drawing was not created.");
  targetBlip.setAttributeNs(OFFICE_RELATIONSHIP_NAMESPACE, "embed", replacementRelId);
  applyImagePresentation(target, {
    altText: operation.altText,
    widthEmu: operation.widthEmu,
    heightEmu: operation.heightEmu,
    crop: operation.crop,
  });
  removeAddedImageParagraph(document, replacement.partName);
  // Keep the old media part in the package. A retained picture can be shared
  // by a header/footer or another preserved relationship that is outside this
  // body region; orphan media is harmless, deleting shared media is not.
  document._markMainDirty();
}

/**
 * Word's `w:pPr` and `w:rPr` children are a *sequence*, not a set: a property
 * written in the wrong position produces a document.xml that Word repairs on
 * open, and a repaired file is a lost file. These are the ECMA-376 orders, and
 * `orderedChild` is the only way this module creates a property element.
 */
const PPR_ORDER: readonly string[] = [
  "pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl",
  "numPr", "suppressLineNumbers", "pBdr", "shd", "tabs", "suppressAutoHyphens",
  "kinsoku", "wordWrap", "overflowPunct", "topLinePunct", "autoSpaceDE",
  "autoSpaceDN", "bidi", "adjustRightInd", "snapToGrid", "spacing", "ind",
  "contextualSpacing", "mirrorIndents", "suppressOverlap", "jc", "textDirection",
  "textAlignment", "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr",
  "sectPr", "pPrChange",
];

const RPR_ORDER: readonly string[] = [
  "rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike",
  "dstrike", "outline", "shadow", "emboss", "imprint", "noProof", "snapToGrid",
  "vanish", "webHidden", "color", "spacing", "w", "kern", "position", "sz",
  "szCs", "highlight", "u", "effect", "bdr", "shd", "fitText", "vertAlign",
  "rtl", "cs", "em", "lang", "eastAsianLayout", "specVanish", "oMath",
];

const WORD_HIGHLIGHTS = new Set([
  "yellow", "green", "cyan", "magenta", "blue", "red", "darkBlue", "darkCyan",
  "darkGreen", "darkMagenta", "darkRed", "darkYellow", "darkGray", "lightGray",
  "black", "white", "none",
]);

function orderedChild(parent: XmlElement, localName: string, order: readonly string[]) {
  const existing = parent.find(WML_NAMESPACE, localName);
  if (existing) return existing;
  const created = new XmlElement(localName, "w");
  const rank = order.indexOf(localName);
  const reference =
    parent.elements().find((child) => {
      // Newly created prefixed children may not resolve their inherited
      // namespace until attached to the package. The parent is a Word
      // property element, so order its known Word children by local name.
      const childRank = order.indexOf(child.localName);
      return childRank >= 0 && childRank > rank;
    }) ?? null;
  parent.insertBefore(created, reference);
  return created;
}

function dropChild(parent: XmlElement, localName: string) {
  const existing = parent.find(WML_NAMESPACE, localName);
  if (existing) parent.removeChild(existing);
}

/**
 * A toggle written as Word writes it. Turning one *off* has to be an explicit
 * `w:val="0"`, not a missing element: a paragraph style may already be bold, and
 * deleting the direct property would leave the text bold after the writer asked
 * for it not to be (§17.7.3 — only direct formatting can force a toggle off).
 */
function setToggle(properties: XmlElement, localName: string, on: boolean) {
  const element = orderedChild(properties, localName, RPR_ORDER);
  if (on) element.removeAttributeNs(WML_NAMESPACE, "val");
  else element.setAttributeNs(WML_NAMESPACE, "val", "0");
}

function safeFontName(value: string) {
  // Word font names are Unicode strings. `\w` is ASCII-only in JavaScript,
  // so the old guard rejected valid CJK, kana and accented family names before
  // they could reach the native writer. Keep the existing conservative
  // punctuation policy while allowing Unicode letters, combining marks,
  // numbers, connector punctuation and normal spaces.
  const family = firstNativeFontFamily(value);
  if (!family)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "That font name cannot be written safely into a Word file.",
    );
  return family;
}

function safeHexColor(value: string) {
  const hex = value.replace(/^#/, "");
  if (!/^[0-9A-Fa-f]{6}$/.test(hex))
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "Word colours must be six hexadecimal digits.",
    );
  return hex.toUpperCase();
}

function runProperties(run: XmlElement) {
  const existing = run.find(WML_NAMESPACE, "rPr");
  if (existing) return existing;
  const created = new XmlElement("rPr", "w");
  run.insertBefore(created, run.children[0] ?? null);
  return created;
}

function paragraphProperties(paragraph: Paragraph) {
  const existing = paragraph.element.find(WML_NAMESPACE, "pPr");
  if (existing) return existing;
  const created = new XmlElement("pPr", "w");
  paragraph.element.insertBefore(created, paragraph.element.children[0] ?? null);
  return created;
}

/**
 * Applies one set of run properties to every run in the paragraph.
 *
 * Spectra's editor formats a selection; Word stores formatting per run. The
 * lens deliberately writes the paragraph's runs uniformly rather than splitting
 * them: splitting a run is how a round-trip loses a comment anchor or a bookmark
 * that sits between two halves of a sentence. So the projection only reports a
 * run property when every run agrees on it, and a write only happens when the
 * writer changed that agreed value.
 */
function applyRunFormatToElement(
  document: Document,
  run: XmlElement,
  format: DocxRunFormat,
) {
  const properties = runProperties(run);
  if (format.bold !== undefined) setToggle(properties, "b", format.bold);
  if (format.italic !== undefined) setToggle(properties, "i", format.italic);
  if (format.strike !== undefined) setToggle(properties, "strike", format.strike);
  if (format.verticalAlign !== undefined) {
    if (!format.verticalAlign) dropChild(properties, "vertAlign");
    else
      orderedChild(properties, "vertAlign", RPR_ORDER).setAttributeNs(
        WML_NAMESPACE,
        "val",
        format.verticalAlign,
      );
  }
  if (format.smallCaps !== undefined) setToggle(properties, "smallCaps", Boolean(format.smallCaps));
  if (format.allCaps !== undefined) setToggle(properties, "caps", Boolean(format.allCaps));
  if (format.underline !== undefined) {
    orderedChild(properties, "u", RPR_ORDER).setAttributeNs(
      WML_NAMESPACE,
      "val",
      format.underline ? "single" : "none",
    );
  }
  if (format.fontFamily !== undefined) {
    if (!format.fontFamily) dropChild(properties, "rFonts");
    else {
      const fonts = orderedChild(properties, "rFonts", RPR_ORDER);
      const name = safeFontName(format.fontFamily);
      for (const slot of ["ascii", "hAnsi", "eastAsia", "cs"])
        fonts.setAttributeNs(WML_NAMESPACE, slot, name);
      for (const slot of [
        "asciiTheme",
        "hAnsiTheme",
        "eastAsiaTheme",
        "csTheme",
        "cstheme",
      ])
        fonts.removeAttributeNs(WML_NAMESPACE, slot);
    }
  }
  if (format.fontSizePoints !== undefined) {
    if (!format.fontSizePoints) {
      dropChild(properties, "sz");
      dropChild(properties, "szCs");
    } else {
      const halfPoints = String(
        Math.round(Math.min(400, Math.max(4, format.fontSizePoints)) * 2),
      );
      orderedChild(properties, "sz", RPR_ORDER).setAttributeNs(WML_NAMESPACE, "val", halfPoints);
      orderedChild(properties, "szCs", RPR_ORDER).setAttributeNs(WML_NAMESPACE, "val", halfPoints);
    }
  }
  if (format.color !== undefined) {
    if (!format.color) dropChild(properties, "color");
    else {
      const color = orderedChild(properties, "color", RPR_ORDER);
      color.setAttributeNs(WML_NAMESPACE, "val", safeHexColor(format.color));
      color.removeAttributeNs(WML_NAMESPACE, "themeColor");
    }
  }
  if (format.highlight !== undefined) {
    if (!format.highlight || format.highlight === "none") dropChild(properties, "highlight");
    else {
      if (!WORD_HIGHLIGHTS.has(format.highlight))
        throw new DocxLensError(
          "DOCX_UNSUPPORTED_EDIT",
          "Word highlights are a fixed set of named colours; this one has no Word equivalent.",
        );
      orderedChild(properties, "highlight", RPR_ORDER).setAttributeNs(WML_NAMESPACE, "val", format.highlight);
    }
  }
  if (format.shading !== undefined) {
    if (!format.shading) dropChild(properties, "shd");
    else {
      const shading = orderedChild(properties, "shd", RPR_ORDER);
      shading.setAttributeNs(WML_NAMESPACE, "val", "clear");
      shading.setAttributeNs(WML_NAMESPACE, "color", "auto");
      shading.setAttributeNs(WML_NAMESPACE, "fill", safeHexColor(format.shading));
    }
  }
  document._markMainDirty();
}

function safeHyperlink(value: string) {
  if (!/^(?:https?:|mailto:)/i.test(value) || /[\u0000-\u001f\u007f]/u.test(value))
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "Only http(s) and mailto hyperlinks can be written into a native Word file.",
    );
  return value;
}

function hyperlinkRelationship(document: Document, href: string) {
  const target = safeHyperlink(href);
  const existing = document.office.mainPart
    .relationships()
    .all()
    .find(
      (relationship) =>
        relationship.type === HYPERLINK_RELATIONSHIP &&
        relationship.targetMode === "External" &&
        relationship.target === target,
    );
  return (
    existing ??
    document.office.mainPart.relationships().add({
      type: HYPERLINK_RELATIONSHIP,
      target,
      targetMode: "External",
    })
  ).id;
}

function appendRichText(
  document: Document,
  parent: XmlElement,
  text: string,
  format?: DocxRunFormat,
  href?: string,
) {
  const run = new XmlElement("r", "w");
  if (format) applyRunFormatToElement(document, run, format);
  const chunks = text.split(/([\t\n])/u);
  for (const chunk of chunks) {
    if (!chunk) continue;
    if (chunk === "\t") {
      run.appendChild(new XmlElement("tab", "w"));
      continue;
    }
    if (chunk === "\n") {
      run.appendChild(new XmlElement("br", "w"));
      continue;
    }
    const value = new XmlElement("t", "w");
    if (/^\s|\s$/u.test(chunk)) value.setAttribute("xml:space", "preserve");
    value.appendChild(new XmlText(chunk));
    run.appendChild(value);
  }
  if (href) {
    const link = new XmlElement("hyperlink", "w");
    const anchor = internalAnchor(href);
    if (anchor) {
      link.setAttribute("w:anchor", anchor);
      link.setAttribute("w:history", "1");
    } else link.setAttributeNs(OFFICE_RELATIONSHIP_NAMESPACE, "id", hyperlinkRelationship(document, href));
    link.appendChild(run);
    parent.appendChild(link);
  } else parent.appendChild(run);
}

function equationRootForDisplay(value: string, display?: "inline" | "block") {
  const root = parseXml(value).root;
  if (root.namespaceUri() !== OMML_NAMESPACE)
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The equation is not valid Office Math markup.");
  if (!display) return root;
  if (display === "inline") {
    if (root.localName === "oMath") return root;
    const inline = root.find(OMML_NAMESPACE, "oMath");
    if (!inline)
      throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The display equation has no native oMath body.");
    return inline.clone();
  }
  if (root.localName === "oMathPara") return root;
  if (root.localName !== "oMath")
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The equation root is not a supported native math element.");
  return parseXml(
    `<m:oMathPara xmlns:m="${OMML_NAMESPACE}">${serializeNode(root)}</m:oMathPara>`,
  ).root;
}

/** An equation with a command Word has no counterpart for, kept as its own letters rather than lost. */
function literalOmml(latex: string) {
  const letters = latex.replace(/\\([a-zA-Z]+)/g, (command) => LITERAL_COMMANDS[command] ?? command.slice(1)).replace(/[{}]/g, "");
  const escaped = letters.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<m:oMath xmlns:m="${OMML_NAMESPACE}"><m:r><m:t xml:space="preserve">${escaped}</m:t></m:r></m:oMath>`;
}

const LITERAL_COMMANDS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(OMML_SYMBOLS).map(([symbol, command]) => [command.replace(/[{}\s]/g, ""), symbol]),
);

function appendNativeOmml(
  paragraph: XmlElement,
  value: string,
  display?: "inline" | "block",
) {
  paragraph.appendChild(equationRootForDisplay(value, display));
}

function applyEquationLayout(
  document: Document,
  paragraph: Paragraph,
  operation: Extract<DocxSemanticDelta, { kind: "set-equation-layout" }>,
) {
  const roots = descendants(paragraph.element).filter(
    (candidate) =>
      candidate.namespaceUri() === OMML_NAMESPACE &&
      (candidate.localName === "oMath" || candidate.localName === "oMathPara"),
  );
  const root = roots.find((candidate) =>
    candidate.parent?.namespaceUri() === WML_NAMESPACE ||
    candidate.parent?.namespaceUri() === OMML_NAMESPACE,
  );
  if (!root)
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The selected Word region has no native equation.");
  if (operation.display) {
    const desired = equationRootForDisplay(serializeNode(root), operation.display);
    if (desired.localName !== root.localName) {
      const parent = root.parent;
      if (!parent)
        throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The native equation has no writable paragraph parent.");
      parent.insertBefore(desired, root);
      parent.removeChild(root);
    }
  }
  if (operation.alignment) {
    // Equation projection uses center as its native default. Keep even a
    // requested left alignment explicit so the readback identity survives.
    orderedChild(paragraphProperties(paragraph), "jc", PPR_ORDER).setAttributeNs(
      WML_NAMESPACE,
      "val",
      operation.alignment,
    );
    document._markMainDirty();
  } else document._markMainDirty();
}

function imageBytesMatch(bytes: Uint8Array, mediaType: "image/png" | "image/jpeg") {
  const png = bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  const jpeg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
  return mediaType === "image/png" ? png : jpeg;
}

async function resolveAuthoredImage(
  document: Document,
  image: Extract<DocxRichInline, { kind: "image" }>,
  options: DocxWriteOptions | undefined,
) {
  if (!image.assetId)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "This authored Word image has no durable asset identity. Upload it again before saving.",
    );
  const bytes = await options?.resolveAsset?.({
    assetId: image.assetId,
    mediaType: image.mediaType,
    altText: image.altText,
  });
  if (!bytes)
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "The Word image asset is unavailable or revoked. Restore or upload the image before saving.",
    );
  if (!imageBytesMatch(bytes, image.mediaType))
    throw new DocxLensError(
      "DOCX_UNSUPPORTED_EDIT",
      "The Word image asset does not match its declared PNG/JPEG media type.",
    );
  return document.addImage(bytes, {
    altText: image.altText,
    ...(image.widthEmu ? { widthEmu: image.widthEmu } : {}),
    ...(image.heightEmu ? { heightEmu: image.heightEmu } : {}),
  });
}

function removeAddedImageParagraph(document: Document, partName: string) {
  const drawing = imageDrawing(document, document.body(), partName);
  let run = drawing?.parent;
  while (run && run.localName !== "r") run = run.parent;
  const paragraph = run?.parent?.localName === "p" ? run.parent : undefined;
  if (!run || !paragraph) throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The native Word image drawing was not created.");
  run.parent?.removeChild(run);
  if (!paragraph.elements().length) paragraph.parent?.removeChild(paragraph);
  return { drawing, run };
}

function applyImagePresentation(
  drawing: XmlElement,
  presentation: Pick<Extract<DocxSemanticDelta, { kind: "update-image" }>, "altText" | "widthEmu" | "heightEmu" | "crop">,
) {
  const docPr = descendants(drawing).find(
    (candidate) => candidate.namespaceUri() === WORDPROCESSING_DRAWING_NAMESPACE && candidate.localName === "docPr",
  );
  const extent = descendants(drawing).find(
    (candidate) => candidate.namespaceUri() === WORDPROCESSING_DRAWING_NAMESPACE && candidate.localName === "extent",
  );
  if (presentation.altText !== undefined && docPr) docPr.setAttribute("descr", presentation.altText);
  if (presentation.widthEmu !== undefined && extent) extent.setAttribute("cx", String(presentation.widthEmu));
  if (presentation.heightEmu !== undefined && extent) extent.setAttribute("cy", String(presentation.heightEmu));
  if (presentation.crop) {
    let srcRect = descendants(drawing).find(
      (candidate) => candidate.namespaceUri() === DRAWINGML_NAMESPACE && candidate.localName === "srcRect",
    );
    if (!srcRect) {
      const blip = descendants(drawing).find(
        (candidate) => candidate.namespaceUri() === DRAWINGML_NAMESPACE && candidate.localName === "blip",
      );
      const blipFill = blip?.parent;
      if (!blipFill) throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The Word image crop cannot be represented safely.");
      srcRect = new XmlElement("srcRect", "a");
      blipFill.insertBefore(srcRect, blip);
    }
    for (const [axis, key] of [["l", "left"], ["t", "top"], ["r", "right"], ["b", "bottom"]] as const) {
      const value = presentation.crop[key];
      if (value === undefined) srcRect.removeAttribute(axis);
      else srcRect.setAttribute(axis, String(Math.round(value * 100000)));
    }
  }
}

/** A picture the document already holds, drawn once more: copied text brings its pictures along. */
function repeatedImageRun(document: Document, image: Extract<DocxRichInline, { kind: "image" }>) {
  if (image.assetId || !image.partName) return undefined;
  const drawing = imageDrawing(document, document.body(), image.partName);
  if (!drawing || drawing.parent?.localName !== "r") return undefined;
  const run = new XmlElement("r", "w");
  const copy = drawing.clone();
  run.appendChild(copy);
  return { run, drawing: copy };
}

/** Two drawings with one id make Word repair the file. */
function renumberDrawing(document: Document, drawing: XmlElement) {
  let next = Math.max(0, ...descendants(document.body()).flatMap((node) => (node.localName === "docPr" ? [Number(node.getAttribute("id")) || 0] : [])));
  for (const node of descendants(drawing)) if (node.localName === "docPr") node.setAttribute("id", String(++next));
}

async function appendAuthoredImage(
  document: Document,
  paragraph: XmlElement,
  image: Extract<DocxRichInline, { kind: "image" }>,
  options: DocxWriteOptions | undefined,
) {
  const repeated = repeatedImageRun(document, image);
  if (repeated) {
    paragraph.appendChild(repeated.run);
    renumberDrawing(document, repeated.drawing);
    applyImagePresentation(repeated.drawing, image);
    return;
  }
  const added = await resolveAuthoredImage(document, image, options);
  const detached = removeAddedImageParagraph(document, added.partName);
  if (!detached.drawing || !detached.run) throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The native Word image drawing was not created.");
  paragraph.appendChild(detached.run);
  applyImagePresentation(detached.drawing, image);
}

function retainedImageRuns(document: Document, paragraph: Paragraph) {
  return paragraph.element.elements().flatMap((child) => {
    if (child.namespaceUri() !== WML_NAMESPACE || child.localName !== "r") return [];
    const drawing = child.elements().find(
      (candidate) =>
        candidate.namespaceUri() === WML_NAMESPACE &&
        candidate.localName === "drawing",
    );
    if (!drawing) return [];
    const image = nativeImageContent(document, drawing).find(
      (candidate) => candidate.kind === "image",
    );
    if (!image || image.kind !== "image" || !image.partName) return [];
    const nonProperties = child.elements().filter((candidate) => candidate.localName !== "rPr");
    if (nonProperties.length !== 1 || nonProperties[0] !== drawing)
      throw new DocxLensError(
        "DOCX_REGION_READ_ONLY",
        "This Word picture shares a run with native content that Spectra cannot safely rewrite.",
      );
    return [{ partName: image.partName, run: child }];
  });
}

/** New words for a paragraph, with its pictures, notes and comments kept around them. */
function wordsWithAnchors(content: readonly DocxRichInline[], text: string): DocxRichInline[] {
  if (content.some((item) => item.kind === "revision" || item.kind === "bibliography"))
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "This paragraph has tracked changes or a bibliography in it. Edit it in Word.");
  const format = content.flatMap((item) => (item.kind === "text" && item.text.trim() ? [item] : []))[0]?.format;
  const opens = content.filter((item) => item.kind === "commentBoundary" && item.boundary === "start");
  return [
    ...opens,
    ...(text ? [{ kind: "text" as const, text, ...(format ? { format } : {}) }] : []),
    // An equation is part of what the new words replace; a note or a comment is attached to them.
    ...content.filter((item) => item.kind !== "text" && item.kind !== "equation" && !opens.includes(item)),
  ];
}

/**
 * Puts the regions in the order asked for by moving as few as possible: the
 * longest run already in order stays, and each of the rest goes after the one
 * before it. A region the order does not name keeps its place.
 */
function reorderRegions(document: Document, order: readonly string[]) {
  const position = new Map(nativeRegions(document).map((region, index) => [region.id, index]));
  const wanted = [...new Set(order)].filter((id) => position.has(id));
  const previous: number[] = [];
  const tails: number[] = [];
  wanted.forEach((id, index) => {
    const at = position.get(id)!;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (position.get(wanted[tails[middle]!]!)! < at) low = middle + 1;
      else high = middle;
    }
    previous[index] = low ? tails[low - 1]! : -1;
    tails[low] = index;
  });
  const staying = new Set<string>();
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index]!) staying.add(wanted[index]!);
  wanted.forEach((id, index) => {
    if (staying.has(id)) return;
    const node = removableElement(document, uniqueRegionById(document, id));
    node.parent?.removeChild(node);
    placeInsertedRegion(document, node, index ? wanted[index - 1]! : null);
  });
  document._markMainDirty();
}

async function replaceParagraphRich(
  document: Document,
  paragraph: Paragraph,
  inlineContent: readonly DocxRichInline[],
  options?: DocxWriteOptions,
) {
  const hasNativeDrawing = descendants(paragraph.element).some(
    (element) => element.namespaceUri() === WML_NAMESPACE && element.localName === "drawing",
  );
  const nativeRuns = hasNativeDrawing ? retainedImageRuns(document, paragraph) : [];
  const nativeItems = inlineContent.filter(
    (item): item is Extract<DocxRichInline, { kind: "image" }> =>
      item.kind === "image" && Boolean(item.partName),
  );
  if (nativeRuns.length > nativeItems.length)
    throw new DocxLensError(
      "DOCX_REGION_READ_ONLY",
      "This edit would remove a native Word picture and its neighboring structure. Keep the picture or replace it directly.",
    );
  const nativeByPart = new Map(nativeRuns.map((entry) => [entry.partName, entry.run]));
  const revisions = new Map(paragraph.element.elements().filter((element) => supportedRevision(element)).map((element) => [`${element.localName}:${wordAttr(element, "id")}`, element]));
  const usedNativeRuns = new Set<XmlElement>();
  let nativeImageIndex = 0;
  const properties = paragraph.element.find(WML_NAMESPACE, "pPr");
  const bibliography = bibliographyContainer(paragraph.element);
  if (bibliography && inlineContent.some((item) => item.kind === "bibliography")) {
    const body = bibliography.find(WML_NAMESPACE, "sdtContent")!;
    for (const child of [...body.children]) if (child !== paragraph.element) body.removeChild(child);
  }
  for (const child of [...paragraph.element.children])
    if (child !== properties) paragraph.element.removeChild(child);
  for (const item of inlineContent) {
    if (item.kind === "text" && item.text)
      appendRichText(document, paragraph.element, item.text, item.format, item.href);
    else if (item.kind === "image") {
      const retained = item.partName
        ? nativeByPart.get(item.partName)
        : undefined;
      // replace-image updates the package relationship before a mixed text edit
      // reaches this function. Its projected locator is still the old part, so
      // fall back to the image's existing ordinal after trying the stable part.
      const positional =
        !retained && item.partName ? nativeRuns[nativeImageIndex]?.run : undefined;
      const run = retained ?? positional;
      if (run) {
        paragraph.element.appendChild(run);
        usedNativeRuns.add(run);
        nativeImageIndex += 1;
      } else {
        await appendAuthoredImage(document, paragraph.element, item, options);
      }
    } else if (item.kind === "equation") {
      const unchangedNative = item.ommlXml && item.ommlSourceLatex === item.latex;
      const interchange = unchangedNative
        ? undefined
        : latexToEquation(item.latex, item.display);
      appendNativeOmml(
        paragraph.element,
        interchange && !interchange.supported ? literalOmml(item.latex) : interchange?.xml ?? item.ommlXml!,
        item.display,
      );
    } else if (item.kind === "noteRef") {
      await upsertNativeNote(document, item);
      appendNoteReference(document, paragraph.element, item.noteType, item.noteId);
    } else if (item.kind === "commentBoundary") {
      if (item.comment) await upsertNativeComment(document, item.commentId, item.comment);
      appendCommentBoundary(paragraph.element, item.commentId, item.boundary);
    } else if (item.kind === "revision") {
      appendRevision(paragraph.element, item, revisions.get(`${item.revisionKind}:${item.revisionId}`), document);
    } else if (item.kind === "citation") {
      await appendWordCitation(document, paragraph.element, item);
    } else if (item.kind === "bibliography") {
      await appendWordBibliography(document, paragraph.element, item);
    } else if (item.kind === "field") {
      appendNativeField(document, paragraph.element, item);
    }
  }
  if (usedNativeRuns.size !== nativeRuns.length)
    throw new DocxLensError(
      "DOCX_REGION_READ_ONLY",
      "This edit did not retain every native Word picture in the mixed paragraph.",
    );
  if (!inlineContent.length) appendRichText(document, paragraph.element, "");
  document._markMainDirty();
}

function applyRunFormat(document: Document, paragraph: Paragraph, format: DocxRunFormat) {
  const runs = paragraph.runs().filter(writableRun);
  if (!runs.length) return;
  for (const run of runs) applyRunFormatToElement(document, run.element, format);
  document._markMainDirty();
}

export function applyParagraphFormat(
  document: Document,
  paragraph: Paragraph,
  format: DocxParagraphFormat,
) {
  const properties = paragraphProperties(paragraph);
  // A list paragraph's level lives in its own numbering properties; one Word
  // gives it through its style has no level of its own to move.
  const numbering = format.listLevel !== undefined ? properties.find(WML_NAMESPACE, "numPr") : undefined;
  if (numbering) {
    let level = numbering.find(WML_NAMESPACE, "ilvl");
    if (!level) {
      level = new XmlElement("ilvl", properties.prefix);
      numbering.insertBefore(level, numbering.children[0] ?? null);
    }
    level.setAttributeNs(WML_NAMESPACE, "val", String(format.listLevel));
  }
  if (format.alignment !== undefined) {
    if (!format.alignment || format.alignment === "left") dropChild(properties, "jc");
    else
      orderedChild(properties, "jc", PPR_ORDER).setAttributeNs(
        WML_NAMESPACE,
        "val",
        format.alignment === "justify" ? "both" : format.alignment,
      );
  }
  if (
    format.lineSpacing !== undefined ||
    format.spacingAfterPoints !== undefined ||
    format.spacingBeforePoints !== undefined
  ) {
    const spacing = orderedChild(properties, "spacing", PPR_ORDER);
    if (format.spacingBeforePoints !== undefined) {
      if (!format.spacingBeforePoints) spacing.removeAttributeNs(WML_NAMESPACE, "before");
      else
        spacing.setAttributeNs(
          WML_NAMESPACE,
          "before",
          String(Math.round(Math.min(600, Math.max(0, format.spacingBeforePoints)) * 20)),
        );
    }
    if (format.lineSpacing !== undefined) {
      if (!format.lineSpacing || format.lineSpacing === 1) {
        spacing.removeAttributeNs(WML_NAMESPACE, "line");
        spacing.removeAttributeNs(WML_NAMESPACE, "lineRule");
      } else {
        // `w:line` counts 240ths of a line under the 'auto' rule, which is how
        // Word stores "1.5" and "double" rather than as a multiplier.
        spacing.setAttributeNs(
          WML_NAMESPACE,
          "line",
          String(Math.round(Math.min(6, Math.max(0.5, format.lineSpacing)) * 240)),
        );
        spacing.setAttributeNs(WML_NAMESPACE, "lineRule", "auto");
      }
    }
    if (format.spacingAfterPoints !== undefined) {
      if (!format.spacingAfterPoints) spacing.removeAttributeNs(WML_NAMESPACE, "after");
      else
        spacing.setAttributeNs(
          WML_NAMESPACE,
          "after",
          String(Math.round(Math.min(600, Math.max(0, format.spacingAfterPoints)) * 20)),
        );
    }
    if (!spacing.attributes.length) dropChild(properties, "spacing");
  }
  if (format.firstLineIndentPoints !== undefined) {
    const points = format.firstLineIndentPoints ?? 0;
    const indent = orderedChild(properties, "ind", PPR_ORDER);
    indent.removeAttributeNs(WML_NAMESPACE, "firstLine");
    indent.removeAttributeNs(WML_NAMESPACE, "hanging");
    if (points > 0) indent.setAttributeNs(WML_NAMESPACE, "firstLine", String(Math.round(points * 20)));
    else if (points < 0) indent.setAttributeNs(WML_NAMESPACE, "hanging", String(Math.round(-points * 20)));
    if (!indent.attributes.length) dropChild(properties, "ind");
  }
  if (format.indentLevel !== undefined) {
    // One editor step is half an inch, the Word default tab: 720 twips. The step
    // is applied *relative* to the indent the file already resolves to, not as
    // `level × 720`, because a Word style may outdent a heading by an amount
    // that is not a multiple of 720 — `ProductHead` in the Microsoft test asset
    // sits at -3254. Writing the absolute grid value would snap that heading
    // onto Spectra's grid and move text on the printed page, which is a silent
    // change the person never asked for. Word steps the same way.
    const existing = paragraph.format().indentLeftTwips ?? 0;
    const steps = Math.round(format.indentLevel ?? 0) - Math.round(existing / 720);
    const indent = properties.find(WML_NAMESPACE, "ind");
    // A level that did not move writes nothing: re-stating a style's indent as a
    // direct property would turn inherited formatting into local formatting.
    if (steps !== 0) {
      const next = Math.min(31680, Math.max(-31680, existing + steps * 720));
      if (!next) {
        if (indent) {
          indent.removeAttributeNs(WML_NAMESPACE, "left");
          indent.removeAttributeNs(WML_NAMESPACE, "start");
          if (!indent.attributes.length) properties.removeChild(indent);
        }
      } else {
        const element = orderedChild(properties, "ind", PPR_ORDER);
        // Mirror the attribute the file already uses; `w:start` is the strict
        // spelling of `w:left` and the two must never both be present.
        const attribute =
          element.getAttributeNs(WML_NAMESPACE, "start") !== undefined &&
          element.getAttributeNs(WML_NAMESPACE, "left") === undefined
            ? "start"
            : "left";
        element.setAttributeNs(WML_NAMESPACE, attribute, String(next));
      }
    }
  }
  if (format.border !== undefined) {
    if (!format.border || format.border === "none") dropChild(properties, "pBdr");
    else {
      const borders = orderedChild(properties, "pBdr", PPR_ORDER);
      const sides =
        format.border === "all"
          ? ["top", "left", "bottom", "right"]
          : ["top", "bottom", "left", "right"].includes(format.border)
            ? [format.border]
            : [];
      if (!sides.length)
        throw new DocxLensError(
          "DOCX_UNSUPPORTED_EDIT",
          "That paragraph border has no Word equivalent.",
        );
      for (const child of [...borders.elements()]) borders.removeChild(child);
      // Word's border sequence is top, left, bottom, right, between, bar.
      for (const side of ["top", "left", "bottom", "right"]) {
        if (!sides.includes(side)) continue;
        const edge = new XmlElement(side, "w");
        edge.setAttributeNs(WML_NAMESPACE, "val", "single");
        edge.setAttributeNs(WML_NAMESPACE, "sz", "4");
        edge.setAttributeNs(WML_NAMESPACE, "space", "4");
        edge.setAttributeNs(WML_NAMESPACE, "color", "auto");
        borders.appendChild(edge);
      }
    }
  }
  if (format.shading !== undefined) {
    if (!format.shading) dropChild(properties, "shd");
    else {
      const shading = orderedChild(properties, "shd", PPR_ORDER);
      shading.setAttributeNs(WML_NAMESPACE, "val", "clear");
      shading.setAttributeNs(WML_NAMESPACE, "color", "auto");
      shading.setAttributeNs(WML_NAMESPACE, "fill", safeHexColor(format.shading));
    }
  }
  if (format.pageBreakBefore !== undefined && format.pageBreakBefore !== null) {
    if (format.pageBreakBefore) orderedChild(properties, "pageBreakBefore", PPR_ORDER);
    else dropChild(properties, "pageBreakBefore");
  }
  // An empty paragraph holding a page break is how the editor's page break reaches Word.
  if (format.pageBreak === true && !holdsPageBreak(paragraph)) {
    const run = new XmlElement("r", "w");
    const pageBreak = new XmlElement("br", "w");
    pageBreak.setAttribute("w:type", "page");
    run.appendChild(pageBreak);
    paragraph.element.appendChild(run);
  }
  // The editor's section break: this paragraph now ends a section that keeps
  // the page setup, headers and footers of the section it splits.
  if (format.sectionBreak === true && !properties.find(WML_NAMESPACE, "sectPr")) {
    const split = followingSectionProperties(document, paragraph.element).clone();
    for (const type of split.findAll(WML_NAMESPACE, "type")) type.parent?.removeChild(type);
    properties.insertBefore(split, properties.find(WML_NAMESPACE, "pPrChange") ?? null);
  }
  if (!properties.elements().length) paragraph.element.removeChild(properties);
  settleInheritedParagraphFormat(paragraph, format);
  document._markMainDirty();
}

/**
 * Taking a direct property away shows the style's own value again. Where that
 * is not the plain value asked for, the plain value is written out.
 */
function settleInheritedParagraphFormat(paragraph: Paragraph, format: DocxParagraphFormat) {
  const shown = projectedParagraphFormat(paragraph);
  if (!shown) return;
  const write = (element: string, attributes: Record<string, string>) => {
    const target = orderedChild(paragraphProperties(paragraph), element, PPR_ORDER);
    for (const [name, value] of Object.entries(attributes)) target.setAttributeNs(WML_NAMESPACE, name, value);
  };
  if (format.alignment === "left" && shown.alignment !== "left") write("jc", { val: "left" });
  if (format.lineSpacing === 1 && shown.lineSpacing !== 1) write("spacing", { line: "240", lineRule: "auto" });
  if (format.spacingBeforePoints === 0 && shown.spacingBeforePoints) write("spacing", { before: "0" });
  if (format.spacingAfterPoints === 0 && shown.spacingAfterPoints) write("spacing", { after: "0" });
  if (format.firstLineIndentPoints === 0 && shown.firstLineIndentPoints) write("ind", { firstLine: "0" });
}

/** What every run in the paragraph agrees on. Disagreement reports nothing. */
function uniformRunFormat(paragraph: Paragraph): DocxRunFormat | undefined {
  const runs = paragraph.runs().filter((run) => run.text().length > 0);
  if (!runs.length) return undefined;
  const first = textRunFormat(runs[0]!);
  const agreed = <T>(read: (format: ReturnType<Run["format"]>) => T) => {
    const value = read(first);
    return runs.every((run) => read(textRunFormat(run)) === value) ? value : undefined;
  };
  const bold = agreed((format) => format.bold);
  const italic = agreed((format) => format.italic);
  const strike = agreed((format) => format.strike);
  const underline = agreed((format) => format.underline !== null);
  const fontFamily = agreed((format) => format.font);
  const fontSizePoints = agreed((format) => format.sizePt);
  const color = agreed((format) => format.color);
  const highlight = agreed((format) => format.highlight);
  const verticalAlign = agreedRun(runs, (run) => runVerticalAlign(run) ?? null);
  const smallCaps = agreed((format) => format.smallCaps);
  const allCaps = agreed((format) => format.caps);
  const shadingFills = runs.map(
    (run) =>
      run.element
        .find(WML_NAMESPACE, "rPr")
        ?.find(WML_NAMESPACE, "shd")
        ?.getAttributeNs(WML_NAMESPACE, "fill")
        ?.toUpperCase() ?? null,
  );
  const shading = shadingFills.every((fill) => fill === shadingFills[0])
    ? (shadingFills[0] === "AUTO" ? null : shadingFills[0])
    : undefined;
  const format: DocxRunFormat = {
    ...(bold !== undefined ? { bold } : {}),
    ...(italic !== undefined ? { italic } : {}),
    ...(strike !== undefined ? { strike } : {}),
    ...(underline !== undefined ? { underline } : {}),
    ...(fontFamily !== undefined ? { fontFamily } : {}),
    ...(fontSizePoints !== undefined ? { fontSizePoints } : {}),
    ...(color !== undefined ? { color } : {}),
    ...(highlight !== undefined ? { highlight } : {}),
    ...(shading !== undefined ? { shading } : {}),
    // These three say something only when they're on. A file that never used them
    // shouldn't read as having turned them off.
    ...(verticalAlign ? { verticalAlign } : {}),
    ...(smallCaps ? { smallCaps } : {}),
    ...(allCaps ? { allCaps } : {}),
  };
  return Object.keys(format).length ? format : undefined;
}

function agreedRun<T>(runs: Run[], read: (run: Run) => T) {
  const value = read(runs[0]!);
  return runs.every((run) => read(run) === value) ? value : undefined;
}

/** The section a paragraph sits in: the first section properties after it in the body. */
function followingSectionProperties(document: Document, element: XmlElement) {
  const ordered = descendants(document.body());
  const start = ordered.indexOf(element);
  return ordered.slice(start + 1).find((candidate) => candidate.namespaceUri() === WML_NAMESPACE && candidate.localName === "sectPr")
    ?? finalSectionProperties(document);
}

/** An empty paragraph whose only job is to end a Word section. */
function holdsSectionBreak(paragraph: Paragraph) {
  return Boolean(paragraph.element.find(WML_NAMESPACE, "pPr")?.find(WML_NAMESPACE, "sectPr"))
    && !paragraph.text().trim()
    && !hasWml(paragraph.element, "drawing", "pict", "object", "oMath", "oMathPara", "fldChar", "fldSimple", "footnoteReference", "endnoteReference")
    && !holdsPageBreak(paragraph);
}

function holdsPageBreak(paragraph: Paragraph) {
  return descendants(paragraph.element).some(
    (element) =>
      element.localName === "br" &&
      element.getAttributeNs(WML_NAMESPACE, "type") === "page",
  );
}

function projectedParagraphFormat(paragraph: Paragraph): DocxParagraphFormat | undefined {
  const resolved = paragraph.format();
  const properties = paragraph.element.find(WML_NAMESPACE, "pPr");
  const borders = properties?.find(WML_NAMESPACE, "pBdr");
  const shading = properties?.find(WML_NAMESPACE, "shd");
  const fill = shading?.getAttributeNs(WML_NAMESPACE, "fill");
  // Only a side Word draws counts: Word writes `w:val="none"` sides to switch
  // a border off, and a paragraph with only those has no border at all.
  const drawn = (borders?.elements() ?? []).filter((side) =>
    ["top", "left", "bottom", "right"].includes(side.localName) &&
    !["none", "nil"].includes(side.getAttributeNs(WML_NAMESPACE, "val") ?? "none"));
  const border = drawn.length >= 4 ? "all" : drawn[0]?.localName ?? null;
  const format: DocxParagraphFormat = {
    alignment:
      resolved.alignment === "center" ||
      resolved.alignment === "right" ||
      resolved.alignment === "justify"
        ? resolved.alignment
        : "left",
    lineSpacing:
      resolved.lineSpacing && resolved.lineSpacing.rule === "auto"
        ? Number((resolved.lineSpacing.value / 240).toFixed(2))
        : 1,
    ...(resolved.lineSpacing && resolved.lineSpacing.rule !== "auto" && resolved.lineSpacing.value > 0
      ? { lineHeightPoints: resolved.lineSpacing.value / 20 }
      : {}),
    spacingAfterPoints:
      resolved.spacingAfterTwips === null ? 0 : Math.round(resolved.spacingAfterTwips / 20),
    spacingBeforePoints:
      resolved.spacingBeforeTwips === null ? 0 : Math.round(resolved.spacingBeforeTwips / 20),
    indentLevel:
      resolved.indentLeftTwips === null ? 0 : Math.round(resolved.indentLeftTwips / 720),
    firstLineIndentPoints:
      resolved.indentFirstLineTwips === null ? 0 : Math.round(resolved.indentFirstLineTwips / 20),
    border,
    shading: fill && fill.toLowerCase() !== "auto" ? fill.toUpperCase() : null,
    ...(properties?.find(WML_NAMESPACE, "pageBreakBefore") ? { pageBreakBefore: true } : {}),
    ...(!paragraph.text().trim() && holdsPageBreak(paragraph) ? { pageBreak: true } : {}),
    ...(holdsSectionBreak(paragraph) ? { sectionBreak: true } : {}),
  };
  return format;
}


function fidelityFeature(
  entries: LensFidelityEntry[],
  feature: string,
  partName: string | undefined,
  options?: { regionId?: string; readOnly?: boolean; reason?: string },
) {
  const regionId = options?.regionId ?? `docx:feature:${feature}`;
  if (entries.some((entry) => entry.regionId === regionId)) return;
  entries.push({
    regionId,
    feature,
    class: "PRESERVED",
    ...(partName ? { partName } : {}),
    ...(options?.readOnly ? { readOnly: true } : {}),
    ...(options?.reason ? { reason: options.reason } : {}),
  });
}

function placeholderFor(entry: LensFidelityEntry): DocxNativePlaceholder | null {
  const labels: Record<string, string> = {
    field: "Word fields",
    trackedChanges: "Tracked changes",
    smartArt: "SmartArt",
    ole: "Embedded Office object",
    textBox: "Word text box",
    contentControl: "Word content control",
  };
  // Only the detection pass may raise a placeholder. A placeholder is a claim
  // about *this* file — "there is a text box here, and it is safe" — so it may
  // only come from a `docx:feature:` entry, which is written when the markup was
  // actually found. The blanket `docx:region:` rows say what Spectra can write,
  // not what the file contains; reading them as placeholders would announce
  // tracked changes in every document that has none.
  const label = entry.regionId.startsWith("docx:feature:")
    ? labels[entry.feature]
    : undefined;
  return label
    ? {
        id: entry.regionId,
        feature: entry.feature,
        label,
        detail: "It stays in the Word file, unchanged. You can keep writing around it.",
      }
    : null;
}

const SECTION_CHILD_ORDER = [
  "headerReference", "footerReference", "type", "pgSz", "pgMar", "paperSrc",
  "pgBorders", "lnNumType", "pgNumType", "cols", "formProt", "vAlign",
  "noEndnote", "titlePg", "textDirection", "bidi", "rtlGutter", "docGrid",
];

function orderedSectionChild(section: XmlElement, localName: string) {
  const existing = section.find(WML_NAMESPACE, localName);
  if (existing) return existing;
  const element = new XmlElement(localName, section.prefix);
  const rank = SECTION_CHILD_ORDER.indexOf(localName);
  const before = section.elements().find((child) => {
    const childRank = SECTION_CHILD_ORDER.indexOf(child.localName);
    return childRank >= 0 && childRank > rank;
  });
  section.insertBefore(element, before ?? null);
  return element;
}

function sectionProperties(document: Document) {
  const output: XmlElement[] = [];
  // A section ends at the body's last sectPr or at a paragraph's pPr/sectPr;
  // runs never hold one, so a paragraph is read through its properties only.
  const visit = (element: XmlElement) => {
    for (const child of element.elements()) {
      if (child.localName === "p" && child.namespaceUri() === WML_NAMESPACE) {
        const section = child.find(WML_NAMESPACE, "pPr")?.find(WML_NAMESPACE, "sectPr");
        if (section) output.push(section);
        continue;
      }
      if (child.localName === "sectPr" && child.namespaceUri() === WML_NAMESPACE) {
        output.push(child);
        continue;
      }
      visit(child);
    }
  };
  visit(document.body());
  return output;
}

function finalSectionProperties(document: Document) {
  const sections = sectionProperties(document);
  if (sections.length) return sections.at(-1)!;
  const section = new XmlElement("sectPr", document.body().prefix);
  document.body().appendChild(section);
  return section;
}

function sectionAt(document: Document, index: number | undefined) {
  const sections = sectionProperties(document);
  if (!sections.length) return finalSectionProperties(document);
  const selected = index === undefined ? sections.at(-1) : sections[index];
  if (!selected)
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", `Word section ${index} does not exist.`);
  return selected;
}

function numberAttribute(element: XmlElement | undefined, namespace: string, name: string) {
  const value = Number(element?.getAttributeNs(namespace, name));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** A twips attribute, 0 included (a zero margin is a margin). */
function twipsAttribute(element: XmlElement | undefined, name: string) {
  const value = Math.abs(Number(element?.getAttributeNs(WML_NAMESPACE, name)));
  return element?.getAttributeNs(WML_NAMESPACE, name) && Number.isFinite(value) && value <= MAX_PAGE_TWIPS ? Math.round(value) : undefined;
}

const FIELD_TOKENS: Record<string, string> = { PAGE: "{PAGE}", NUMPAGES: "{NUMPAGES}", SECTIONPAGES: "{SECTIONPAGES}" };
const fieldToken = (instruction: string) => FIELD_TOKENS[instruction.trim().split(/\s+/u)[0]?.toUpperCase() ?? ""];

/**
 * A header or footer as the page shows it: its words, with page-number fields
 * as {PAGE}, {NUMPAGES} or {SECTIONPAGES} so each page can draw its own.
 */
function chromeTemplate(root: XmlElement) {
  const lineOf = (paragraph: XmlElement) => {
    let line = "";
    // Complex fields: begin, instruction, separate, cached result, end.
    let depth = 0;
    let instruction = "";
    let inResult = false;
    let token: string | undefined;
    const hidden = () => depth > 0 && (!inResult || token !== undefined);
    const walk = (element: XmlElement) => {
      for (const child of element.elements()) {
        if (child.namespaceUri() !== WML_NAMESPACE) continue;
        switch (child.localName) {
          case "fldSimple": {
            const simple = fieldToken(child.getAttributeNs(WML_NAMESPACE, "instr") ?? "");
            if (simple) line += simple;
            else walk(child);
            break;
          }
          case "fldChar": {
            const type = child.getAttributeNs(WML_NAMESPACE, "fldCharType");
            if (type === "begin") {
              depth += 1;
              if (depth === 1) { instruction = ""; inResult = false; token = undefined; }
            } else if (type === "separate" && depth === 1) {
              token = fieldToken(instruction);
              inResult = true;
              if (token) line += token;
            } else if (type === "end") {
              if (depth === 1 && !inResult) {
                const ended = fieldToken(instruction);
                if (ended) line += ended;
              }
              depth = Math.max(0, depth - 1);
              if (!depth) { inResult = false; token = undefined; }
            }
            break;
          }
          case "instrText":
            if (depth === 1 && !inResult) instruction += child.text();
            break;
          case "t":
            if (!hidden()) line += child.text();
            break;
          case "tab":
            if (!hidden()) line += "\t";
            break;
          case "delText":
          case "pPr":
          case "rPr":
            break;
          default:
            walk(child);
        }
      }
    };
    walk(paragraph);
    // A centred or right-aligned line is drawn on Word's centre or right tab stop.
    const alignment = paragraph.find(WML_NAMESPACE, "pPr")?.find(WML_NAMESPACE, "jc")?.getAttributeNs(WML_NAMESPACE, "val");
    if (line && !line.includes("\t")) {
      if (alignment === "center") line = `\t${line}`;
      else if (alignment === "right" || alignment === "end") line = `\t\t${line}`;
    }
    return line;
  };
  const linesIn = (container: XmlElement): string[] => container.elements().flatMap((child) => {
    if (child.namespaceUri() !== WML_NAMESPACE || WML_PROPERTY_ELEMENTS.has(child.localName)) return [];
    if (child.localName === "p") return [lineOf(child)];
    if (child.localName !== "tr") return linesIn(child);
    // A row of cells is one line: its first cell at the left, its last at the right, any others between.
    const cells = child.findAll(WML_NAMESPACE, "tc").map((cell) => linesIn(cell).map((line) => line.trim()));
    if (cells.length < 2) return cells[0] ?? [];
    return Array.from({ length: Math.max(...cells.map((cell) => cell.length)) }, (_, row) => {
      const words = cells.map((cell) => cell[row] ?? "");
      return `${words[0]}\t${words.slice(1, -1).filter(Boolean).join("  ")}\t${words.at(-1)}`;
    });
  });
  return linesIn(root).join("\n").replace(/(?<!\n)\n+$/u, "");
}

function pageSetupFromDocument(document: Document) {
  const sections = sectionProperties(document);
  const section = sections.at(-1);
  const pgSz = section?.find(WML_NAMESPACE, "pgSz");
  const width = numberAttribute(pgSz, WML_NAMESPACE, "w") ?? PAGE_SIZES_TWIPS.a4![0];
  const height = numberAttribute(pgSz, WML_NAMESPACE, "h") ?? PAGE_SIZES_TWIPS.a4![1];
  const landscape = pgSz?.getAttributeNs(WML_NAMESPACE, "orient") === "landscape" || width > height;
  const portraitWidth = landscape ? height : width;
  const portraitHeight = landscape ? width : height;
  const size = nearestPaper({ width: portraitWidth, height: portraitHeight }) ?? "a4";
  const pgMar = section?.find(WML_NAMESPACE, "pgMar");
  const margin = numberAttribute(pgMar, WML_NAMESPACE, "left") ?? MARGIN_TWIPS.normal!;
  const margins = nearestMargins(margin);
  const page: PageGeometry = {
    width,
    height,
    top: twipsAttribute(pgMar, "top") ?? MARGIN_TWIPS.normal!,
    right: twipsAttribute(pgMar, "right") ?? MARGIN_TWIPS.normal!,
    bottom: twipsAttribute(pgMar, "bottom") ?? MARGIN_TWIPS.normal!,
    left: twipsAttribute(pgMar, "left") ?? MARGIN_TWIPS.normal!,
    header: twipsAttribute(pgMar, "header") ?? CHROME_DISTANCE_TWIPS,
    footer: twipsAttribute(pgMar, "footer") ?? CHROME_DISTANCE_TWIPS,
  };
  const cols = numberAttribute(section?.find(WML_NAMESPACE, "cols"), WML_NAMESPACE, "num") ?? 1;
  const readChrome = (slot: "header" | "footer") => {
    const localName = `${slot}Reference`;
    const ref = section?.findAll(WML_NAMESPACE, localName).find((candidate) =>
      (candidate.getAttributeNs(WML_NAMESPACE, "type") ?? "default") === "default",
    );
    const relId = ref?.getAttributeNs(OFFICE_RELATIONSHIP_NAMESPACE, "id");
    const part = relId ? document.office.package.relatedPart(document.office.mainPart, relId) : undefined;
    const info = slot === "header"
      ? document.headers().find((candidate) => candidate.partName === part?.name)
      : document.footers().find((candidate) => candidate.partName === part?.name);
    return info?.text() ?? "";
  };
  // What each page draws: the default header and footer, and the first page's
  // own when Word gives the section a different first page.
  const templates: Record<string, string> = {};
  const loaded = document._internal().headerFooterParts();
  const templateOf = (slot: "header" | "footer", type: "default" | "first" | "even") => {
    const ref = section?.findAll(WML_NAMESPACE, `${slot}Reference`).find((candidate) =>
      (candidate.getAttributeNs(WML_NAMESPACE, "type") ?? "default") === type,
    );
    const part = ref ? referencePart(document, ref) : undefined;
    const root = part ? loaded.find((candidate) => candidate.pd.part.name === part.name)?.pd.doc.root : undefined;
    return root ? chromeTemplate(root) : undefined;
  };
  for (const slot of ["header", "footer"] as const) {
    const template = templateOf(slot, "default");
    if (template !== undefined) templates[slot] = template;
  }
  const titlePage = section?.find(WML_NAMESPACE, "titlePg");
  if (titlePage && !["0", "false", "off"].includes(titlePage.getAttributeNs(WML_NAMESPACE, "val") ?? "")) {
    templates.firstHeader = templateOf("header", "first") ?? "";
    templates.firstFooter = templateOf("footer", "first") ?? "";
  }
  // Odd and even pages differ when the document says so: even pages draw their
  // own header and footer, blank where Word has none.
  const evenAndOdd = document._internal().settings()?.doc.root.find(WML_NAMESPACE, "evenAndOddHeaders");
  if (evenAndOdd && !["0", "false", "off"].includes(evenAndOdd.getAttributeNs(WML_NAMESPACE, "val") ?? "")) {
    templates.evenHeader = templateOf("header", "even") ?? "";
    templates.evenFooter = templateOf("footer", "even") ?? "";
  }
  return {
    page,
    size,
    orientation: landscape ? "landscape" as const : "portrait" as const,
    margins,
    columns: Math.min(3, Math.max(1, Math.round(cols))),
    header: readChrome("header"),
    footer: readChrome("footer"),
    ...(Object.keys(templates).length ? { chrome: templates } : {}),
    ...(sections.length > 1 ? { sectionIndex: sections.length - 1 } : {}),
  };
}

function setSectionPageSetup(document: Document, setup: {
  sectionIndex?: number;
  size?: string;
  orientation?: "portrait" | "landscape";
  margins?: string;
  columns?: number;
  page?: Partial<PageGeometry>;
}) {
  const section = sectionAt(document, setup.sectionIndex);
  if (setup.size !== undefined || setup.orientation !== undefined) {
    const current = section.find(WML_NAMESPACE, "pgSz");
    const currentWidth = numberAttribute(current, WML_NAMESPACE, "w") ?? PAGE_SIZES_TWIPS.a4![0];
    const currentHeight = numberAttribute(current, WML_NAMESPACE, "h") ?? PAGE_SIZES_TWIPS.a4![1];
    const currentLandscape = current?.getAttributeNs(WML_NAMESPACE, "orient") === "landscape" || currentWidth > currentHeight;
    const base = PAGE_SIZES_TWIPS[setup.size?.toLowerCase() ?? ""] ??
      (currentLandscape ? [currentHeight, currentWidth] : [currentWidth, currentHeight]);
    const landscape = setup.orientation === "landscape" || (setup.orientation === undefined && currentLandscape);
    const pageSize = orderedSectionChild(section, "pgSz");
    pageSize.setAttributeNs(WML_NAMESPACE, "w", String(landscape ? base[1] : base[0]));
    pageSize.setAttributeNs(WML_NAMESPACE, "h", String(landscape ? base[0] : base[1]));
    if (landscape) pageSize.setAttributeNs(WML_NAMESPACE, "orient", "landscape");
    else pageSize.removeAttributeNs(WML_NAMESPACE, "orient");
  }
  if (setup.margins !== undefined) {
    const margin = orderedSectionChild(section, "pgMar");
    const value = String(MARGIN_TWIPS[setup.margins.toLowerCase()] ?? MARGIN_TWIPS.normal);
    for (const side of ["top", "right", "bottom", "left"])
      margin.setAttributeNs(WML_NAMESPACE, side, value);
  }
  // Exact numbers win over the presets they were set beside.
  if (setup.page) {
    const page = setup.page;
    if (page.width !== undefined || page.height !== undefined) {
      const pageSize = orderedSectionChild(section, "pgSz");
      if (page.width !== undefined) pageSize.setAttributeNs(WML_NAMESPACE, "w", String(page.width));
      if (page.height !== undefined) pageSize.setAttributeNs(WML_NAMESPACE, "h", String(page.height));
      const w = Number(pageSize.getAttributeNs(WML_NAMESPACE, "w"));
      const h = Number(pageSize.getAttributeNs(WML_NAMESPACE, "h"));
      if (w > h) pageSize.setAttributeNs(WML_NAMESPACE, "orient", "landscape");
      else pageSize.removeAttributeNs(WML_NAMESPACE, "orient");
    }
    const sides = (["top", "right", "bottom", "left", "header", "footer"] as const).filter((side) => page[side] !== undefined);
    if (sides.length) {
      const margin = orderedSectionChild(section, "pgMar");
      for (const side of sides) margin.setAttributeNs(WML_NAMESPACE, side, String(page[side]));
      for (const side of ["top", "right", "bottom", "left", "header", "footer", "gutter"])
        if (!margin.getAttributeNs(WML_NAMESPACE, side))
          margin.setAttributeNs(WML_NAMESPACE, side, side === "gutter" ? "0" : String(side === "header" || side === "footer" ? CHROME_DISTANCE_TWIPS : MARGIN_TWIPS.normal));
    }
  }
  if (setup.columns !== undefined) {
    const columns = Math.min(3, Math.max(1, Math.round(setup.columns)));
    const cols = orderedSectionChild(section, "cols");
    if (columns === 1) cols.removeAttributeNs(WML_NAMESPACE, "num");
    else cols.setAttributeNs(WML_NAMESPACE, "num", String(columns));
  }
  document._markMainDirty();
}

/** A header or footer's paragraphs in reading order, as Word reads its text: table cells included. */
function chromeParagraphs(root: XmlElement) {
  const found: XmlElement[] = [];
  const visit = (element: XmlElement) => {
    for (const child of element.elements()) {
      if (child.namespaceUri() !== WML_NAMESPACE) continue;
      if (child.localName === "p") found.push(child);
      else if (!WML_PROPERTY_ELEMENTS.has(child.localName)) visit(child);
    }
  };
  visit(root);
  return found;
}

/** Content a plain rewrite would lose: a page number or other field, a picture, a control, a link. */
function chromeParagraphIsRich(paragraph: XmlElement) {
  return hasWml(paragraph, "fldChar", "fldSimple", "instrText", "drawing", "pict", "object", "sdt", "hyperlink", "ins", "del");
}

/** Replace one paragraph's words, keeping its properties and its first run's formatting. */
function setChromeParagraphText(paragraph: XmlElement, text: string) {
  for (const field of shallowWmlChildren(paragraph, "fldSimple")) paragraph.removeChild(field);
  const runs = shallowWmlChildren(paragraph, "r");
  const run = runs[0] ?? (() => {
    const created = new XmlElement("r", paragraph.prefix);
    paragraph.appendChild(created);
    return created;
  })();
  for (const extra of runs.slice(1)) paragraph.removeChild(extra);
  const runProperties = run.find(WML_NAMESPACE, "rPr");
  for (const child of [...run.children])
    if (child !== runProperties) run.removeChild(child);
  for (const chunk of text.split(/(\t)/u)) {
    if (!chunk) continue;
    if (chunk === "\t") {
      run.appendChild(new XmlElement("tab", run.prefix));
      continue;
    }
    const t = new XmlElement("t", run.prefix);
    if (/^\s|\s$/u.test(chunk)) t.setAttribute("xml:space", "preserve");
    t.appendChild(new XmlText(chunk));
    run.appendChild(t);
  }
}

/**
 * Write a header or footer paragraph's new words. They go into the one text
 * run the change falls in, so the other runs keep their formatting and a field
 * (a page number, a date) stays a field: its shown result is Word's to
 * recompute, never the place of an edit. Words written over every field take
 * their place.
 */
function writeChromeParagraph(paragraph: XmlElement, before: string, after: string) {
  if (before === after) return;
  let offset = 0;
  let depth = 0;
  let fieldStart = 0;
  const fields: Array<{ start: number; end: number }> = [];
  const candidates: Array<{ element: XmlElement; start: number; end: number }> = [];
  for (const element of descendants(paragraph)) {
    if (element.namespaceUri() !== WML_NAMESPACE || insideProperties(element, paragraph)) continue;
    if (element.localName === "fldChar") {
      const type = wordAttr(element, "fldCharType");
      if (type === "begin") {
        if (!depth) fieldStart = offset;
        depth += 1;
      } else if (type === "end") {
        depth = Math.max(0, depth - 1);
        if (!depth) fields.push({ start: fieldStart, end: offset });
      }
      continue;
    }
    if (element.localName === "fldSimple") fields.push({ start: offset, end: offset + projectedWmlText(element).length });
    const inField = depth > 0 || element.parent?.parent?.localName === "fldSimple" || element.parent?.localName === "fldSimple";
    const length = element.localName === "t" ? element.text().length : ["tab", "br", "cr"].includes(element.localName) ? 1 : 0;
    if (element.localName === "t" && !inField) candidates.push({ element, start: offset, end: offset + length });
    offset += length;
  }
  const splice = (stretch: ReturnType<typeof changedStretch>, start = 0) => {
    const from = start + stretch.from;
    const to = start + stretch.to;
    const target = candidates.find((candidate) => candidate.start <= from && to <= candidate.end);
    return target && !/[\n\t]/u.test(stretch.inserted) ? { ...target, from, to, inserted: stretch.inserted } : undefined;
  };
  // Words changed on both sides of a field that is still there, once: each side is an edit of its own.
  const aroundFields = () => {
    const edits: Array<ReturnType<typeof splice>> = [];
    let was = 0;
    let is = 0;
    for (const field of fields) {
      const shown = before.slice(field.start, field.end);
      const at = after.indexOf(shown, is);
      if (!shown || at < 0 || after.includes(shown, at + 1)) return [undefined];
      if (before.slice(was, field.start) !== after.slice(is, at)) edits.push(splice(changedStretch(before.slice(was, field.start), after.slice(is, at)), was));
      was = field.end;
      is = at + shown.length;
    }
    if (before.slice(was) !== after.slice(is)) edits.push(splice(changedStretch(before.slice(was), after.slice(is)), was));
    return edits;
  };
  const change = changedStretch(before, after);
  const whole = splice(change);
  const edits = whole ? [whole] : aroundFields();
  if (edits.every((edit) => edit !== undefined)) {
    for (const edit of edits) {
      const value = edit.element.text();
      const next = value.slice(0, edit.from - edit.start) + edit.inserted + value.slice(edit.to - edit.start);
      for (const child of [...edit.element.children]) edit.element.removeChild(child);
      edit.element.appendChild(new XmlText(next));
      if (/^\s|\s$/u.test(next)) edit.element.setAttribute("xml:space", "preserve");
    }
    return;
  }
  const fixed = hasWml(paragraph, "drawing", "pict", "object", "sdt", "hyperlink", "ins", "del", "br", "cr");
  const writtenOver = fields.every((field) => {
    const shown = before.slice(field.start, field.end);
    return change.from <= field.start && field.end <= change.to && !(shown && change.inserted.includes(shown));
  });
  if (!fixed && writtenOver) return setChromeParagraphText(paragraph, after);
  throw new DocxLensError(
    "DOCX_REGION_READ_ONLY",
    "This header or footer holds a page number or another Word field next to the change. Change one stretch of its words at a time, or edit it in Word.",
  );
}

/**
 * Write a header or footer's new text, one line per paragraph (a paragraph
 * with line breaks has several). Lines that did not change keep their
 * paragraph exactly; only a header of plain paragraphs gains or loses
 * paragraphs when the writer adds or removes lines.
 */
function setChromeText(root: XmlElement, text: string) {
  const paragraphs = chromeParagraphs(root);
  const before = paragraphs.map((paragraph) => projectedWmlText(paragraph));
  if (before.join("\n") === text) return;
  const shallow = paragraphs.every((paragraph) => paragraph.parent === root);
  const laidOut = !shallow || paragraphs.some((paragraph) => chromeParagraphIsRich(paragraph) || hasWml(paragraph, "br", "cr"));
  const shown = before.join("\n").split("\n");
  const lines = text.split("\n");
  // A header made just now has no paragraph yet.
  if (paragraphs.length && lines.length === shown.length) {
    let line = 0;
    paragraphs.forEach((paragraph, index) => {
      const count = before[index]!.split("\n").length;
      writeChromeParagraph(paragraph, before[index]!, lines.slice(line, line + count).join("\n"));
      line += count;
    });
    return;
  }
  if (laidOut)
    throw new DocxLensError(
      "DOCX_REGION_READ_ONLY",
      "This header or footer is laid out in Word (a table, a field or line breaks). Change its words without adding or removing lines, or edit it in Word.",
    );
  const template = paragraphs.at(-1);
  lines.forEach((line, index) => {
    let paragraph = paragraphs[index];
    if (!paragraph) {
      paragraph = new XmlElement("p", template?.prefix ?? root.prefix);
      const after = paragraphs[index - 1] ?? null;
      root.insertBefore(paragraph, after ? root.children[root.children.indexOf(after) + 1] ?? null : null);
      const properties = template?.find(WML_NAMESPACE, "pPr");
      if (properties) paragraph.appendChild(properties.clone());
      const firstRun = template ? shallowWmlChildren(template, "r")[0]?.find(WML_NAMESPACE, "rPr") : undefined;
      if (firstRun) {
        const run = new XmlElement("r", paragraph.prefix);
        paragraph.appendChild(run);
        run.appendChild(firstRun.clone());
      }
      paragraphs[index] = paragraph;
    }
    if (before[index] !== line) setChromeParagraphText(paragraph, line);
  });
  for (const extra of paragraphs.slice(lines.length)) root.removeChild(extra);
}

function referencePart(document: Document, reference: XmlElement) {
  const relId = reference.getAttributeNs(OFFICE_RELATIONSHIP_NAMESPACE, "id");
  return relId ? document.office.package.relatedPart(document.office.mainPart, relId) : undefined;
}

async function updateHeaderFooter(
  document: Document,
  operation: Extract<DocxSemanticDelta, { kind: "update-header-footer" }>,
) {
  const section = sectionAt(document, operation.sectionIndex);
  const kind = operation.slot;
  const refLocal = kind === "header" ? "headerReference" : "footerReference";
  const relType = kind === "header" ? HEADER_RELATIONSHIP : FOOTER_RELATIONSHIP;
  const contentType = kind === "header" ? HEADER_CONTENT_TYPE : FOOTER_CONTENT_TYPE;
  const existing = section.findAll(WML_NAMESPACE, refLocal).find(
    (candidate) => (candidate.getAttributeNs(WML_NAMESPACE, "type") ?? "default") === "default",
  );
  let reference = existing;
  let part = existing ? referencePart(document, existing) : undefined;
  const internal = document._internal();
  if (reference && part) {
    const sharedCount = sectionProperties(document).flatMap((candidate) =>
      candidate.findAll(WML_NAMESPACE, refLocal).flatMap((ref) => referencePart(document, ref)?.name === part?.name ? [ref] : []),
    ).length;
    if (sharedCount > 1) {
      const loaded = internal.headerFooterParts().find((candidate) => candidate.pd.part.name === part!.name);
      if (!loaded) throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", `The existing ${kind} part cannot be loaded safely.`);
      const clone = parseXml(serializeNode(loaded.pd.doc.root.clone()));
      const next = internal.addXmlPart(
        internal.freePartName(`/word/${kind}`, "xml"),
        contentType,
        relType,
        clone,
      );
      // addXmlPart creates the main-document relationship, but the cloned
      // header/footer may also carry image, hyperlink, or other local
      // relationships. Copy those relationship records so changing one
      // section does not turn the other section's content into dangling XML.
      for (const relationship of loaded.pd.part.relationships().all())
        next.pd.part.relationships().add({
          id: relationship.id,
          type: relationship.type,
          target: relationship.target,
          targetMode: relationship.targetMode,
        });
      reference.setAttributeNs(OFFICE_RELATIONSHIP_NAMESPACE, "id", next.relId);
      part = next.pd.part;
      const partDom = next.pd.doc.root;
      setChromeText(partDom, operation.text);
      internal.markDirty(next.pd);
      document._markMainDirty();
      return;
    }
  }
  if (!reference || !part) {
    const rootLocal = kind === "header" ? "hdr" : "ftr";
    const root = parseXml(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${rootLocal} xmlns:w="${WML_NAMESPACE}" xmlns:r="${OFFICE_RELATIONSHIP_NAMESPACE}"/>`);
    const next = internal.addXmlPart(
      internal.freePartName(`/word/${kind}`, "xml"),
      contentType,
      relType,
      root,
    );
    reference = new XmlElement(refLocal, section.prefix);
    orderedSectionChild(section, refLocal);
    // orderedSectionChild returned a newly-created element; retain it so the
    // relationship attributes are written on the correctly ordered node.
    reference = section.findAll(WML_NAMESPACE, refLocal).at(-1)!;
    reference.setAttributeNs(WML_NAMESPACE, "type", "default");
    reference.setAttributeNs(OFFICE_RELATIONSHIP_NAMESPACE, "id", next.relId);
    part = next.pd.part;
    setChromeText(next.pd.doc.root, operation.text);
    internal.markDirty(next.pd);
  } else {
    const loaded = internal.headerFooterParts().find((candidate) => candidate.pd.part.name === part!.name);
    if (!loaded) throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", `The existing ${kind} part cannot be loaded safely.`);
    setChromeText(loaded.pd.doc.root, operation.text);
    internal.markDirty(loaded.pd);
  }
  document._markMainDirty();
}

/**
 * The region-level fidelity vocabulary the command surface reasons in.
 *
 * Per-block entries answer "may I edit *this* paragraph?". The work bar asks a
 * different question — "may this *kind* of change be written to this file at
 * all?" — and it asks it with the shared region keys, not with the lens's own
 * feature names. So the projection states both, and the region row is deliberately
 * pessimistic: a region is NATIVE only where `materialize` can actually produce
 * a mutation for it today.
 *
 * Images, basic section properties, and plain header/footer text have native
 * mutation paths. Other advanced Word objects remain preserved-only.
 */
const REGION_FIDELITY: ReadonlyArray<{
  region: string;
  class: LensFidelityEntry["class"];
  reason?: string;
}> = [
  { region: "body", class: "NATIVE" },
  { region: "styles", class: "NATIVE" },
  { region: "tables", class: "NATIVE" },
  {
    region: "tableStructure",
    class: "EQUIVALENT",
    reason:
      "Ordinary Word table insertion and row/column edits use the native table lens; merges and advanced grid geometry remain preserved.",
  },
  {
    region: "hyperlinks",
    class: "NATIVE",
    reason:
      "Links to web and email addresses and to headings in this document are written as Word hyperlinks. A link around a picture or field stays as Word has it.",
  },
  {
    region: "lists",
    class: "EQUIVALENT",
    reason:
      "Word list numbering definitions are preserved. Text in an existing list item remains editable, but changing list structure belongs in Word.",
  },
  {
    region: "images",
    class: "NATIVE",
    reason:
      "PNG and JPEG pictures are embedded from durable asset identities; replacement, insertion, alt text, dimensions, and crop remain native DrawingML.",
  },
  {
    region: "equations",
    class: "NATIVE",
    reason:
      "Supported fractions, scripts, roots, operators, delimiters, matrices and aligned expressions round-trip as editable OMML; unknown native subtrees remain preserved-only.",
  },
  {
    region: "footnotes",
    class: "NATIVE",
    reason:
      "Footnote/endnote references and supported rich note paragraphs are editable. Notes with tables, fields, drawings, revisions or unmodeled formatting keep their exact native body.",
  },
  {
    region: "headersFooters",
    class: "NATIVE",
    reason:
      "Basic header and footer text is written to the selected section, cloning shared parts first so another section is unchanged.",
  },
  {
    region: "sections",
    class: "NATIVE",
    reason:
      "Basic page size, orientation, margins, and column count are written to the selected native section properties.",
  },
  {
    region: "fields",
    class: "PRESERVED",
    reason:
      "General Word field codes and results are preserved. Supported citation and bibliography fields have separate academic commands.",
  },
  {
    region: "comments",
    class: "NATIVE",
    reason:
      "Classic anchored Word comments are editable. Modern native threaded-comment extensions stay preserved; Spectra conversations keep separate identities.",
  },
  {
    region: "trackedChanges",
    class: "NATIVE",
    reason:
      "Common insertion/deletion text spans can be proposed and individually reviewed. Moves, formatting, nested and structural revisions remain regional native carry.",
  },
];

async function projectDocument(
  document: Document,
  profile: LensCompatibilityProfile,
  identityStable: boolean,
) {
  // Every run in a long document resolves its look through the style chain;
  // runs that share a paragraph style and properties resolve once per pass.
  let top: XmlElement | null = document.body();
  while (top?.parent) top = top.parent;
  const owner = top && !runFormatCaches.has(top) ? top : null;
  if (owner) runFormatCaches.set(owner, new Map());
  try {
    return await projectDocumentPass(document, profile, identityStable);
  } finally {
    if (owner) runFormatCaches.delete(owner);
  }
}

async function projectDocumentPass(
  document: Document,
  profile: LensCompatibilityProfile,
  identityStable: boolean,
) {
  const fidelityEntries: LensFidelityEntry[] = [];
  const blocks: DocxProjectionBlock[] = [];
  const [wordNotes, wordComments, wordSources, mappings] = await Promise.all([
    collectWordNotes(document),
    collectWordComments(document),
    collectWordSources(document),
    citationMappings(document),
  ]);
  const wordRevisions = collectWordRevisions(document.body());
  const noteBodies = noteBodyMap(wordNotes);
  const commentBodies = new Map(wordComments.map((comment) => [comment.id, { text: comment.text, author: comment.author ?? "Word", ...(comment.initials ? { initials: comment.initials } : {}), ...(comment.date ? { date: comment.date } : {}), ...(comment.readOnlyReason ? { readOnlyReason: comment.readOnlyReason } : {}) }]));
  const usedSourceMap = new Map<string, WordSource>();
  for (const item of projectAcademicFields(document.body(), "inventory", wordSources, mappings).fields.values()) if (item.kind === "citation") usedSourceMap.set(item.source.tag, item.source);
  const usedSources = [...usedSourceMap.values()];
  /** Nodes of fields carried as atoms; they are not unsupported fields. */
  const carriedFieldNodes = new Set<XmlElement>();
  const bodyChildren = topLevelFlow(document.body());
  const styleRoles = paragraphStyleRoles(document);
  const closeUp = closeUpStyles(document);
  const countList = wordListCounter();
  const topLevelTables = new Map(
    document
      .tables()
      .filter((table) => table.depth === 0)
      .map((table) => [table.element, table] as const),
  );

  for (const { element, path } of bodyChildren) {
    if (
      element.namespaceUri() === WML_NAMESPACE &&
      element.localName === "p"
    ) {
      const paragraph = Paragraph._wrap(document, element);
      const regionId = paragraphRegionId(paragraph, path);
      const bibliography = bibliographyContainer(element);
      if (bibliography && wordElements(bibliography).find((node) => node.localName === "p") !== element) continue;
      const styleId = paragraph.styleId();
      const list = paragraph.list();
      const sourceInfo = { sources: wordSources, usedSources, mappings, regionId };
      const richContent: DocxRichInline[] = bibliography ? [{ kind: "bibliography", sources: usedSources, text: storyText(bibliography.find(WML_NAMESPACE, "sdtContent")!).trimEnd() }] : projectedRichContent(
        document,
        element,
        paragraph,
        noteBodies,
        commentBodies,
        sourceInfo,
      );
      const academicFields = projectAcademicFields(element, regionId, wordSources, mappings);
      const academicNodes = new Set([...academicFields.fields.keys(), ...academicFields.skipped]);
      // Fields Spectra does not model are carried whole as atoms (see
      // nativeFieldsOf), so they no longer lock the paragraph around them.
      const carriedFields = bibliography ? undefined : nativeFieldsOf(element, regionId, academicNodes);
      const carriedParts = [...(carriedFields?.fields.keys() ?? []), ...(carriedFields?.skipped ?? [])].flatMap(wordElements);
      for (const node of carriedParts) carriedFieldNodes.add(node);
      const fieldParts = new Set([...[...academicNodes].flatMap(wordElements), ...carriedParts]);
      const protectedFields = !bibliography && wordElements(element).some((candidate) => {
        if (!["fldSimple", "fldChar", "instrText", "sdt"].includes(candidate.localName)) return false;
        if (fieldParts.has(candidate)) return false;
        if (candidate.localName === "sdt" && candidate.find(WML_NAMESPACE, "sdtPr")?.find(WML_NAMESPACE, "citation") && wordElements(candidate).some((part) => academicFields.fields.has(part))) return false;
        return true;
      });
      const unsafeHyperlink = descendants(element).some(
        (candidate) =>
          candidate.namespaceUri() === WML_NAMESPACE &&
          candidate.localName === "hyperlink" &&
          descendants(candidate).some((nested) =>
            ["drawing", "pict", "object", "fldSimple"].includes(nested.localName),
          ),
      );
      const unboundComment = wordElements(element).some((node) => ["commentRangeStart", "commentRangeEnd", "commentReference"].includes(node.localName) && !commentBodies.has(wordAttr(node, "id") ?? ""));
      const readOnly = unsafeHyperlink || protectedFields || unboundComment || hasUnsupportedRevision(element) || hasWml(
        element,
        "moveFrom",
        "moveTo",
        "rPrChange",
        "pPrChange",
        "tblPrChange",
        "trPrChange",
        "tcPrChange",
      );
      // Some Word writers persist built-in Heading styles as the numeric
      // style IDs 1/2/3. Normalize those aliases to the semantic names used
      // by the editor, but never reinterpret protected TOC/field paragraphs.
      // A heading is a heading by its style's role, whatever the style is called
      // in this language and whether or not Word numbers it.
      const headingLevel = Number(styleRoles.get(styleId ?? "")?.match(/^heading([1-6])$/u)?.[1] ?? 0);
      const semanticStyleId = headingLevel
        ? `Heading${headingLevel}`
        : !readOnly && /^[1-3]$/.test(styleId ?? "")
          ? `Heading${styleId}`
          : styleId;
      const listNumber = list ? countList(list) : undefined;
      const charts = wordChartsIn(document, element);
      const ownChart = charts.length === 1 && !readOnly ? await docxChartIn(document, element) : undefined;
      const runFormat = readOnly ? undefined : uniformRunFormat(paragraph);
      const ownFormat = readOnly ? undefined : projectedParagraphFormat(paragraph);
      const paragraphFormat = ownFormat && list && closesUp(paragraph.element.find(WML_NAMESPACE, "pPr"), closeUp.has(styleId ?? "Normal"))
        ? { ...ownFormat, contextualSpacing: true as const }
        : ownFormat;
      const meaningfulRichContent = richContent.filter(
        (item) => item.kind !== "text" || Boolean(item.text.trim()),
      );
      const soleEquation =
        meaningfulRichContent.length === 1 &&
        meaningfulRichContent[0]?.kind === "equation"
          ? meaningfulRichContent[0]
          : null;
      const equationContent = meaningfulRichContent.find((item) => item.kind === "equation");
      const equationAlignment = equationContent
        ? paragraph.element.find(WML_NAMESPACE, "pPr")?.find(WML_NAMESPACE, "jc")?.getAttributeNs(WML_NAMESPACE, "val")
        : undefined;
      blocks.push({
        id: regionId,
        type: headingLevel || /^heading[1-6]$/i.test(semanticStyleId ?? "")
          ? "heading"
          : list
            ? "list"
            : soleEquation
              ? "equation"
              : "paragraph",
        text: hasRichSemantics(richContent)
          ? semanticRichText(richContent)
          : paragraph.text(),
        ...(soleEquation ? { latex: soleEquation.latex } : {}),
        ...(hasRichSemantics(richContent) ? { inlineContent: richContent } : {}),
        attrs: {
          nativePath: path,
          ...(semanticStyleId ? { styleId: semanticStyleId } : {}),
          ...(!readOnly && styleId && semanticStyleId !== styleId
            ? { nativeStyleId: styleId }
            : {}),
          ...(list && !headingLevel ? { list } : {}),
          // An outline-numbered heading shows Word's number; Word keeps owning it.
          ...(headingLevel && listNumber ? { number: listNumber } : {}),
          ...(soleEquation
            ? {
                display: soleEquation.display,
                alignment: equationAlignment === "left" || equationAlignment === "right"
                  ? equationAlignment
                  : "center",
              }
            : {}),
          ...(readOnly ? { nativeReadOnly: true } : {}),
          // Word's charts in this paragraph, drawn read-only from their parts.
          ...(ownChart ? { chart: ownChart } : charts.length ? { wordCharts: charts } : {}),
          // Formatting travels with the block so a writer sees the file's own
          // bold and leading rather than Spectra defaults, and so materialize
          // can tell an edit from an unchanged value. A read-only paragraph
          // reports none: nothing may be written back to it anyway.
          ...(runFormat ? { format: runFormat } : {}),
          ...(paragraphFormat ? { paragraphFormat } : {}),
        },
      });
      fidelityEntries.push({
        regionId,
        feature: readOnly ? "revision-or-field-paragraph" : "paragraph",
        class: readOnly ? "PRESERVED" : list ? "EQUIVALENT" : "NATIVE",
        partName: "/word/document.xml",
        ...(readOnly
          ? {
              readOnly: true,
              reason:
                "This paragraph contains Word revision, field, hyperlink, comment, or content-control markup and is preserved read-only.",
            }
          : {}),
      });
      continue;
    }
    if (
      element.namespaceUri() === WML_NAMESPACE &&
      element.localName === "tbl"
    ) {
      const table = topLevelTables.get(element) ?? wrappedTable(element);
      if (table) {
        const regionId = tableRegionId(table, path);
        const nested = descendants(table.element).some(
          (candidate) =>
            candidate !== table.element &&
            candidate.namespaceUri() === WML_NAMESPACE &&
            candidate.localName === "tbl",
        );
        const richRows = table.rows().map((row) =>
          row.cells().map((cell) =>
            projectedCellRichContent(document, cell, noteBodies, commentBodies),
          ),
        );
        // Plain hyperlinks round-trip through the same rich writer as body
        // paragraphs, so they leave the table editable. Fields, revisions,
        // comment anchors (deleting the table would orphan them) and
        // hyperlinks wrapping pictures keep it read-only.
        const unsafeInterior = table.rows().some((row) =>
          row.cells().some((cell) =>
            hasWml(cell.element, "ins", "del", "moveFrom", "moveTo", "fldChar", "instrText", "commentRangeStart", "commentRangeEnd", "commentReference") ||
            descendants(cell.element).some(
              (candidate) =>
                candidate.namespaceUri() === WML_NAMESPACE &&
                candidate.localName === "hyperlink" &&
                descendants(candidate).some((nested) => ["drawing", "pict", "object", "fldSimple"].includes(nested.localName)),
            ),
          ),
        );
        const readOnly = nested || unsafeInterior;
        const rows = table.rows().map((row, rowIndex) =>
          row.cells().map((cell, columnIndex) => {
            const content = richRows[rowIndex]?.[columnIndex] ?? [];
            return hasRichSemantics(content) ? semanticRichText(content).replaceAll(CELL_PARAGRAPH_BREAK, "\n") : cell.text();
          }),
        );
        blocks.push({
          id: regionId,
          type: "table",
          text: rows.map((row) => row.join(" | ")).join("\n"),
          rows,
          ...(richRows.some((row) => row.some(hasRichSemantics))
            ? { richRows }
            : {}),
          attrs: {
            nativePath: path,
            rowCount: table.rowCount(),
            columnCount: table.columnCount(),
            headerRow: (() => {
              const header = tableRows(table)[0]?.find(WML_NAMESPACE, "trPr")?.find(WML_NAMESPACE, "tblHeader");
              return Boolean(header && !["0", "false", "off"].includes(header.getAttributeNs(WML_NAMESPACE, "val") ?? "1"));
            })(),
            ...(readOnly ? { nativeReadOnly: true } : {}),
            ...cellAlignmentsOf(document, table),
            ...cellStylesOf(table),
            ...cellShadingOf(table),
            ...tableLinesOf(table),
            ...cellPaddingOf(table),
            ...cellSpacingOf(document, table),
            ...tableBordersOf(document, table),
            ...cellSpansOf(table),
          },
        });
        fidelityEntries.push({
          regionId,
          feature: nested ? "nested-table" : unsafeInterior ? "protected-table-interior" : "table",
          class: readOnly ? "PRESERVED" : "NATIVE",
          partName: "/word/document.xml",
          ...(readOnly
            ? {
                readOnly: true,
                reason:
                  nested
                    ? "Nested Word tables are preserved read-only until their cell topology can be rewritten safely."
                    : "This Word table holds a field, a tracked change, a comment or a linked picture, so it stays read-only here. Edit it in Word.",
              }
            : {}),
        });
      }
    }
  }

  const allMainElements = [document.body(), ...descendants(document.body())];
  const mainByName = new Map<string, XmlElement[]>();
  for (const element of allMainElements) {
    const named = mainByName.get(element.localName);
    if (named) named.push(element);
    else mainByName.set(element.localName, [element]);
  }
  const mainNamed = (...names: string[]) => names.flatMap((name) => mainByName.get(name) ?? []);
  const mainHas = (...names: string[]) =>
    mainNamed(...names).some((element) => element.namespaceUri() === WML_NAMESPACE);
  const projectedFields = projectAcademicFields(document.body(), "features", wordSources, mappings);
  const academicFieldNodes = new Set([...projectedFields.fields.keys(), ...projectedFields.skipped].flatMap(wordElements));
  if (mainNamed("fldSimple", "fldChar", "instrText").some((element) => !academicFieldNodes.has(element) && !carriedFieldNodes.has(element) && !bibliographyContainer(element)))
    fidelityFeature(fidelityEntries, "field", "/word/document.xml", {
      readOnly: true,
      reason: "This field is outside the supported citation and bibliography fields. Refresh or edit it in Word.",
    });
  if (
    hasUnsupportedRevision(document.body()) || mainHas(
      "moveFrom",
      "moveTo",
      "rPrChange",
      "pPrChange",
      "tblPrChange",
      "trPrChange",
      "tcPrChange",
    )
  )
    fidelityFeature(fidelityEntries, "trackedChanges", "/word/document.xml", {
      readOnly: true,
      reason: "This document contains structural, nested, moved or unmodeled formatting revisions. Those spans stay in Word; supported text revisions remain individually editable.",
    });
  if (mainNamed("sdt").some((element) => !element.find(WML_NAMESPACE, "sdtPr")?.find(WML_NAMESPACE, "bibliography") && ![...projectedFields.fields.keys()].some((field) => wordElements(element).includes(field))))
    fidelityFeature(fidelityEntries, "contentControl", "/word/document.xml", {
      readOnly: true,
    });
  if (mainHas("txbxContent"))
    fidelityFeature(fidelityEntries, "textBox", "/word/document.xml", {
      readOnly: true,
    });

  const partNames = document.office.package.parts().map((part) => part.name);
  const partRule = (
    feature: string,
    match: (name: string) => boolean,
    reason?: string,
  ) => {
    for (const [index, partName] of partNames.filter(match).entries())
      fidelityFeature(fidelityEntries, feature, partName, {
        ...(index ? { regionId: `docx:feature:${feature}:${partName}` } : {}),
        readOnly: true,
        ...(reason ? { reason } : {}),
      });
  };
  for (const part of await wordSourceParts(document)) fidelityEntries.push({ regionId: `docx:feature:bibliography:${part.partName}`, feature: "bibliography", class: "NATIVE", partName: part.partName, reason: "Supported Word sources and citation/bibliography fields are editable; unmodeled custom XML entries remain carried." });
  partRule("customXml", (name) => name.toLowerCase().startsWith("/customxml/"));
  for (const partName of await boundCustomXmlPartNames(document)) {
    fidelityEntries.push({
      regionId: `docx:feature:customXml:${partName}`,
      feature: "customXml",
      class: "NATIVE",
      partName,
    });
  }
  partRule("ole", (name) => name.toLowerCase().includes("/embeddings/"));
  partRule("smartArt", (name) => name.toLowerCase().includes("/diagrams/"));
  partRule("footnotes", (name) => /\/word\/footnotes\.xml$/i.test(name));
  partRule("endnotes", (name) => /\/word\/endnotes\.xml$/i.test(name));
  partRule("comments", (name) => /\/word\/comments.*\.xml$/i.test(name));
  for (const partName of new Set([
    ...wordNotes.flatMap((note) => note.partName ? [note.partName] : []),
    ...wordComments.flatMap((comment) => comment.partName ? [comment.partName] : []),
    // A Word story part can exist with only its reserved separators before the
    // first supported note or comment is inserted. It is still a native
    // academic part: the writer edits identified records in place and retains
    // sibling story content, so a part-level carry marker must not freeze it.
    ...partNames.filter((name) => /\/word\/(?:footnotes|endnotes|comments[^/]*)\.xml$/i.test(name)),
    ...(await wordSourceParts(document)).map((part) => part.partName),
    ...(await academicMappingParts(document)).map((part) => part.partName),
  ])) fidelityEntries.push({ regionId: `docx:academic:${partName}`, feature: "academic-content", class: "NATIVE", partName });
  partRule("headers", (name) => /\/word\/header\d+\.xml$/i.test(name));
  partRule("footers", (name) => /\/word\/footer\d+\.xml$/i.test(name));
  partRule("unknownExtension", (name) => /unknown|future|extension/i.test(name));
  if (document.office.format.macroEnabled) {
    const vbaPart = partNames.find((name) =>
      /\/word\/vbaProject\.bin$/i.test(name),
    );
    fidelityFeature(
      fidelityEntries,
      vbaPart ? "macro" : "macroContainer",
      vbaPart,
      {
        readOnly: true,
        reason: vbaPart
          ? "Macros are preserved byte-for-byte and are never executed by Spectra."
          : "The macro-enabled Word container remains macro-enabled; this fixture has no VBA project part to execute.",
      },
    );
  }

  // The region row, stated last so a per-block entry never overwrites it.
  for (const region of REGION_FIDELITY) {
    fidelityEntries.push({
      regionId: `docx:region:${region.region}`,
      feature: region.region,
      class: region.class,
      partName: "/word/document.xml",
      ...(region.class === "PRESERVED" ? { readOnly: true } : {}),
      ...(region.reason ? { reason: region.reason } : {}),
    });
  }

  const fidelityMap: LensFidelityMap = {
    version: 1,
    profile,
    entries: fidelityEntries,
  };
  const featurePlaceholders = fidelityEntries
    .map(placeholderFor)
    .filter((value): value is DocxNativePlaceholder => Boolean(value));
  // One placeholder per revision mark so the Tracked Changes panel can list
  // what Word actually wrote — not a single opaque "tracked changes" chip.
  const revisionPlaceholders: DocxNativePlaceholder[] = wordRevisions.map(
    (mark) => ({
      id: mark.id,
      feature: "trackedChanges",
      label: revisionPlaceholderLabel(mark),
      detail: revisionPlaceholderDetail(mark),
    }),
  );
  const placeholders = [
    ...revisionPlaceholders,
    ...featurePlaceholders.filter((entry) => entry.feature !== "trackedChanges"),
    // Keep the feature-level chip only when marks exist but somehow produced
    // no inventory (should not happen); otherwise prefer the per-mark rows.
    ...(revisionPlaceholders.length
      ? []
      : featurePlaceholders.filter((entry) => entry.feature === "trackedChanges")),
  ];
  const styles = docxStyleCatalogue(
    document,
    blocks.flatMap((block) => {
      const id = block.attrs?.nativeStyleId ?? block.attrs?.styleId;
      const cells = Array.isArray(block.attrs?.cellStyles) ? (block.attrs.cellStyles as unknown[][]).flat() : [];
      return [id, ...cells].filter((value): value is string => typeof value === "string");
    }),
  );
  // Runs keep only what their paragraph style does not already show.
  blocks.splice(0, blocks.length, ...directFormatBlocks(blocks, styles));
  const semanticDigest = await docxProjectionSemanticDigest({
    blocks,
    pageSetup: pageSetupFromDocument(document),
  });
  const projection = docxProjectionSchema.parse({
    blocks,
    outline: blocks.flatMap((block) =>
      block.type === "heading"
        ? [
            {
              id: block.id,
              title: block.text,
              level: Number(block.attrs?.styleId?.toString().match(/^Heading([1-6])$/i)?.[1] ?? 2),
            },
          ]
        : [],
    ),
    pageSetup: pageSetupFromDocument(document),
    ...(styles ? { styles } : {}),
    nativeBinding: {
      version: 1,
      format: document.office.format.extension as DocxProjection["nativeBinding"]["format"],
      profile,
      macroEnabled: document.office.format.macroEnabled,
      semanticDigest,
      identityStable,
      nativePlaceholders: placeholders,
      ...(wordRevisions.length ? { wordRevisions } : {}),
      ...(wordNotes.length ? { wordNotes } : {}),
      ...(wordComments.length ? { wordComments } : {}),
      ...(wordSources.length ? { wordSources } : {}),
    },
  });
  return { projection, fidelityMap };
}

/** Digest of the requested semantic state, independent of package locators. */
export async function docxProjectionSemanticDigest(projection: Pick<DocxProjection, "blocks" | "pageSetup">) {
  // Block ids are region locators, not document meaning. A paragraph appended
  // by Spectra receives its stable Word paraId only when serialized; compare
  // its text and formatting without treating that locator assignment as data
  // loss on readback. Word can also preserve terminal ASCII padding spaces on
  // a run even though the editor projection exposes the visible paragraph
  // text without them; ignore those spaces in paragraph meaning only.
  const semanticBlocks = projection.blocks.map(({ id: _regionId, ...block }) => {
    if (block.type === "table" && block.richRows) {
      // Word can expose plain cells as default-formatted runs and empty cells
      // as no runs. Compare those with their text mirrors, retaining every
      // non-default mark/object and checking the complete rectangular shape.
      const richRows = block.richRows.map((row) => row.map((cell) => cell.filter((item) => {
        const value = authoredSemanticValue(item) as Record<string, unknown>;
        return value.kind !== "text" || value.text !== "" || Object.keys(value).some((key) => key !== "kind" && key !== "text");
      })));
      const plain = richRows.length === block.rows?.length && richRows.every((row, r) => row.length === block.rows?.[r]?.length && row.every((cell, c) =>
        cell.every((item) => {
          const value = authoredSemanticValue(item) as Record<string, unknown>;
          return value.kind === "text" && Object.keys(value).every((key) => key === "kind" || key === "text");
        }) && cell.map((item) => item.kind === "text" ? item.text : "").join("") === block.rows?.[r]?.[c]));
      const { richRows: _richRows, ...rest } = block;
      return { ...rest, ...(plain ? {} : { richRows }) };
    }
    if (block.type !== "paragraph" && block.type !== "heading") return block;
    // Adjacent plain runs are one run to Word, and a paragraph that is only
    // plain text reads back without rich content at all.
    const inline = block.inlineContent?.reduce<NonNullable<typeof block.inlineContent>>((merged, item) => {
      const last = merged.at(-1);
      const plain = (value: typeof item) => value.kind === "text" && Object.keys(authoredSemanticValue(value) as object).every((key) => key === "kind" || key === "text");
      if (last && plain(last) && plain(item) && last.kind === "text" && item.kind === "text") merged[merged.length - 1] = { ...last, text: last.text + item.text };
      else merged.push(item);
      return merged;
    }, []);
    const plainOnly = inline !== undefined && inline.every((item) => item.kind === "text" && Object.keys(authoredSemanticValue(item) as object).every((key) => key === "kind" || key === "text"));
    const { inlineContent: _inline, ...rest } = block;
    return {
      ...rest,
      ...(inline && !plainOnly ? { inlineContent: inline } : {}),
      text: block.text.replace(/(?<! ) +$/u, ""),
    };
  });
  return sha256Payload(
    new TextEncoder().encode(
      JSON.stringify({
        blocks: authoredSemanticValue(semanticBlocks.map((block) => docxProjectionBlockSchema.parse({ id: "semantic-block", ...block }))),
        // The page's drawn header and footer follow from their text and Word's fields.
        pageSetup: authoredSemanticValue(projection.pageSetup ? (({ chrome: _chrome, ...setup }) => setup)(projection.pageSetup) : null),
      }),
    ),
  );
}

/**
 * An equation as Word reads it back, ignoring spacing. Word holds its own form
 * of an equation (`\\hat{x}` is an accented x, `\\quad` is a space), so the
 * two sides are compared after both have been through that form.
 */
function equationForm(latex: string) {
  const equation = latexToEquation(latex, "inline");
  const form = ommlToLatex(parseXml(equation.supported ? equation.xml : literalOmml(latex)).root);
  return form
    .replace(/\\(?:operatorname|text(?:bf|it)?|math(?:rm|bf|cal|frak|sf|tt)|boldsymbol|quad)\b/g, "")
    .replace(/\\(?=(?:lim|sin|cos|tan|log|ln|exp|min|max|sup|inf|det|gcd)\b)/g, "")
    .replace(/\\[,;:!]/g, "")
    .replace(/[{}\s\u2003\u2002\u2009]+/g, "");
}

const isBlankFormat = (value: unknown) => value === undefined || value === null || value === false;

/**
 * Word merges runs when it reopens them: a bold word followed by plain words
 * comes back as two runs or one, as Word likes. Compare what each character of
 * the request asked for against what Word shows there, both reduced to what the
 * paragraph style does not already give.
 */
function runsAgree(
  readback: DocxRichInline[],
  requested: DocxRichInline[],
  requestedRunFormat: Record<string, unknown>,
) {
  const spans = (items: DocxRichInline[]) => items.flatMap((item) =>
    item.kind === "text"
      ? item.text ? [{ text: item.text, format: (item.format ?? {}) as Record<string, unknown>, href: item.href ?? null, object: null as string | null }] : []
      : [{ text: "", format: {} as Record<string, unknown>, href: null as string | null, object: item.kind === "equation" ? `equation:${item.display}:${equationForm(item.latex)}` : JSON.stringify(authoredSemanticValue(item)) }]);
  const read = spans(readback);
  const want = spans(requested);
  let readIndex = 0, wantIndex = 0, readAt = 0, wantAt = 0;
  const trimmedEnd = (list: typeof read, index: number, at: number) =>
    list.slice(index).every((span, offset) => !span.object && !span.text.slice(offset ? 0 : at).replace(/(?<! ) +$/u, ""));
  while (readIndex < read.length && wantIndex < want.length) {
    const got = read[readIndex]!;
    const asked = want[wantIndex]!;
    if (got.object || asked.object) {
      if (got.object !== asked.object) return false;
      readIndex += 1; wantIndex += 1;
      continue;
    }
    const length = Math.min(got.text.length - readAt, asked.text.length - wantAt);
    if (got.text.slice(readAt, readAt + length) !== asked.text.slice(wantAt, wantAt + length) || got.href !== asked.href) return false;
    for (const key of new Set([...Object.keys(got.format), ...Object.keys(asked.format), ...Object.keys(requestedRunFormat)])) {
      const shown = got.format[key];
      const wanted = asked.format[key] ?? requestedRunFormat[key];
      if (shown === wanted || (isBlankFormat(shown) && isBlankFormat(wanted))) continue;
      return false;
    }
    readAt += length; wantAt += length;
    if (readAt === got.text.length) { readIndex += 1; readAt = 0; }
    if (wantAt === asked.text.length) { wantIndex += 1; wantAt = 0; }
  }
  return trimmedEnd(read, readIndex, readAt) && trimmedEnd(want, wantIndex, wantAt);
}

/**
 * `current` with every run of words the file already holds taken as the file
 * writes it. What Spectra put in a document (a contents page, a caption's
 * number, an equation) reads back from the file under another inner id or
 * spelling; left as it was, a merge took each for a change made here, and
 * clashed with whatever Word did to it.
 */
export function heldAsWritten(base: DocxProjection, current: DocxProjection): DocxProjection {
  const written = new Map(base.blocks.map((block) => [block.id, block]));
  const blocks = current.blocks.map((block) => {
    const file = written.get(block.id);
    if (!file || file.type !== block.type) return block;
    if (file.inlineContent && block.inlineContent && file.text === block.text && runsAgree(file.inlineContent, block.inlineContent, {}))
      return { ...block, inlineContent: file.inlineContent };
    if (file.richRows && block.richRows)
      return {
        ...block,
        richRows: block.richRows.map((row, r) => row.map((cell, c) => {
          const held = file.richRows![r]?.[c];
          return held && file.rows?.[r]?.[c] === block.rows?.[r]?.[c] && runsAgree(held, cell, {}) ? held : cell;
        })),
      };
    return block;
  });
  return { ...current, blocks };
}

/** Name the first block whose Word readback differs from the request, so a
 * failed write tells the writer what Word could not represent. */
export async function docxReadbackDifference(readback: DocxProjection, requested: DocxProjection) {
  if (readback.blocks.length !== requested.blocks.length)
    return `Word reopened ${readback.blocks.length} blocks where ${requested.blocks.length} were written`;
  for (let index = 0; index < requested.blocks.length; index++) {
    const want = { ...requested, blocks: [requested.blocks[index]!] };
    const got = { ...readback, blocks: [readback.blocks[index]!] };
    if (await docxProjectionReadbackDigest(got, want) === await docxProjectionSemanticDigest(want)) continue;
    const block = requested.blocks[index]!;
    const kind = block.type === readback.blocks[index]!.type ? block.type : `${block.type} (reopened as ${readback.blocks[index]!.type})`;
    return `block ${index + 1}, a ${kind} starting "${block.text.slice(0, 40)}", did not survive Word's readback`;
  }
  return "the page setup, header or footer did not survive Word's readback";
}

const spaced = (value: string) => value.replace(/[\s  -​]+/gu, " ").trim();

/** A block's own words and objects, whatever kind of paragraph holds them. */
function writtenContent(block: DocxProjection["blocks"][number]) {
  const inline = (items: readonly DocxRichInline[] | undefined, fallback: string) => {
    if (!items?.length) return spaced(fallback);
    return spaced(items.map((item) =>
      item.kind === "text" ? item.text
        : item.kind === "equation" ? `${equationForm(item.latex)}`
          : item.kind === "image" ? ""
            : "").join(""));
  };
  if (block.type === "table")
    return (block.rows ?? []).map((row, r) => row.map((cell, c) => inline(block.richRows?.[r]?.[c], cell)).join("")).join("");
  if (block.attrs?.chart) return chartMeaning(block.attrs.chart);
  if (block.type === "equation") return `${equationForm(block.latex ?? block.text)}`;
  return inline(block.inlineContent, block.text);
}

/**
 * What of a save Word did not keep, or null when every word, equation, picture
 * and table cell is there in order. How it looks is Word's to settle: a
 * spacing or a run that reopens a little differently is no reason to hold a
 * person's writing back.
 */
export function docxReadbackLoss(readback: DocxProjection, requested: DocxProjection, aside: ReadonlySet<string> = new Set()) {
  const entries = (projection: DocxProjection) =>
    projection.blocks.flatMap((block) => {
      const content = aside.has(block.id) ? "" : writtenContent(block);
      return content ? [{ id: block.id, content, text: block.text }] : [];
    });
  const want = entries(requested);
  const got = entries(readback);
  for (let index = 0; index < Math.max(want.length, got.length); index++) {
    if (want[index]?.content === got[index]?.content) continue;
    const at = want[index] ?? got[index]!;
    return { regionId: want[index]?.id, readbackId: got[index]?.id, message: `${at.text.trim() ? `"${spaced(at.text).slice(0, 60)}"` : "A chart"} did not reach Word as it was written`, want: want[index]?.content, got: got[index]?.content };
  }
  return null;
}

export async function docxProjectionReadbackDigest(
  readbackProjection: DocxProjection,
  requestedProjection: DocxProjection,
) {
  // Both sides compare by how the text looks: what a run's paragraph style
  // already gives it is not part of what was written.
  const catalogue = readbackProjection.styles ?? requestedProjection.styles;
  // A request made before pages carried exact numbers asks only for its presets.
  const readbackPage = readbackProjection.pageSetup && !requestedProjection.pageSetup?.page
    ? (({ page: _page, ...setup }) => setup)(readbackProjection.pageSetup)
    : readbackProjection.pageSetup;
  const readback = { ...readbackProjection, ...(readbackPage ? { pageSetup: readbackPage } : {}), blocks: directFormatBlocks(readbackProjection.blocks, catalogue) };
  const requested = { ...requestedProjection, blocks: directFormatBlocks(requestedProjection.blocks, catalogue) };
  const blocks = readback.blocks.map((block, index) => {
    const intent = requested.blocks[index];
    if (!intent) return block;
    const attrs = intent.attrs || block.type === "table" ? { ...(block.attrs ?? {}) } : undefined;
    if (block.type === "table" && attrs) {
      delete attrs.nativePath;
      if (intent.attrs?.headerRow === undefined && attrs.headerRow === false) delete attrs.headerRow;
      if (intent.attrs?.rowCount === undefined && attrs.rowCount === block.rows?.length) delete attrs.rowCount;
      if (intent.attrs?.cellAlignments === undefined) delete attrs.cellAlignments;
      if (intent.attrs?.cellStyles === undefined) delete attrs.cellStyles;
      if (intent.attrs?.borders === undefined) delete attrs.borders;
      if (intent.attrs?.borderColor === undefined) delete attrs.borderColor;
      // Read from Word's table style for the page only; nobody asks for it.
      if (intent.attrs?.cellSpacing === undefined) delete attrs.cellSpacing;
      if (intent.attrs?.columnCount === undefined && attrs.columnCount === block.rows?.[0]?.length) delete attrs.columnCount;
    }
    // Where Word put a new paragraph is its own business.
    if (attrs && intent.attrs?.nativePath === undefined) delete attrs.nativePath;
    // A run format the intent omitted is resolved from the paragraph style,
    // and a paragraph with no words has no run to carry one.
    if (attrs && !intent.attrs?.format) delete attrs.format;
    else if (attrs && attrs.format === undefined && !intent.text && !block.text && intent.attrs?.format !== undefined)
      attrs.format = intent.attrs.format;
    // A new list item reopens with Word's numbering ids and list style; its
    // authored meaning is the list kind and level.
    const requestedList = intent.attrs?.list as { format?: string; level?: number; group?: string } | undefined;
    if (attrs && requestedList?.group && attrs.list && typeof attrs.list === "object") {
      const readList = attrs.list as { format?: string; level?: number };
      attrs.list = { format: readList.format === "bullet" ? "bullet" : readList.format, level: readList.level, group: requestedList.group };
      if (!intent.attrs?.styleId) delete attrs.styleId;
    }
    // Body text asked for by name reopens unnamed where the file never wrote a Normal style.
    if (attrs && attrs.styleId === undefined && intent.attrs?.styleId === (catalogue?.defaultStyleId ?? "Normal"))
      attrs.styleId = intent.attrs.styleId;
    if (!intent.attrs?.paragraphFormat && attrs?.paragraphFormat)
      delete attrs.paragraphFormat;
    else if (attrs?.paragraphFormat) {
      const requestedFormat = intent.attrs?.paragraphFormat as Record<string, unknown>;
      const paragraphFormat = { ...(attrs.paragraphFormat as Record<string, unknown>) };
      // Sparse authored paragraph properties reopen resolved through the
      // paragraph's style. A field the request left out may read back as the
      // style gives it, and only that; requested values and anything else stay.
      const style = blockStyle(catalogue, block.attrs);
      for (const key of Object.keys(paragraphFormat)) {
        const value = styleParagraphValue(style, key);
        if (!(key in requestedFormat) && value !== undefined && paragraphFormat[key] === value) delete paragraphFormat[key];
      }
      attrs.paragraphFormat = paragraphFormat;
    }
    const requestedRunFormat = (authoredSemanticValue({ format: intent.attrs?.format ?? {} }) as { format?: Record<string, unknown> }).format ?? {};
    const inlineContent = block.inlineContent;
    const semanticInline = inlineContent?.map(
      (item) => authoredSemanticValue(item) as Record<string, unknown>,
    );
    const mirroredText =
      !intent.inlineContent &&
      semanticInline?.every(
        (item) => {
          const format = (item.format ?? {}) as Record<string, unknown>;
          return item.kind === "text" &&
            Object.keys(item).every((key) => key === "kind" || key === "text" || key === "format") &&
            Object.entries(requestedRunFormat).every(([key, value]) => value === format[key]) &&
            Object.entries(format).every(([key, value]) => value === requestedRunFormat[key]);
        },
      ) &&
      semanticInline
        .map((item) => (typeof item.text === "string" ? item.text : ""))
        .join("")
        .replace(/(?<! ) +$/u, "") === block.text.replace(/(?<! ) +$/u, "");
    const {
      attrs: _readbackAttrs,
      inlineContent: _readbackInlineContent,
      ...semanticBlock
    } = block;
    const plainRuns = block.inlineContent?.every((item) => item.kind === "text");
    const textMatchesRuns = !plainRuns
      || block.inlineContent!.map((item) => ("text" in item ? item.text : "")).join("").replace(/(?<! ) +$/u, "") === block.text.replace(/(?<! ) +$/u, "");
    // A paragraph Word reads as one plain run has no runs of its own; its text
    // and summary format are that run, which a request's runs may still match.
    const readRuns: DocxRichInline[] | undefined = block.inlineContent ?? (
      intent.inlineContent && block.text && (block.type === "paragraph" || block.type === "heading")
        ? [{
            kind: "text",
            text: block.text,
            format: Object.fromEntries(
              Object.entries(block.attrs?.format ?? {}).filter(([, value]) => value !== null && value !== false),
            ) as DocxRunFormat,
          }]
        : undefined
    );
    const agreed = readRuns && textMatchesRuns && block.type !== "table" && block.type === intent.type && runsAgree(
      readRuns,
      intent.inlineContent ?? [{ kind: "text", text: intent.text }],
      // Runs of their own say what they want; the paragraph summary speaks only for bare text.
      intent.inlineContent ? {} : requestedRunFormat,
    );
    // The paragraph's run summary follows its runs: when they agree, so does it.
    if (agreed && attrs && intent.attrs?.format !== undefined) attrs.format = intent.attrs.format;
    // A cell's runs agree the same way, character by character.
    const agreedRows = block.type === "table" && intent.type === "table" && block.richRows && intent.richRows &&
      block.richRows.length === intent.richRows.length
      ? block.richRows.map((row, r) => row.map((cell, c) => {
          const wanted = intent.richRows![r]?.[c];
          return wanted && cell.length && runsAgree(cell, wanted.length ? wanted : [{ kind: "text", text: "" }], {}) ? wanted : cell;
        }))
      : undefined;
    return {
      ...semanticBlock,
      ...(agreedRows ? { richRows: agreedRows } : {}),
      // Agreed text is the same text, however Word spells an equation in it.
      ...(agreed ? { text: intent.text, ...(intent.latex !== undefined ? { latex: intent.latex } : {}) } : {}),
      ...(attrs && Object.keys(attrs).length ? { attrs } : {}),
      ...(agreed
        ? intent.inlineContent ? { inlineContent: intent.inlineContent } : {}
        : !mirroredText && inlineContent ? { inlineContent } : {}),
    };
  });
  return docxProjectionSemanticDigest({ ...readback, blocks });
}

function findEntry(map: LensFidelityMap, regionId: string) {
  return map.entries.find((entry) => entry.regionId === regionId);
}

function assertEditable(map: LensFidelityMap, regionId: string) {
  const entry = findEntry(map, regionId);
  if (entry?.readOnly)
    throw new DocxLensError(
      "DOCX_REGION_READ_ONLY",
      entry.reason ?? `${entry.feature} is being preserved read-only.`,
    );
}

/*
 * What open() read from a package, kept beside the exact bytes it read so a
 * save that follows starts from it instead of reading the whole document
 * again. Keyed by the byte array itself: a carry rebuilt from other bytes
 * never matches, and a copy is kept so nothing the caller does to the
 * projection it was handed reaches here.
 */
type DocumentRead = Awaited<ReturnType<typeof projectDocument>>;
const readsByPayload = new WeakMap<Uint8Array, Map<LensCompatibilityProfile, DocumentRead>>();

function rememberRead(payload: Uint8Array, profile: LensCompatibilityProfile, read: DocumentRead) {
  const reads = readsByPayload.get(payload) ?? new Map<LensCompatibilityProfile, DocumentRead>();
  reads.set(profile, structuredClone(read));
  readsByPayload.set(payload, reads);
}

function rememberedRead(payload: Uint8Array, profile: LensCompatibilityProfile) {
  const read = readsByPayload.get(payload)?.get(profile);
  return read && structuredClone(read);
}

/** A write that fails names the block whose operation it was, so a caller can
 * write the rest without it. */
async function applyDelta(
  carry: LensPreservedCarry<DocxProjection>,
  delta: DocxSemanticDelta,
  options?: DocxWriteOptions,
) {
  const at: { operation?: unknown } = {};
  try {
    return await applyTrackedDelta(carry, delta, options, at);
  } catch (error) {
    const regionId = (at.operation as { regionId?: string } | undefined)?.regionId;
    if (regionId && error && typeof error === "object" && !("regionId" in error)) Object.assign(error, { regionId });
    throw error;
  }
}

async function applyTrackedDelta(
  carry: LensPreservedCarry<DocxProjection>,
  delta: DocxSemanticDelta,
  options: DocxWriteOptions | undefined,
  at: { operation?: unknown },
) {
  const source = carry.safePayload ?? carry.payload;
  const document = await Document.open(source);
  const identity = ensureStableRegionIds(document);
  const aliases = identity.aliases;
  let opened = rememberedRead(source, carry.profile) ?? await projectDocument(document, carry.profile, identity.identityStable);
  // Each comment's markers in document order, read in one walk of the body.
  const commentMarkerShapes = () => {
    const shapes = new Map<string, string[]>();
    for (const node of wordElements(document.body())) {
      if (node.localName !== "commentRangeStart" && node.localName !== "commentRangeEnd" && node.localName !== "commentReference") continue;
      const id = wordAttr(node, "id");
      if (id === undefined) continue;
      const shape = shapes.get(id);
      if (shape) shape.push(node.localName);
      else shapes.set(id, [node.localName]);
    }
    return (id: string) => shapes.get(id)?.join(",") ?? "";
  };
  const wordComments = opened.projection.nativeBinding.wordComments ?? [];
  const originalShapeOf = wordComments.length ? commentMarkerShapes() : () => "";
  const originalCommentShapes = new Map(wordComments.map((comment) => [comment.id, originalShapeOf(comment.id)]));
  const operations = [...(delta.kind === "ai-edit" ? delta.operations : [delta])];
  const born = new Map<string, string>();
  const resolveRegionId = (regionId: string) =>
    born.get(regionId) ?? aliases.get(regionId) ?? regionId;
  // Only an operation on a region inserted since the last read needs a fresh
  // fidelity entry and block. Re-reading after every insertion instead made
  // adding a section to a long document cost one full projection per block.
  let projectedBlocks = new Map(opened.projection.blocks.map((block) => [block.id, block] as const));
  const projectionFor = async (regionId: string) => {
    if (!projectedBlocks.has(regionId)) {
      opened = await projectDocument(document, carry.profile, identity.identityStable);
      projectedBlocks = new Map(opened.projection.blocks.map((block) => [block.id, block] as const));
    }
    return opened;
  };
  const regions = nativeRegionIndex(document);
  // Only an in-place edit of one paragraph or table leaves every region
  // where it was; after any other operation the next lookup walks the body.
  let regionsUnmoved = false;

  for (const operation of operations) {
    at.operation = operation;
    if (!regionsUnmoved) regions.invalidate();
    regionsUnmoved = false;
    if (operation.kind === "insert-word-citation" || operation.kind === "edit-word-citation" || operation.kind === "remove-word-citation" || operation.kind === "regenerate-word-bibliography" || operation.kind === "insert-note" || operation.kind === "edit-note" || operation.kind === "move-note" || operation.kind === "delete-note" || operation.kind === "add-word-comment" || operation.kind === "edit-word-comment" || operation.kind === "delete-word-comment" || operation.kind === "track-text" || operation.kind === "review-revision") {
      const current = await projectDocument(document, carry.profile, identity.identityStable);
      const resolved = { ...operation,
        ...("anchor" in operation ? { anchor: { ...operation.anchor, regionId: resolveRegionId(operation.anchor.regionId) } } : {}),
        ...("regionId" in operation && typeof operation.regionId === "string" ? { regionId: resolveRegionId(operation.regionId) } : {}),
      };
      const desired = applyDocumentAcademicOperations(current.projection, [resolved]);
      const next = docxProjectionSchema.parse({ ...current.projection, blocks: desired.blocks });
      const inferred = docxOperationsBetween(current.projection, next);
      operations.splice(operations.indexOf(operation) + 1, 0, ...inferred);
      continue;
    }
    if (operation.kind === "update-section") {
      setSectionPageSetup(document, operation);
      continue;
    }
    if (operation.kind === "update-header-footer") {
      await updateHeaderFooter(document, operation);
      continue;
    }
    if (operation.kind === "insert-paragraph" || operation.kind === "insert-table") {
      const resolved = {
        ...operation,
        ...(operation.afterRegionId
          ? { afterRegionId: resolveRegionId(operation.afterRegionId) }
          : {}),
      };
      const inserted = resolved.kind === "insert-table"
        ? await insertTable(document, resolved, options)
        : await insertParagraph(document, resolved, options);
      // Later operations may target the caller's new ID; projectionFor reads
      // its fidelity/block entry from the current XML when they do.
      if (operation.regionId) born.set(operation.regionId, inserted);
      continue;
    }
    if (operation.kind === "reorder-regions") {
      reorderRegions(document, operation.order.map(resolveRegionId));
      continue;
    }
    if (operation.kind === "delete-region") {
      const regionId = resolveRegionId(operation.regionId);
      assertEditable((await projectionFor(regionId)).fidelityMap, regionId);
      const region = uniqueRegionById(document, regionId);
      const removable = removableElement(document, region);
      removable.parent?.removeChild(removable);
      document._markMainDirty();
      continue;
    }
    const regionId = resolveRegionId(operation.regionId);
    // Image metadata is a narrow, direct DrawingML mutation. It is safe even
    // when the containing paragraph is otherwise preserved because the writer
    // targets one existing picture by package part and never rewrites the
    // paragraph's mixed native content.
    const { fidelityMap } = await projectionFor(regionId);
    if (!(["update-image", "insert-image", "replace-image"] as string[]).includes(operation.kind))
      assertEditable(fidelityMap, regionId);
    const region = regions.unique(regionId);
    const block = projectedBlocks.get(regionId);
    regionsUnmoved = inPlaceRegionEdit(operation);
    if (!block) throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", `The Word region ${operation.regionId} no longer exists.`);
    if (operation.kind === "replace-paragraph") {
      if (!region.paragraph)
        throw new DocxLensError(
          "DOCX_UNSUPPORTED_EDIT",
          `The target Word region ${operation.regionId} is not a paragraph.`,
        );
      if (operation.inlineContent)
        await replaceParagraphRich(document, region.paragraph, operation.inlineContent, options);
      else {
        if (operation.text !== block.text && block.inlineContent?.some((item) => item.kind !== "text"))
          await replaceParagraphRich(document, region.paragraph, wordsWithAnchors(block.inlineContent, operation.text), options);
        else replaceParagraphText(document, region.paragraph, operation.text);
      }
    } else if (operation.kind === "update-chart") {
      if (!region.paragraph || !(await updateDocxChart(document, region.paragraph.element, operation.chart)))
        throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "This graph has changed in Word. Edit it there, or delete it and add it again.");
      document._markMainDirty();
    } else if (operation.kind === "apply-style") {
      if (!region.paragraph)
        throw new DocxLensError(
          "DOCX_UNSUPPORTED_EDIT",
          `The target Word region ${operation.regionId} is not a paragraph.`,
        );
      await setParagraphStyle(document, region.paragraph, operation.style);
    } else if (operation.kind === "format-runs" || operation.kind === "format-paragraph") {
      if (!region.paragraph)
        throw new DocxLensError(
          "DOCX_UNSUPPORTED_EDIT",
          `The target Word region ${operation.regionId} is not a paragraph.`,
        );
      if (operation.kind === "format-runs")
        applyRunFormat(document, region.paragraph, operation.format);
      else applyParagraphFormat(document, region.paragraph, operation.format);
    } else if (operation.kind === "edit-table-cell") {
      if (!region.table)
        throw new DocxLensError(
          "DOCX_UNSUPPORTED_EDIT",
          `The target Word region ${operation.regionId} is not a table.`,
        );
      const cell = writableTableCell(document, region.table, operation.row, operation.column, Boolean(operation.text || operation.inlineContent?.length));
      if (!cell) continue;
      if (operation.inlineContent)
        await replaceTableCellRich(document, cell, operation.inlineContent, options);
      else await replaceTableCellText(document, cell, operation.text);
    } else if (
      operation.kind === "insert-table-row" ||
      operation.kind === "delete-table-row" ||
      operation.kind === "insert-table-column" ||
      operation.kind === "delete-table-column"
    ) {
      if (!region.table)
        throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", `The Word region ${operation.regionId} is not a table.`);
      const anchor = tableAnchor(region.table);
      const anchorId = anchor?.getAttributeNs(W14_NAMESPACE, "paraId");
      if (operation.kind === "insert-table-row") insertTableRow(document, region.table, operation.row);
      if (operation.kind === "delete-table-row") deleteTableRow(document, region.table, operation.row);
      if (operation.kind === "insert-table-column") insertTableColumn(document, region.table, operation.column);
      if (operation.kind === "delete-table-column") deleteTableColumn(document, region.table, operation.column);
      const nextAnchor = tableAnchor(region.table);
      if (anchorId && nextAnchor && nextAnchor !== anchor) {
        anchor?.removeAttributeNs(W14_NAMESPACE, "paraId");
        nextAnchor.setAttributeNs(W14_NAMESPACE, "paraId", anchorId);
      }
    } else if (operation.kind === "set-table-look") {
      if (!region.table)
        throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", `The Word region ${operation.regionId} is not a table.`);
      setTableLook(document, region.table, operation);
    } else if (operation.kind === "update-image") {
      updateImage(document, region, operation);
    } else if (operation.kind === "insert-image") {
      await insertImage(document, region, operation, options);
    } else if (operation.kind === "replace-image") {
      await replaceImage(document, region, operation, options);
    } else if (operation.kind === "delete-image") {
      await deleteImage(document, region, operation);
    } else if (operation.kind === "set-equation-layout") {
      if (!region.paragraph)
        throw new DocxLensError(
          "DOCX_UNSUPPORTED_EDIT",
          `The target Word region ${operation.regionId} is not a paragraph.`,
        );
      applyEquationLayout(document, region.paragraph, operation);
    }
  }
  // A paragraph/cell replacement can delete or move note markers. Collect only
  // notes owned by the bound base; never prune unrelated imported orphan stories.
  at.operation = undefined;
  for (const note of carry.projection.nativeBinding.wordNotes ?? []) {
    const owned = carry.projection.blocks.some((block) => [...(block.inlineContent ?? []), ...(block.richRows ?? []).flat(2)].some((item) => item.kind === "noteRef" && item.noteType === note.type && item.noteId === note.id));
    if (!owned) continue;
    const refs = noteReferences(document, note.type, note.id);
    if (refs.length > 1) throw new DocxLensError("DOCX_IDENTITY_AMBIGUOUS", "A Word note can own only one reference.");
    if (!refs.length && await nativeNote(document, note.type, note.id)) await removeNativeNote(document, note.type, note.id);
  }
  for (const type of ["footnote", "endnote"] as const) {
    const ids = wordElements(document.body()).filter((element) => element.localName === `${type}Reference`).map((element) => wordAttr(element, "id"));
    if (new Set(ids).size !== ids.length) throw new DocxLensError("DOCX_IDENTITY_AMBIGUOUS", "A Word note can own only one reference.");
  }
  for (const comment of carry.projection.nativeBinding.wordComments ?? []) {
    const owned = carry.projection.blocks.some((block) => block.inlineContent?.some((item) => item.kind === "commentBoundary" && item.commentId === comment.id));
    const remains = wordElements(document.body()).some((element) => element.localName === "commentRangeStart" && wordAttr(element, "id") === comment.id);
    if (owned && !remains && originalCommentShapes.get(comment.id)?.startsWith("commentRangeStart,") && await nativeComment(document, comment.id)) await deleteNativeComment(document, comment.id);
  }
  const comments = wordElements(document.body()).filter((node) => ["commentRangeStart", "commentRangeEnd", "commentReference"].includes(node.localName));
  for (const id of new Set(comments.map((node) => wordAttr(node, "id")))) {
    const nodes = comments.filter((node) => wordAttr(node, "id") === id);
    if (!id || !await nativeComment(document, id)) continue; // Existing unbound markup stays regional carry.
    if (nodes.map((node) => node.localName).join(",") === originalCommentShapes.get(id)) continue;
    if (["commentRangeStart", "commentRangeEnd", "commentReference"].some((name) => nodes.filter((node) => node.localName === name).length !== 1) || nodes[0]?.localName !== "commentRangeStart" || nodes[1]?.localName !== "commentRangeEnd")
      throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "A native comment anchor was split or removed. Reload the paragraph and delete the whole comment or select its range again.");
  }
  const currentShapeOf = originalCommentShapes.size ? commentMarkerShapes() : () => "";
  for (const [id, shape] of originalCommentShapes) if (shape !== "commentRangeStart,commentRangeEnd,commentReference" && currentShapeOf(id) !== shape) throw new DocxLensError("DOCX_REGION_READ_ONLY", "This native comment uses a point or complex anchor. Keep its markers unchanged and edit this annotation in Word.");
  // A removed citation's source mapping is cleared; only a document that had
  // mapped citations needs the read-back that finds which ones remain.
  const mappedCitations = carry.projection.blocks.flatMap((block) =>
    (block.inlineContent ?? []).flatMap((item) => (item.kind === "citation" && item.sourceRef ? [item] : [])));
  if (mappedCitations.length) {
    const retainedCitationIds = new Set((await projectDocument(document, carry.profile, identity.identityStable)).projection.blocks.flatMap((block) => block.inlineContent?.flatMap((item) => item.kind === "citation" ? [item.citationId] : []) ?? []));
    for (const item of mappedCitations) if (!retainedCitationIds.has(item.citationId)) await writeCitationMapping(document, { ...item, sourceRef: undefined });
  }
  // A heading goes by its Word region and by any id this save inserted or renamed it from.
  const askedAs = new Map<string, string[]>();
  for (const map of [born, aliases])
    for (const [asked, regionId] of map) askedAs.set(regionId, [...(askedAs.get(regionId) ?? []), asked]);
  const regionOf = new Map(nativeRegions(document).flatMap((region) => (region.paragraph ? [[region.paragraph.element, region.id] as const] : [])));
  markCrossReferenceTargets(document, (paragraph) => {
    const regionId = regionOf.get(paragraph);
    return regionId ? [regionId, ...(askedAs.get(regionId) ?? [])] : [];
  });
  declareWordml2010(document);
  return document.save();
}

/**
 * Gives each heading a Spectra cross-reference points at its Word bookmark.
 * The link names the bookmark after the heading's block, which is the id the
 * editor knew it by; `blockIdsOf` says which ids a paragraph went by.
 */
export function markCrossReferenceTargets(document: Document, blockIdsOf: (paragraph: XmlElement) => readonly string[]) {
  const body = document.body();
  const nodes = descendants(body);
  const wanted = new Set(
    nodes
      .filter((node) => node.namespaceUri() === WML_NAMESPACE && node.localName === "hyperlink")
      .map((node) => node.getAttributeNs(WML_NAMESPACE, "anchor") ?? "")
      .filter(isCrossReferenceAnchor),
  );
  if (!wanted.size) return;
  const bookmarks = nodes.filter((node) => node.namespaceUri() === WML_NAMESPACE && node.localName === "bookmarkStart");
  for (const bookmark of bookmarks) wanted.delete(bookmark.getAttributeNs(WML_NAMESPACE, "name") ?? "");
  if (!wanted.size) return;
  let nextId = Math.max(-1, ...bookmarks.map((bookmark) => Number(bookmark.getAttributeNs(WML_NAMESPACE, "id")) || 0)) + 1;
  for (const paragraph of nodes) {
    if (!wanted.size) return;
    if (paragraph.namespaceUri() !== WML_NAMESPACE || paragraph.localName !== "p") continue;
    const name = blockIdsOf(paragraph).map(crossReferenceAnchor).find((candidate) => wanted.has(candidate));
    if (!name) continue;
    wanted.delete(name);
    const start = new XmlElement("bookmarkStart", "w");
    start.setAttribute("w:id", String(nextId));
    start.setAttribute("w:name", name);
    const end = new XmlElement("bookmarkEnd", "w");
    end.setAttribute("w:id", String(nextId));
    nextId += 1;
    const properties = paragraph.find(WML_NAMESPACE, "pPr");
    const first = paragraph.elements().find((child) => child !== properties) ?? null;
    paragraph.insertBefore(start, first);
    paragraph.appendChild(end);
    document._markMainDirty();
  }
}

export const docxLens: SpectraLens<DocxProjection, DocxSemanticDelta> = {
  format: "docx",

  async open(payload, profile = "strict-native"): Promise<LensOpenResult<DocxProjection>> {
    let document: Document;
    let safePayload: Uint8Array;
    try {
      safePayload = await prepareBoundedArchiveBytes(payload, OFFICE_ARCHIVE_LIMITS);
      document = await Document.open(safePayload);
    } catch (error) {
      if (bytesLookEncrypted(payload))
        throw new DocxLensError(
          "DOCX_PASSWORD_PROTECTED",
          "This Word file is password-protected. Spectra kept it unchanged and opened it as a file instead.",
        );
      throw new DocxLensError(
        "DOCX_CORRUPT",
        `This Word package is incomplete or corrupt. Spectra kept it unchanged and did not attempt a conversion.${error instanceof Error ? ` (${error.message})` : ""}`,
      );
    }
    const identity = ensureStableRegionIds(document);
    const read = await projectDocument(document, profile, identity.identityStable);
    rememberRead(safePayload, profile, read);
    const { projection, fidelityMap } = read;
    const basePayloadHash = await sha256Payload(payload);
    return {
      projection,
      fidelityMap,
      preservedCarry: {
        version: 1,
        format: document.office.format.extension,
        profile,
        basePayloadHash,
        payload,
        safePayload,
        projection,
      },
      capabilities: this.capabilities(profile, fidelityMap),
    };
  },

  async mutate(carry, delta, options) {
    return applyDelta(carry, delta, options as DocxWriteOptions | undefined);
  },

  async materialize({ projection, carry, options }) {
    const operations = docxOperationsBetween(carry.projection, projection);
    if (!operations.length) return carry.payload;
    return applyDelta(carry, { kind: "ai-edit", operations }, options as DocxWriteOptions | undefined);
  },

  async diffExternal(payloadA, payloadB): Promise<LensExternalDiff> {
    const [before, after, packageComparison] = await Promise.all([
      this.open(payloadA),
      this.open(payloadB),
      comparePackages(payloadA, payloadB),
    ]);
    const prior = new Map(before.projection.blocks.map((block) => [block.id, block]));
    const changes: LensExternalDiff["changes"] = [];
    for (const block of after.projection.blocks) {
      const previous = prior.get(block.id);
      prior.delete(block.id);
      if (!previous)
        changes.push({ regionId: block.id, kind: "insert", after: block });
      else if (JSON.stringify(previous) !== JSON.stringify(block))
        changes.push({
          regionId: block.id,
          kind: "update",
          before: previous,
          after: block,
        });
    }
    for (const block of prior.values())
      changes.push({ regionId: block.id, kind: "delete", before: block });
    const changedParts = packageComparison.parts
      .filter((part) => part.verdict !== "identical")
      .map((part) => `/${part.name}`);
    const modeledParts = new Set(["/word/document.xml"]);
    const preservedPartChanges = changedParts.filter(
      (part) => !modeledParts.has(part),
    );
    for (const partName of preservedPartChanges)
      changes.push({
        regionId: `docx:part:${partName}`,
        kind: "preserved-part-replaced",
        partName,
      });
    return { changes, changedParts, preservedPartChanges };
  },

  capabilities(profile, fidelityMap): LensCapabilitySet {
    const has = (feature: string) =>
      fidelityMap.entries.some((entry) => entry.feature === feature);
    const strict = profile === "strict-native";
    const unavailable = (id: string, reason: string) => ({
      id,
      available: false,
      reason,
    });
    return {
      profile,
      human: [
        { id: "edit-safe-paragraph", available: true },
        { id: "edit-safe-table-cell", available: true },
        { id: "insert-paragraph", available: true },
        ...["insert-note", "edit-note", "move-note", "delete-note", "insert-word-citation", "edit-word-citation", "remove-word-citation", "regenerate-word-bibliography", "add-word-comment", "edit-word-comment", "delete-word-comment", "track-text", "review-revision"].map((id) => ({ id, available: true })),
        has("trackedChanges")
          ? unavailable(
              "accept-revisions",
              "Review supported text revisions individually. Whole-document review is unavailable because structural and unmodeled formatting revisions remain in Word.",
            )
          : { id: "accept-revisions", available: false, reason: "No Word revisions are present." },
        has("field")
          ? unavailable(
              "update-field",
              "Update this field in Word; Spectra keeps the field code intact.",
            )
          : { id: "update-field", available: false, reason: "No Word fields are present." },
        strict
          ? unavailable(
              "insert-live-embed",
              "Live embeds cannot be represented in a strict native Word file.",
            )
          : { id: "insert-live-embed", available: true },
      ],
      aiOperations: [
        "replace_paragraph",
        "insert_paragraph",
        "edit_table_cell",
        "apply_paragraph_style",
        "format_runs",
        "format_paragraph",
        "insert-note", "edit-note", "move-note", "delete-note",
        "insert-word-citation", "edit-word-citation", "remove-word-citation", "regenerate-word-bibliography",
        "add-word-comment", "edit-word-comment", "delete-word-comment", "track-text", "review-revision",
      ],
    };
  },
};
