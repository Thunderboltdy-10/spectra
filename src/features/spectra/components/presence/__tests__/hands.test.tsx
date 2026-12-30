// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActorIdentity, InteractionAct, InteractionState } from "../../../collaboration/interaction-model";
import { SURFACE_ATTRIBUTE } from "../../../collaboration/interaction-geometry";
import { __resetHands, setOwnName } from "../../../hand/hand";
import { handLook } from "../hands";
import { InteractionLayer } from "../interaction-layer";

vi.mock("../../../life/use-life", () => ({ markCause: vi.fn() }));

const person: ActorIdentity = { clientId: "maya", kind: "human", name: "Maya Ortiz", accountId: "a2" };
const ai = (more: Partial<ActorIdentity> = {}): ActorIdentity => ({ clientId: "ai:run:1", kind: "ai", name: "Spectra", ownerName: "Maya Ortiz", ownerAccountId: "a2", ...more });
const doing = (actor: ActorIdentity, act: InteractionAct): InteractionState => ({ actor, act, lifecycle: "active", at: Date.now(), sequence: 1, target: { artifactId: "w", primitive: "button", path: "/title" } }) as unknown as InteractionState;

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  document.elementFromPoint = () => null;
});
afterEach(() => {
  cleanup();
  __resetHands();
  setOwnName(null);
});

describe("everyone's cursor", () => {
  it("goes by whose it is, the same way for every person and AI", () => {
    setOwnName("Pablo Dovale");
    expect(handLook(doing(ai({ ownerName: undefined, ownerAccountId: undefined }), { kind: "press" }), "a1").name).toBe("Pablo's AI");
    expect(handLook(doing(ai({ ownerName: "Pablo Dovale", ownerAccountId: "a1" }), { kind: "press" }), "a1")).toEqual({ name: "Pablo's AI" });
    expect(handLook(doing(ai(), { kind: "press" }), "a1").name).toBe("Maya's AI");
    expect(handLook(doing(ai({ assistantName: "ChatGPT" }), { kind: "press" }), "a1").name).toBe("Maya's ChatGPT");
    expect(handLook(doing(person, { kind: "press" }), "a1").name).toBe("Maya");
  });

  it("draws a person at work with the same cursor as an AI, and none of the old frames and flags", () => {
    const states = [doing(person, { kind: "press" }), doing(ai(), { kind: "press" })];
    const view = render(
      <div {...{ [SURFACE_ATTRIBUTE]: "" }}>
        <button data-spectra-path="/title">Title</button>
        <InteractionLayer states={states} ownAccountId="a1" />
      </div>,
    );
    const actors = [...document.querySelectorAll<HTMLElement>(".spectra-hand")].map((hand) => hand.dataset.actor);
    expect(actors).toContain("maya");
    expect(actors).toHaveLength(2);
    expect(view.container.querySelector(".spectra-presence-flag, .spectra-presence-frame, .spectra-presence-cursor")).toBeNull();
  });
});
