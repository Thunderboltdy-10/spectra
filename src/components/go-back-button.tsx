"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/** Back to the page before, where there is one; the desktop app has no button of its own for it. */
export function GoBackButton() {
  const [there, setThere] = useState(false);
  useEffect(() => setThere(window.history.length > 1), []);
  return there ? (
    <Button variant="secondary" onClick={() => window.history.back()}>
      Go back
    </Button>
  ) : null;
}
