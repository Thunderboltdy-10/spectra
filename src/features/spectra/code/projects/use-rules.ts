"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components/ui/toast";
import { askCode, type CodeRules } from "./protocol";
import { sentence } from "./use-code";

/*
 * What the person has said about being asked, for one project. It is kept on
 * their computer and read from there. Null while it isn't known, and with a
 * desktop app from before, which knows no such thing: nothing is offered then.
 */
export function useRules(projectId: string) {
  const [rules, setRules] = useState<{ of: string; is: CodeRules } | null>(null);
  const [busy, setBusy] = useState(false);
  const keep = useCallback((is: CodeRules) => setRules({ of: projectId, is }), [projectId]);
  // An answer in the chat adds to it: it is read again whenever the menu opens.
  const look = useCallback(() => askCode("rules", { projectId }).then((got) => Array.isArray(got?.kept) && keep(got), () => undefined), [keep, projectId]);
  useEffect(() => void look(), [look]);
  const change = useCallback(async (act: () => Promise<CodeRules>) => {
    setBusy(true);
    const got = await act().catch((error: unknown) => void toast.error("That couldn’t be changed", { description: sentence(error) }));
    if (got) keep(got);
    setBusy(false);
    return got || null;
  }, [keep]);
  return {
    rules: rules?.of === projectId ? rules.is : null,
    busy,
    look,
    forget: (key: string) => change(() => askCode("forget-rule", { projectId, key })),
    /** True when it now holds as asked. */
    neverAsk: (on: boolean) => change(() => askCode("never-ask", { projectId, on })).then((got) => got?.neverAsk === on),
  };
}
