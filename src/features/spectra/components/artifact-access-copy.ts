/**
 * One access caption for studio chrome. Durable share level and the live
 * room level both count: a Library snapshot can lag a permission change.
 * Being able to change it is the ordinary case and says nothing.
 */

export const ACCESS_INSPECT =
  "Read only. You can comment on it and embed it.";

export function sharedSessionIsReadOnly(input: {
  ownership?: "owned" | "shared" | null;
  durableReadOnly: boolean;
  liveLevel?: "read" | "modify" | null;
}): boolean {
  return (
    input.durableReadOnly ||
    (input.ownership === "shared" && input.liveLevel === "read")
  );
}

export function artifactAccessBanner(input: {
  ownership?: "owned" | "shared" | null;
  accessLevel?: "read" | "modify" | null;
  accessReason?: string | null;
  workspaceTitles?: string;
  liveLevel?: "read" | "modify" | null;
  protectedOriginal?: boolean;
  protectedOriginalCopy?: string;
  syllabus?: boolean;
}): { text: string } | null {
  if (input.syllabus) {
    return { text: "From official IB sources. Read only: make a copy to add your own notes." };
  }
  if (input.protectedOriginal && input.protectedOriginalCopy) {
    return { text: input.protectedOriginalCopy };
  }
  const readOnly = sharedSessionIsReadOnly({
    ownership: input.ownership,
    durableReadOnly: input.accessLevel === "read",
    liveLevel: input.liveLevel,
  });
  if (!readOnly) return null;
  return {
    text:
      input.ownership === "shared" && input.accessReason === "workspace_inheritance" && input.workspaceTitles
        ? `${ACCESS_INSPECT} It comes with ${input.workspaceTitles}.`
        : ACCESS_INSPECT,
  };
}
