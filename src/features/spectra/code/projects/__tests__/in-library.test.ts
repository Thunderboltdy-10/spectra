import { expect, it } from "vitest";
import { knownProjects } from "../in-library";

const rows = [{ artifactId: "here", place: { computerId: "pc" } }, { artifactId: "gone", place: { computerId: "old" } }, { artifactId: "older", place: {} }, { artifactId: "small", place: null }];

it("a project on a computer that isn't connected any more has no place the account knows", () => {
  expect([...knownProjects(rows, [{ _id: "pc" }])]).toEqual(["here", "older", "small"]);
  // Before the computers were read, none of them is gone.
  expect(knownProjects(rows, undefined).size).toBe(4);
});
