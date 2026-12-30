/*
 * Paper is light in any theme. The app's colours are names set on the page's
 * root; the light ones are read from the styles and set again on what is drawn
 * for paper, so nothing on screen changes while it is.
 */

let read: Record<string, string> | null = null;

function* rootRules(rules: CSSRuleList): Generator<CSSStyleRule> {
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule) {
      if (rule.selectorText.split(",").some((selector) => selector.trim() === ":root")) yield rule;
    } else if (rule instanceof CSSMediaRule ? window.matchMedia(rule.media.mediaText).matches && !/dark/.test(rule.media.mediaText) : "cssRules" in rule) yield* rootRules((rule as CSSGroupingRule).cssRules);
  }
}

/** Every name the root is given, as the light theme has it. */
export function lightNames(): Record<string, string> {
  if (read) return read;
  const names: Record<string, string> = {};
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const { style } of rootRules(rules)) for (const name of style) if (name.startsWith("--")) names[name] = style.getPropertyValue(name).trim();
  }
  // In development the styles change under the page.
  if (process.env.NODE_ENV === "production") read = names;
  return names;
}

/** Makes an element, and all that is in it, read the light theme. */
export function makeLight(element: HTMLElement) {
  if (document.documentElement.classList.contains("dark")) for (const [name, value] of Object.entries(lightNames())) element.style.setProperty(name, value);
  element.style.colorScheme = "light";
  element.style.color = "var(--text-primary)";
}
