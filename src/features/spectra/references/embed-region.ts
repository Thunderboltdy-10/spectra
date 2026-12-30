const PREFIX = "embed:";

/** How a page names the place an embed stands, to land on it (anchors/use-open-anchor). */
export const embedRegion = (embedId: string) => ({ id: `${PREFIX}${embedId}` });

/** The embed a region names, when it names one. */
export const embedOfRegion = (region: { id?: string }) => (region.id?.startsWith(PREFIX) ? region.id.slice(PREFIX.length) : null);

/** Where that embed is drawn, in a document or on a board. */
export const embedElement = (root: ParentNode, embedId: string) => root.querySelector(`[data-reference-id="${CSS.escape(embedId)}"]`);
