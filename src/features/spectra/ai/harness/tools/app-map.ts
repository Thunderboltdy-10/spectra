import { APP_PAGES, DEFAULT_APP_PERSON, canUse, describeApp } from "../../../app-map";
import type { HarnessTool } from "../types";
import { requireString, type HarnessSession } from "./shared";

/*
 * describe_app: what a page holds, read from the App Map (07, "How the AI
 * knows the app"). The run's index names every page the person can use;
 * this gives one page's sections, actions and menus, a section of it
 * (`page#section`), an object's menu or where an action is placed.
 */
export function describeAppTool(session: HarnessSession): HarnessTool<{ query: string }> {
  const person = () => session.app ?? DEFAULT_APP_PERSON;
  return {
    name: "describe_app",
    description:
      "Describe a part of Spectra from its App Map: a page id from the index (such as library or settings), a section as page#section, an object type (such as artifact or event) or an action's command id. Use it to tell the user where something is or how to do it themselves, or to find the section to open.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "A page id, page#section, object type or command id." } },
      required: ["query"],
      additionalProperties: false,
    },
    effect: "read",
    quiet: true,
    label: () => "Looking at how Spectra is laid out",
    parse: (raw) => ({ query: requireString(raw, "query", 120) }),
    execute: async (args) => {
      const found = describeApp(args.query, person());
      if (found) return { ok: true, content: JSON.stringify(found) };
      const pages = APP_PAGES.filter((page) => canUse(page, person())).map((page) => page.id);
      return { ok: true, content: `Nothing in the App Map is "${args.query}". Pages: ${pages.join(", ")}. Add #section for one part of a page.` };
    },
  };
}
