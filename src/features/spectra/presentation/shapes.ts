/** Slide shapes by the name PowerPoint gives them. */
export const PRESENTATION_SHAPE_PRESETS: Record<string, string> = {
  "rounded-rectangle": "roundRect", rectangle: "rect", rect: "rect", ellipse: "ellipse", pill: "roundRect", triangle: "triangle", diamond: "diamond",
  chevron: "chevron", "arrow-right": "rightArrow", callout: "wedgeRectCallout", line: "rect",
};
/** Drawn on the page from their fill alone. */
export const PRESENTATION_SHAPES_WITHOUT_EDGE = new Set(["triangle", "diamond", "chevron", "arrow-right", "callout", "line"]);
