// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const answers = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("convex/react", () => ({ useQuery: () => undefined, useQueries: (asked: Record<string, unknown>) => (Object.keys(asked).length ? answers.current : {}) }));

import { api } from "../../../../../convex/_generated/api";
import { useSideQuery } from "../use-kept-query";

function Beside({ id }: { id: string }) {
  const answer = useSideQuery(api.assignments.forArtifact, { artifactId: id as never });
  return <p>{answer === undefined ? "nothing known" : JSON.stringify(answer)}</p>;
}

afterEach(cleanup);

describe("a question asked beside the open work", () => {
  it("keeps its last answer when the server fails, and never throws", () => {
    answers.current = { answer: { as: "member" } };
    const page = render(<Beside id="a1" />);
    expect(screen.getByText('{"as":"member"}')).toBeTruthy();
    answers.current = { answer: new Error("Server Error") };
    page.rerender(<Beside id="a1" />);
    expect(screen.getByText('{"as":"member"}')).toBeTruthy();
    // Another work's answer is never shown for this one.
    page.rerender(<Beside id="a2" />);
    expect(screen.getByText("nothing known")).toBeTruthy();
  });
});
