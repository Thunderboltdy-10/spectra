// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { ShelfSection } from "../organization/shelf-fold";

const section = (foldKey: string) => <ShelfSection foldKey={foldKey} title="Section">inside</ShelfSection>;
const press = () => fireEvent.click(screen.getByRole("button"));

beforeEach(() => {
  cleanup();
  localStorage.clear();
});

it("keeps a section folded wherever it shows, until it is opened again", () => {
  render(section("library:folders"));
  expect(screen.queryByText("inside")).not.toBeNull();
  press();
  cleanup();
  render(section("library:folders"));
  expect(screen.queryByText("inside")).toBeNull();
});

it("folds the completed works again each time one comes to them", () => {
  render(section("works:completed"));
  expect(screen.queryByText("inside")).toBeNull();
  press();
  expect(screen.queryByText("inside")).not.toBeNull();
  press();
  expect(screen.queryByText("inside")).toBeNull();
  press();
  cleanup();
  render(section("works:completed"));
  expect(screen.queryByText("inside")).toBeNull();
  expect(localStorage.getItem("spectra.library.folded")).toBeNull();
});
