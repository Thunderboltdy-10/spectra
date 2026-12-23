import { describe, expect, it } from "vitest";
import { passedOn } from "../pass-on";

describe("what a page hands to the chat beside it", () => {
  it("says a whole request as the person", () => {
    expect(passedOn({ fresh: true, text: "Make a trig quiz." })).toEqual({ say: "Make a trig quiz." });
    expect(passedOn({ text: "Shorter, please ", send: true, thread: { threadId: "t", title: "Trip notes" } })).toEqual({ say: 'Shorter, please\n\n(From my Spectra chat "Trip notes".)' });
  });

  it("leaves the question to them when only its start is there", () => {
    expect(passedOn({ text: "About the Library page: " })).toEqual({ note: "The user is about to ask about this, from Spectra.\nAbout the Library page:" });
    expect(passedOn({ text: "", references: [{ id: "a1", type: "document", title: "Essay" }] })).toEqual({ note: 'The user is about to ask about this, from Spectra.\nOpen there: "Essay" (artifactId a1).' });
  });

  it("points at the chat when there is nothing to hand over, and is silent for a pressed thread", () => {
    expect(passedOn({ fresh: true })).toEqual({ ask: true });
    expect(passedOn({ thread: { threadId: "t", title: "Trip notes" } })).toBeNull();
  });
});
