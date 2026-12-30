import type { QuizQuestion } from "../components/artifact-content-model";
import { quizQuestions } from "../components/artifact-studio";
import { assetReader, base64Of, pictureExtension } from "../files/asset-files";
import { embedHtml, embedPictures, onlyWords } from "../files/embed-pictures";
import type { LoadedWork } from "../files/paper-load";
import { jumbled } from "../files/paper-quiz";
import { plainWords } from "../files/equation-text";
import { escapeHtml, plainHtml, type HtmlWriter } from "../files/plain-html";
import { plainTextFromStored } from "../rich-content/adapters";
import { quizCsv, quizJson } from "./interchange";
import { rightAnswers } from "./right-answers";

/*
 * Quizzes for other tools: Moodle's question bank, QTI for the rest of the
 * school systems, Kahoot's own sheet, and rows or data for anything else.
 */

const asked = (loaded: LoadedWork) => {
  const questions = quizQuestions(loaded.content);
  if (!questions.length) throw new Error("There are no questions in this quiz yet.");
  return questions.map((question) => (question.type === "true_false" && !question.options.length ? { ...question, options: ["True", "False"], optionIds: ["true", "false"] } : question));
};
const text = (value: string) => plainTextFromStored(value).replace(/\s+/g, " ").trim();
const pairsOf = (question: QuizQuestion) => (question.matchingPairs ?? []).filter((pair) => pair.left.trim() && pair.right?.trim()) as Array<{ id: string; left: string; right: string }>;

export function quizRows(work: LoadedWork) {
  const loaded = onlyWords(work, "rows hold only words");
  const questions = asked(loaded);
  for (const question of questions) if (question.media) loaded.notes.add("a picture", "pictures", "left out, as rows hold only words", question.id);
  return quizCsv(questions);
}

export function quizData(work: LoadedWork) {
  const loaded = onlyWords(work, "this file holds only words");
  return quizJson({ questions: asked(loaded), settings: (loaded.content as { settings?: Record<string, unknown> }).settings });
}

/* ------------------------------------------------------------------ Moodle */

const MOODLE: HtmlWriter = { math: (latex, block) => (block ? `\\[${escapeHtml(latex)}\\]` : `\\(${escapeHtml(latex)}\\)`) };
const cdata = (value: string) => `<![CDATA[${value.replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
const held = (tag: string, html: string, inside = "") => `<${tag} format="html"><text>${cdata(html)}</text>${inside}</${tag}>`;

export async function moodleXml(loaded: LoadedWork): Promise<string> {
  const asset = assetReader(loaded.notes);
  const embeds = await embedPictures(loaded);
  // Moodle keeps a text's pictures beside that text: `files` takes those these words show.
  const html = (value: string | undefined, files?: string[]) => (value?.trim() ? plainHtml(value, { ...MOODLE, embed: (embedId) => embedHtml(embeds.get(embedId) ?? [], (picture) => {
    files?.push(`<file name="${picture.name}" path="/" encoding="base64">${base64Of(picture.bytes)}</file>`);
    return `@@PLUGINFILE@@/${picture.name}`;
  }) }) : "");
  const answer = (fraction: number, value: string, more = "") => `<answer fraction="${Math.round(fraction * 1e5) / 1e5}" format="html"><text>${cdata(value)}</text>${more}</answer>`;
  const made: string[] = [];
  for (const [index, question] of asked(loaded).entries()) {
    const beside: string[] = [], besideWhy: string[] = [];
    let prompt = html(question.prompt, beside);
    if (question.media?.mediaType.startsWith("image/")) {
      const picture = await asset(question.media.assetId);
      if (picture) {
        const name = `picture-${index + 1}.${pictureExtension(picture.mediaType)}`;
        prompt += `<p><img src="@@PLUGINFILE@@/${name}" alt="${escapeHtml(question.media.altText || question.media.name)}"></p>`;
        beside.push(`<file name="${name}" path="/" encoding="base64">${base64Of(picture.bytes)}</file>`);
      }
    }
    const why = html(question.explanation || question.feedback, besideWhy);
    const right = rightAnswers(question);
    const common = `<name><text>${cdata(text(question.prompt).slice(0, 120) || `Question ${index + 1}`)}</text></name>${held("questiontext", prompt, beside.join(""))}${held("generalfeedback", why, besideWhy.join(""))}<defaultgrade>${question.points ?? 1}</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>`;
    const choices = (single: boolean) => {
      const share = 1 / Math.max(1, right.length);
      return `<single>${single}</single><shuffleanswers>true</shuffleanswers><answernumbering>ABCD</answernumbering>${question.options.map((option) => answer(right.includes(option) ? 100 * share : single ? 0 : -100 * share, html(option))).join("")}`;
    };
    const plain = (fraction: number, value: string, more = "") => `<answer fraction="${fraction}" format="plain_text"><text>${cdata(text(value))}</text>${more}</answer>`;
    const type =
      question.type === "multiple_choice" ? ["multichoice", choices(true)]
      : question.type === "select_all" ? ["multichoice", choices(false)]
      : question.type === "true_false" ? ["truefalse", ["true", "false"].map((value) => `<answer fraction="${(right[0] ?? "").trim().toLowerCase() === value ? 100 : 0}" format="moodle_auto_format"><text>${value}</text></answer>`).join("")]
      : question.type === "numeric" ? ["numerical", right.map((value) => plain(100, value.replace(",", "."), `<tolerance>${question.numericTolerance ?? 0}</tolerance>`)).join("")]
      : question.type === "matching" ? ["matching", `<shuffleanswers>true</shuffleanswers>${pairsOf(question).map((pair) => `<subquestion format="html"><text>${cdata(html(pair.left))}</text><answer><text>${cdata(text(pair.right))}</text></answer></subquestion>`).join("")}`]
      : question.type === "ordering" ? ["ordering", `<layouttype>VERTICAL</layouttype><selecttype>ALL</selecttype><selectcount>0</selectcount><gradingtype>ABSOLUTE_POSITION</gradingtype><showgrading>SHOW</showgrading><numberingstyle>none</numberingstyle>${(right.length ? right : question.options).map((step, order) => answer(order + 1, html(step))).join("")}`]
      : question.type === "long_response" ? ["essay", `<responseformat>editor</responseformat><responserequired>1</responserequired><responsefieldlines>15</responsefieldlines><attachments>0</attachments>${held("graderinfo", html(question.rubric))}${held("responsetemplate", "")}`]
      : ["shortanswer", `<usecase>0</usecase>${right.map((value) => plain(100, value)).join("")}`];
    if (question.type === "ordering") loaded.notes.say("Questions that ask for an order need Moodle 4.4 or later.");
    made.push(`<question type="${type[0]}">${common}${type[1]}${(question.tags ?? []).length ? `<tags>${question.tags!.map((tag) => `<tag><text>${cdata(tag)}</text></tag>`).join("")}</tags>` : ""}</question>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<quiz>\n<question type="category"><category><text>${cdata(`$course$/top/${loaded.title.replaceAll("/", "//")}`)}</text></category></question>\n${made.join("\n")}\n</quiz>`;
}

/* --------------------------------------------------------------------- QTI */

/** HTML as well-formed XML, in the tags a QTI item may hold. */
function xhtml(html: string) {
  const page = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  for (const mark of page.querySelectorAll("u, s")) {
    const span = page.createElement("span");
    span.append(...mark.childNodes);
    mark.replaceWith(span);
  }
  const root = page.body.firstElementChild!;
  const serializer = new XMLSerializer();
  return [...root.childNodes].map((node) => serializer.serializeToString(node)).join("").replaceAll(' xmlns="http://www.w3.org/1999/xhtml"', "");
}

export async function qtiFile(loaded: LoadedWork): Promise<Uint8Array> {
  const [{ strToU8, zipSync }, { default: katex }] = await Promise.all([import("fflate"), import("katex")]);
  const asset = assetReader(loaded.notes);
  // School tools read equations as MathML.
  const writer: HtmlWriter = { math: (latex, block) => /<math[\s\S]*<\/math>/.exec(katex.renderToString(latex, { output: "mathml", displayMode: block, throwOnError: false }))?.[0] ?? escapeHtml(latex) };
  const embeds = await embedPictures(loaded);
  const files: Record<string, Uint8Array> = {};
  const rich = (value: string | undefined, used?: string[]) => (value?.trim() ? xhtml(plainHtml(value, { ...writer, embed: (embedId) => embedHtml(embeds.get(embedId) ?? [], (picture) => {
    const path = `images/${picture.name}`;
    files[path] = picture.bytes;
    if (used && !used.includes(path)) used.push(path);
    return `../${path}`;
  }) })) : "");
  const resources: string[] = [];
  const quoted = (value: string) => escapeHtml(value).replace(/[\u0000-\u001f]/g, " ");
  for (const [index, question] of asked(loaded).entries()) {
    const number = index + 1, right = rightAnswers(question), points = question.points ?? 1;
    let picture = "";
    const used: string[] = [];
    if (question.media?.mediaType.startsWith("image/")) {
      const found = await asset(question.media.assetId);
      if (found) {
        const path = `images/picture-${number}.${pictureExtension(found.mediaType)}`;
        files[path] = found.bytes;
        used.push(path);
        picture = `<p><img src="../${path}" alt="${quoted(question.media.altText || question.media.name)}"/></p>`;
      }
    }
    const id = (at: number) => `A${at + 1}`;
    const response = (cardinality: string, baseType: string, values: string[], mapping = "") => `<responseDeclaration identifier="RESPONSE" cardinality="${cardinality}" baseType="${baseType}">${values.length ? `<correctResponse>${values.map((value) => `<value>${quoted(value)}</value>`).join("")}</correctResponse>` : ""}${mapping}</responseDeclaration>`;
    let declared = "", interaction = "", marked = true;
    if (["multiple_choice", "true_false", "select_all"].includes(question.type)) {
      const many = question.type === "select_all";
      declared = response(many ? "multiple" : "single", "identifier", question.options.flatMap((option, at) => (right.includes(option) ? [id(at)] : [])));
      interaction = `<choiceInteraction responseIdentifier="RESPONSE" shuffle="${question.type !== "true_false"}" maxChoices="${many ? 0 : 1}">${question.options.map((option, at) => `<simpleChoice identifier="${id(at)}">${rich(option)}</simpleChoice>`).join("")}</choiceInteraction>`;
    } else if (question.type === "ordering") {
      const steps = right.length ? right : question.options;
      declared = response("ordered", "identifier", steps.map((_, at) => id(at)));
      interaction = `<orderInteraction responseIdentifier="RESPONSE" shuffle="true">${jumbled(steps.map((step, at) => ({ step, at })), question.id).map(({ step, at }) => `<simpleChoice identifier="${id(at)}">${rich(step)}</simpleChoice>`).join("")}</orderInteraction>`;
    } else if (question.type === "matching") {
      const pairs = pairsOf(question);
      declared = response("multiple", "directedPair", pairs.map((_, at) => `L${at + 1} R${at + 1}`));
      const set = (side: "L" | "R", values: Array<{ value: string; at: number }>) => `<simpleMatchSet>${values.map(({ value, at }) => `<simpleAssociableChoice identifier="${side}${at + 1}" matchMax="1">${rich(value)}</simpleAssociableChoice>`).join("")}</simpleMatchSet>`;
      interaction = `<matchInteraction responseIdentifier="RESPONSE" shuffle="true" maxAssociations="${pairs.length}">${set("L", pairs.map((pair, at) => ({ value: pair.left, at })))}${set("R", jumbled(pairs.map((pair, at) => ({ value: pair.right, at })), question.id))}</matchInteraction>`;
    } else if (question.type === "long_response") {
      marked = false;
      declared = response("single", "string", []);
      interaction = `<extendedTextInteraction responseIdentifier="RESPONSE" expectedLines="12"/>`;
      if (question.rubric) interaction = `<rubricBlock view="scorer">${rich(question.rubric) || "<p/>"}</rubricBlock>${interaction}`;
    } else {
      const number_ = question.type === "numeric";
      declared = response("single", number_ ? "float" : "string", right.slice(0, 1).map((value) => (number_ ? value.replace(",", ".") : text(value))), number_ || right.length < 2 ? "" : `<mapping defaultValue="0">${right.map((value) => `<mapEntry mapKey="${quoted(text(value))}" mappedValue="${points}" caseSensitive="false"/>`).join("")}</mapping>`);
      interaction = `<p><textEntryInteraction responseIdentifier="RESPONSE" expectedLength="20"/></p>`;
    }
    const tolerance = question.numericTolerance ?? 0;
    const correct = question.type === "numeric"
      ? `<equal toleranceMode="${tolerance ? "absolute" : "exact"}"${tolerance ? ` tolerance="${tolerance} ${tolerance}"` : ""}><variable identifier="RESPONSE"/><correct identifier="RESPONSE"/></equal>`
      : `<match><variable identifier="RESPONSE"/><correct identifier="RESPONSE"/></match>`;
    const processing = !marked ? "" : declared.includes("<mapping") ? `<responseProcessing><setOutcomeValue identifier="SCORE"><mapResponse identifier="RESPONSE"/></setOutcomeValue></responseProcessing>`
      : `<responseProcessing><responseCondition><responseIf>${correct}<setOutcomeValue identifier="SCORE"><baseValue baseType="float">${points}</baseValue></setOutcomeValue></responseIf><responseElse><setOutcomeValue identifier="SCORE"><baseValue baseType="float">0</baseValue></setOutcomeValue></responseElse></responseCondition></responseProcessing>`;
    const why = rich(question.explanation || question.feedback, used);
    const prompt = rich(question.prompt, used);
    const path = `items/question-${number}.xml`;
    files[path] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<assessmentItem xmlns="http://www.imsglobal.org/xsd/imsqti_v2p1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.imsglobal.org/xsd/imsqti_v2p1 http://www.imsglobal.org/xsd/qti/qtiv2p1/imsqti_v2p1.xsd" identifier="question-${number}" title="${quoted(text(question.prompt).slice(0, 120) || `Question ${number}`)}" adaptive="false" timeDependent="false">
${declared}
<outcomeDeclaration identifier="SCORE" cardinality="single" baseType="float"><defaultValue><value>0</value></defaultValue></outcomeDeclaration>
<outcomeDeclaration identifier="MAXSCORE" cardinality="single" baseType="float"><defaultValue><value>${points}</value></defaultValue></outcomeDeclaration>${why ? `\n<outcomeDeclaration identifier="FEEDBACK" cardinality="single" baseType="identifier"><defaultValue><value>WHY</value></defaultValue></outcomeDeclaration>` : ""}
<itemBody><div>${/^<(?:p|h\d|ul|ol|pre|table|blockquote|div)\b/.test(prompt) ? prompt : `<p>${prompt}</p>`}${picture}</div>${interaction}</itemBody>
${processing}${why ? `\n<modalFeedback outcomeIdentifier="FEEDBACK" identifier="WHY" showHide="show">${why}</modalFeedback>` : ""}
</assessmentItem>`);
    resources.push(`<resource identifier="r${number}" type="imsqti_item_xmlv2p1" href="${path}">${[path, ...used].map((href) => `<file href="${href}"/>`).join("")}</resource>`);
  }
  const items = resources.map((_, index) => `<assessmentItemRef identifier="i${index + 1}" href="items/question-${index + 1}.xml"/>`);
  files["test.xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<assessmentTest xmlns="http://www.imsglobal.org/xsd/imsqti_v2p1" identifier="spectra-quiz" title="${quoted(loaded.title)}"><testPart identifier="part" navigationMode="nonlinear" submissionMode="simultaneous"><assessmentSection identifier="section" title="${quoted(loaded.title)}" visible="true">${items.join("")}</assessmentSection></testPart></assessmentTest>`);
  files["imsmanifest.xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<manifest xmlns="http://www.imsglobal.org/xsd/imscp_v1p1" identifier="spectra-quiz"><metadata><schema>QTIv2.1 Package</schema><schemaversion>1.0.0</schemaversion></metadata><organizations/><resources><resource identifier="test" type="imsqti_test_xmlv2p1" href="test.xml"><file href="test.xml"/>${resources.map((_, index) => `<dependency identifierref="r${index + 1}"/>`).join("")}</resource>${resources.join("")}</resources></manifest>`);
  return zipSync(files, { level: 6 });
}

/* ------------------------------------------------------------------ Kahoot */

const KAHOOT_SECONDS = [5, 10, 20, 30, 60, 90, 120, 240];

/** Kahoot's import sheet: a question, up to four answers, its time and the right ones by number. */
export async function kahootFile(work: LoadedWork): Promise<Uint8Array> {
  const loaded = onlyWords(work, "Kahoot's sheet takes only words");
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Kahoot! Quiz Template");
  sheet.getCell("B2").value = "Quiz template";
  sheet.getCell("B2").font = { bold: true, size: 14 };
  sheet.getCell("B3").value = "Add questions, at least two answer alternatives, time limit and choose correct answers (at least one).";
  sheet.getRow(8).values = ["", "Question - max 120 characters", "Answer 1 - max 75 characters", "Answer 2 - max 75 characters", "Answer 3 - max 75 characters", "Answer 4 - max 75 characters", "Time limit (sec) – 5, 10, 20, 30, 60, 90, 120, or 240 secs", "Correct answer(s) - choose at least one"];
  sheet.getRow(8).font = { bold: true };
  [5, 60, 30, 30, 30, 30, 24, 24].forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  const cut = (value: string, most: number, id: string) => {
    const words = plainWords(value).replace(/\s+/g, " ").trim();
    if (words.length <= most) return words;
    loaded.notes.add("a text", "texts", "shortened to the length Kahoot takes", `${id}:${words}`);
    return `${words.slice(0, most - 1).trimEnd()}…`;
  };
  let row = 8;
  for (const question of asked(loaded)) {
    if (!["multiple_choice", "true_false", "select_all"].includes(question.type) || question.options.length < 2) {
      loaded.notes.add("a question", "questions", "left out, as Kahoot's sheet takes only questions with answers to choose from", question.id);
      continue;
    }
    if (question.media) loaded.notes.add("a picture", "pictures", "left out, as Kahoot's sheet takes only words", question.id);
    const right = rightAnswers(question);
    let options = question.options;
    if (options.length > 4) {
      loaded.notes.add("a question", "questions", "cut to four answers, the most Kahoot takes", question.id);
      const kept = new Set([...options.filter((option) => right.includes(option)), ...options.filter((option) => !right.includes(option))].slice(0, 4));
      options = options.filter((option) => kept.has(option));
    }
    const wanted = question.timeLimitSeconds ?? 30;
    const seconds = KAHOOT_SECONDS.find((allowed) => allowed >= wanted) ?? 240;
    row += 1;
    sheet.getRow(row).values = [row - 8, cut(question.prompt, 120, question.id), ...Array.from({ length: 4 }, (_, at) => (options[at] ? cut(options[at]!, 75, question.id) : "")), seconds, options.flatMap((option, at) => (right.includes(option) ? [at + 1] : [])).join(",")];
  }
  if (row === 8) throw new Error("Kahoot takes only questions with answers to choose from, and this quiz has none. Export it as a PDF or for Moodle instead.");
  return new Uint8Array(await book.xlsx.writeBuffer() as ArrayBuffer);
}
