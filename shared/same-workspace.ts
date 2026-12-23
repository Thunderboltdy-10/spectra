function workspaceKey(title: string) {
  return title.toLowerCase().normalize("NFKD").replace(/(?<=\p{Script=Latin})\p{M}+/gu, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

/** The workspace a new one would repeat: the same name, or a class whose name holds it ("Biology" and "IB Biology HL"). */
export function sameWorkspace<T extends { id: string; title: string; isClass?: boolean }>(places: T[], name: string): T | undefined {
  const key = workspaceKey(name);
  if (!key) return undefined;
  const exact = places.filter((place) => workspaceKey(place.title) === key);
  // Two already share the name: a third would only add to it. The class wins, else the first listed.
  if (exact.length) return exact.find((place) => place.isClass) ?? exact[0];
  if (key.length < 4) return undefined;
  const padded = (text: string) => ` ${workspaceKey(text)} `;
  const classes = places.filter((place) => {
    if (!place.isClass) return false;
    const title = padded(place.title);
    return title.includes(` ${key} `) || padded(name).includes(title);
  });
  return classes.length === 1 ? classes[0] : undefined;
}
