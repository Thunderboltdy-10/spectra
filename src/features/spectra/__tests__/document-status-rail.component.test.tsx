// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DocumentStatusRail } from "../components/document-status-rail";

afterEach(cleanup);

function rail(props: { words: number; characters: number; selected?: boolean }) {
  return render(
    <DocumentStatusRail
      canvas="page"
      setCanvas={() => undefined}
      pages={{ current: 2, total: 5 }}
      zoom={1}
      shownZoom={1}
      setZoom={() => undefined}
      {...props}
    />,
  );
}

describe("the document's status rail", () => {
  it("counts the whole document with its pages when nothing is selected", () => {
    rail({ words: 1240, characters: 7012 });
    expect(screen.getByText("Page 2 of 5")).toBeTruthy();
    expect(screen.getByText(/1,240 words/).textContent).toBe("1,240 words");
    expect(screen.getByText("7,012 characters")).toBeTruthy();
  });

  it("counts only the selection, and says so, while text is selected", () => {
    const { container } = rail({ words: 12, characters: 64, selected: true });
    expect(screen.getByText(/12 words/).textContent).toBe("12 words selected");
    expect(screen.getByText("64 characters")).toBeTruthy();
    expect(screen.queryByText("Page 2 of 5")).toBeNull();
    expect(container.querySelector(".document-rail-counts")?.hasAttribute("data-selected")).toBe(true);
  });
});
