// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConflictStage } from "../components/conflict-stage";

afterEach(cleanup);

const previews = [
  { regionId: "a", spectra: "Cells divide by mitosis every day.", external: "Cells divide by mitosis." },
  { regionId: "b", spectra: "Heat rises quickly.", external: "Heat rises slowly." },
];

function stage(onResolve = vi.fn()) {
  render(
    <>
      <ConflictStage previews={previews} application="Word" onResolve={onResolve} busy={null} fills onClose={() => undefined} />
    </>,
  );
  return onResolve;
}

describe("resolving a conflict", () => {
  it("starts from the version that holds the other, and sends every choice together", () => {
    const onResolve = stage();
    const groups = screen.getAllByRole("radiogroup");
    expect(groups[0]!.querySelector('[data-part="spectra"]')?.getAttribute("aria-checked")).toBe("true");
    const resolve = screen.getByRole("button", { name: "Resolve" }) as HTMLButtonElement;
    expect(resolve.disabled).toBe(true);
    fireEvent.click(groups[1]!.querySelector('[data-part="word"]')!);
    fireEvent.click(groups[1]!.querySelector('[data-part="both"]')!);
    expect(onResolve).not.toHaveBeenCalled();
    fireEvent.click(resolve);
    expect(onResolve).toHaveBeenCalledExactlyOnceWith({ a: "spectra", b: "both" });
  });
});
