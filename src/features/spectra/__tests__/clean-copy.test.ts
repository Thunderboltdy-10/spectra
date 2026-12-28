// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cleanFragment, trimBlankLines, trimEditorHtml } from "../rich-content/clean-copy";

const fragment = (html: string) => {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
};

describe("copying out of Spectra", () => {
  it("leaves no blank lines around the words", () => {
    expect(trimBlankLines("\n\n  one\n\ntwo\n \n\n")).toBe("  one\n\ntwo");
  });

  it("drops an editor's empty last lines and closes what is left", () => {
    expect(trimEditorHtml('<h2 data-pm-slice="1 1 []">One</h2><p></p><p><br></p>')).toBe('<h2 data-pm-slice="1 0 []">One</h2>');
    expect(trimEditorHtml('<ul data-pm-slice="3 3 []"><li><p>One</p></li><li><p></p></li></ul>')).toBe('<ul data-pm-slice="3 0 []"><li><p>One</p></li></ul>');
    const whole = '<p data-pm-slice="1 1 []">One</p><p>Two</p>';
    expect(trimEditorHtml(whole)).toBe(whole);
    const picture = '<p data-pm-slice="0 0 []">One</p><p><img src="a.png"></p>';
    expect(trimEditorHtml(picture)).toBe(picture);
  });

  it("copies the words of one paragraph without a new line after them", () => {
    const words = '<span data-pm-slice="0 0 []">One <strong>two</strong></span>';
    expect(trimEditorHtml('<p style="text-align:left" data-pm-slice="1 1 []">One <strong>two</strong></p>')).toBe(words);
    expect(trimEditorHtml('<p data-pm-slice="1 1 []">One <strong>two</strong></p><p></p>')).toBe(words);
  });

  it("keeps what a page says without how it looks", () => {
    const holder = cleanFragment(
      fragment(
        '<p class="x" style="color:red">See <a href="/library" class="y">this</a><button>Copy</button></p>' +
          '<span class="katex"><span class="katex-mathml"><math><mi>x</mi><annotation>x^2</annotation></math></span><span aria-hidden="true">x</span></span><div><p></p></div>',
      ),
      "https://spectra.ink/home",
    );
    expect(holder.innerHTML).toBe('<p>See <a href="https://spectra.ink/library">this</a></p><math data-tex="x^2"><mi>x</mi></math>');
  });
});
