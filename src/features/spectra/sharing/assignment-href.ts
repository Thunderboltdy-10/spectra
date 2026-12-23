/** Where an assignment opens, or one learner's hand-in of it. */
export const assignmentHref = (assignmentId: string, handInId?: string) => `/assignments/${assignmentId}${handInId ? `?handIn=${handInId}` : ""}`;
