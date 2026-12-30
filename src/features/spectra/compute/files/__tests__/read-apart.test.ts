import { deflateSync } from "node:zlib";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { runApart } from "@/lib/apart";
import { prepareAttachments } from "../attachment-preprocessor";
import { readApart } from "../read-apart";
import { readFile } from "../read-file";

/** A PDF of one page whose drawing is `content`, deflated. */
function pdf(content: Buffer) {
  const stream = deflateSync(content, { level: 9 });
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const at: number[] = [];
  const add = (body: Buffer | string) => {
    at.push(parts.reduce((sum, part) => sum + part.length, 0));
    parts.push(Buffer.from(`${at.length} 0 obj\n`), Buffer.from(body), Buffer.from("\nendobj\n"));
  };
  add("<</Type/Catalog/Pages 2 0 R>>");
  add("<</Type/Pages/Count 1/Kids[3 0 R]>>");
  add("<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>");
  add(Buffer.concat([Buffer.from(`<</Filter/FlateDecode/Length ${stream.length}>>stream\n`), stream, Buffer.from("\nendstream")]));
  add("<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>");
  const start = parts.reduce((sum, part) => sum + part.length, 0);
  parts.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${at.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`));
  return new Uint8Array(Buffer.concat(parts));
}

const slide = (words: string) => `<p:sld xmlns:a="a" xmlns:p="p"><a:t>${words}</a:t></p:sld>`;
const deck = () => zipSync({ "ppt/slides/slide1.xml": strToU8(slide("Yeast &amp; heat")), "ppt/notesSlides/notesSlide1.xml": strToU8(slide("Say it slowly")) });
const asData = (type: string, bytes: Uint8Array) => `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;

describe("files read in a process of their own", () => {
  it("reads the same words there as on a person's device", async () => {
    const page = pdf(Buffer.from("BT /F 12 Tf 20 100 Td (Hello from page one) Tj ET"));
    for (const [kind, bytes] of [["pdf", page], ["pptx", deck()]] as const) {
      const apart = await readApart(kind, bytes, 60_000);
      expect(apart).toEqual(await readFile(kind, new Uint8Array(bytes), 60_000));
      expect(apart.total).toBe(apart.text.length);
    }
    expect((await readApart("pdf", page, 60_000)).text).toBe("Page 1\nHello from page one");
    expect((await readApart("pptx", deck(), 60_000)).text).toBe("Slide 1\nYeast & heat\n\nSpeaker notes 1\nSay it slowly");
  }, 40_000);

  it("ends a small PDF that opens to a gigabyte, and this process stays small", async () => {
    const bomb = pdf(Buffer.alloc(900_000_000, 32));
    expect(bomb.length).toBeLessThan(2_000_000);
    const before = process.memoryUsage().rss;
    await expect(readApart("pdf", bomb, 60_000)).rejects.toThrow("There is too much in this file");
    expect(process.memoryUsage().rss - before).toBeLessThan(200_000_000);
  }, 50_000);

  it("gives that process no secret, no disk and no other program", async () => {
    process.env.SPECTRA_MADE_UP_SECRET = "made-up";
    const code = `exports.work = async () => {
      const tried = {};
      tried.secret = process.env.SPECTRA_MADE_UP_SECRET ?? "none";
      try { require("fs").readFileSync(${JSON.stringify(`${process.cwd()}/package.json`)}); tried.disk = "read"; } catch (error) { tried.disk = error.code; }
      try { require("child_process").spawnSync("node"); tried.program = "ran"; } catch (error) { tried.program = error.code; }
      return JSON.stringify(tried);
    };`;
    const answer = JSON.parse(String(await runApart({ code, about: null, bytes: new Uint8Array(), limits: { within: 10_000, memory: 300 } })));
    delete process.env.SPECTRA_MADE_UP_SECRET;
    expect(answer).toEqual({ secret: "none", disk: "ERR_ACCESS_DENIED", program: "ERR_ACCESS_DENIED" });
  });

  it("ends work that never does", async () => {
    await expect(runApart({ code: "exports.work = () => { for (;;); };", about: null, bytes: new Uint8Array(), limits: { within: 600, memory: 300 } })).rejects.toThrow("too long");
  });
});

describe("words that came with a file", () => {
  const type = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  const sent = { name: "a.pptx", mimeType: type, handling: "pptx" as const, size: 10, data: asData(type, strToU8("not opened here")) };

  it("are used, so the server doesn't open the file", async () => {
    const [read] = await prepareAttachments([{ ...sent, words: { text: "Slide 1\nFrom the device", total: 23 } }]);
    expect(read).toMatchObject({ extractedText: "Slide 1\nFrom the device" });
    expect(read!.warnings).toEqual([]);
  });

  it("are cut to what a message carries, and say so", async () => {
    const [read] = await prepareAttachments([{ ...sent, words: { text: "x".repeat(90_000), total: 90_000 } }]);
    expect(read!.extractedText).toHaveLength(60_000);
    expect(read!.warnings?.[0]?.code).toBe("extraction_truncated");
  });

  it("don't do for reading all of it when they are only its beginning", async () => {
    const whole = { ...sent, data: asData(type, deck()), words: { text: "Slide 1" } };
    const [read] = await prepareAttachments([whole], { whole: true });
    expect(read!.extractedText).toContain("Say it slowly");
  }, 20_000);
});
