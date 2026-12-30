import { expect, it } from "vitest";
import { prepareAttachments } from "../attachment-preprocessor";

/** A few KB that say they are a million empty pages. */
function endlessPdf() {
  const pages = (first: number, count: number) => `<</Type/Pages/Count ${count}/Kids[${`${first} 0 R `.repeat(1000)}]>>`;
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", pages(3, 1_000_000), pages(4, 1_000), "<</Type/Page/Parent 3 0 R/MediaBox[0 0 9 9]/Resources<<>>>>"];
  let text = "%PDF-1.4\n";
  const at = objects.map((object, index) => {
    const start = text.length;
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return start;
  });
  const table = at.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("");
  return `${text}xref\n0 5\n0000000000 65535 f \n${table}trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n${text.length}\n%%EOF`;
}

it("stops reading a PDF that says it has a million empty pages", async () => {
  const started = performance.now();
  const data = `data:application/pdf;base64,${Buffer.from(endlessPdf()).toString("base64")}`;
  const [read] = await prepareAttachments([{ name: "endless.pdf", mimeType: "application/pdf", handling: "pdf", size: 12_000, data }]);
  expect(read!.pageCount).toBe(1_000_000);
  expect(performance.now() - started).toBeLessThan(12_000);
}, 40_000);
