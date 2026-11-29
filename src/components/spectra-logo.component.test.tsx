// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DynamicFavicon } from "./spectra-logo";

const icons = () => [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')];

describe("DynamicFavicon", () => {
  afterEach(() => {
    cleanup();
    document.head.innerHTML = "";
  });

  it("leaves the page's own icon links in place and draws after them", async () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    });
    const owned = document.createElement("link");
    owned.rel = "icon";
    owned.href = "/favicon.png";
    document.head.appendChild(owned);

    render(<DynamicFavicon />);
    expect(owned.isConnected).toBe(true);
    expect(icons().at(-1)?.dataset.spectra).toBe("true");

    // A page change adds its icon again: the prism goes back to last.
    const again = document.createElement("link");
    again.rel = "icon";
    document.head.appendChild(again);
    await act(async () => {
      await Promise.resolve();
    });
    expect(icons().at(-1)?.dataset.spectra).toBe("true");
    expect(icons()).toHaveLength(3);
  });
});
