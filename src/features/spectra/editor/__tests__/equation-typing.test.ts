import { describe, expect, it } from "vitest";
import { typedMath } from "../equation-typing";

describe("typedMath", () => {
  it.each(["x^2", "a_n", "E=mc^2", "x^{10}", "x^2+y^2=z^2", "\\alpha", "\\frac{1}{2}", "\\sqrt{x}", "(a+b)^2", "x_1"])("reads %s as maths", (token) => {
    expect(typedMath(token)).toBe(token);
  });
  it.each(["my_var", "snake_case_name", "hello", "x^", "x^{2", "#tag", "http://a.b/c_d", "me@x_y.com", "\\hello", "H_2O", "file_2024"])("leaves %s alone", (token) => {
    expect(typedMath(token)).toBeNull();
  });
});
