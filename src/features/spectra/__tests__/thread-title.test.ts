import { describe, expect, it } from "vitest";
import { parseThreadTitle } from "../ai/harness/thread-title";

describe("thread titles", () => {
  it("reads the title and place", () => {
    expect(parseThreadTitle('{"thread_title": "Mitosis and meiosis", "thread_place": "w1"}')).toEqual({ title: "Mitosis and meiosis", placeId: "w1" });
  });

  it("names nothing when the model names its own task", () => {
    expect(parseThreadTitle('{"thread_title": "Conversation naming instructions"}')).toBeNull();
    expect(parseThreadTitle('{"thread_title": "Thread title"}')).toBeNull();
    expect(parseThreadTitle('{"thread_title": "New conversation"}')).toBeNull();
  });

  it("keeps real subjects that mention names", () => {
    expect(parseThreadTitle('{"thread_title": "Naming organic compounds"}')).toEqual({ title: "Naming organic compounds" });
  });
});
