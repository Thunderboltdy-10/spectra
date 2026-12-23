// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { pageAhead } from "./page-ahead";

afterEach(cleanup);

it("fetches a page once when its link is reached, and never a card's", () => {
  const prefetch = vi.fn();
  render(
    <div onPointerOverCapture={pageAhead(prefetch)}>
      <a href="/calendar?view=month"><span>Calendar</span></a>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a plain link, as the test needs no router */}
      <a href="/library/work-1">A work</a>
      <a href="https://elsewhere.test/mail">Elsewhere</a>
    </div>,
  );
  for (const name of ["Calendar", "Calendar", "A work", "Elsewhere"]) fireEvent.pointerOver(screen.getByText(name));
  expect(prefetch.mock.calls).toEqual([["/calendar"]]);
});
