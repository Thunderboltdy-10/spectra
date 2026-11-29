import { vi } from "vitest";

/*
 * A small stand-in for pdf.js in jsdom: a document of pages with words, a
 * drawing that finishes at once, and a text layer that lays one span per piece
 * of text, the way pdf.js's does.
 */

export function fakePdfjs(pages: string[][]) {
  const page = (words: string[]) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale, scale, rotation: 0, rawDims: { pageWidth: 600, pageHeight: 800 } }),
    render: () => ({ promise: Promise.resolve(), cancel: () => undefined }),
    getTextContent: async () => ({ items: words.map((str) => ({ str, hasEOL: false })) }),
  });
  const getDocument = vi.fn(() => ({
    onPassword: undefined as undefined | (() => void),
    promise: Promise.resolve({ numPages: pages.length, getPage: async (number: number) => page(pages[number - 1] ?? []) }),
    destroy: async () => undefined,
  }));
  class TextLayer {
    textDivs: HTMLElement[] = [];
    constructor(private readonly options: { textContentSource: { items: Array<{ str: string }> }; container: HTMLElement }) {}
    async render() {
      for (const item of this.options.textContentSource.items) {
        const span = document.createElement("span");
        span.textContent = item.str;
        this.options.container.append(span);
        this.textDivs.push(span);
      }
    }
    cancel() {}
  }
  return { getDocument, TextLayer, version: "test" };
}

/** What jsdom lacks for the viewers: observers (sizing the view at `size`) and a canvas that can be drawn on. */
export function stubViewerBrowser(size = { width: 648, height: 800 }) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: (entries: Array<{ contentRect: typeof size }>) => void) {}
      observe() {
        this.callback([{ contentRect: size }]);
      }
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage: () => undefined })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
}
