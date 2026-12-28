import type { InteractionState } from "../../collaboration/interaction-model";

/** Where in its target an act happens: a caret, a span, or a fraction of the control. */
export function placementRequest(state: InteractionState) {
  const act = state.act;
  switch (act.kind) {
    case "caret":
    case "type":
    case "insert":
      return { point: act.point };
    case "select":
    case "delete":
    case "replace":
      return { span: act.span };
    case "hover":
    case "dragMove":
      return { fraction: act.at };
    default:
      return {};
  }
}
