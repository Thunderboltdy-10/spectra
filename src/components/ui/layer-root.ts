/*
 * Where everything that opens over the page goes: menus, tooltips, dialogs,
 * cards that follow the pointer. Put straight into <body>, each one made the
 * browser look over the style of the whole app as it came and as it went; in a
 * place of their own, only that place is looked over. It has no box, so what is
 * in it stacks exactly as it did in <body>.
 */
const ID = "spectra-layers";

export function layerRoot(): HTMLElement {
  const there = document.getElementById(ID);
  if (there) return there;
  const root = document.createElement("div");
  root.id = ID;
  root.style.display = "contents";
  document.body.append(root);
  return root;
}

/** The same for a Radix portal's `container`, which is asked for while the server draws too. */
export const layerContainer = () => (typeof document === "undefined" ? undefined : layerRoot());
