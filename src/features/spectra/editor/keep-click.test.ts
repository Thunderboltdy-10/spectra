import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { beforeIncoming, readyForIncoming } from "../collaboration/before-incoming";
import { KeepClick } from "./keep-click";

/** Mounts the extension's plugin on a stand-in for the page's editor. */
function mount(document: Y.Doc, view: object) {
  const plugins = KeepClick.config.addProseMirrorPlugins!.call({ options: { document } } as never);
  return plugins[0]!.spec.view!(view as never);
}

describe("a click just before a collaborator's change", () => {
  it("is read first, only in that document, and not after the editor closes", () => {
    const document = new Y.Doc();
    const domObserver = { forceFlush: vi.fn(), flush: vi.fn() };
    const mounted = mount(document, { isDestroyed: false, hasFocus: () => true, domObserver });
    readyForIncoming(new Y.Doc());
    expect(domObserver.flush).not.toHaveBeenCalled();
    readyForIncoming(document);
    expect(domObserver.forceFlush).toHaveBeenCalledOnce();
    expect(domObserver.flush).toHaveBeenCalledOnce();
    mounted.destroy!();
    readyForIncoming(document);
    expect(domObserver.flush).toHaveBeenCalledOnce();
  });

  it("leaves an editor nobody is in alone", () => {
    const document = new Y.Doc();
    const domObserver = { forceFlush: vi.fn(), flush: vi.fn() };
    mount(document, { isDestroyed: false, hasFocus: () => false, domObserver });
    readyForIncoming(document);
    expect(domObserver.flush).not.toHaveBeenCalled();
  });

  it("serves every editor open on the document", () => {
    const document = new Y.Doc();
    const seen: string[] = [];
    const leave = beforeIncoming(document, () => seen.push("a"));
    beforeIncoming(document, () => seen.push("b"));
    readyForIncoming(document);
    leave();
    readyForIncoming(document);
    expect(seen).toEqual(["a", "b", "b"]);
  });
});
