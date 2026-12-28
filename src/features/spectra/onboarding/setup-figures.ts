/*
 * Setup's pictures, written exactly as Spectra writes one in a reply: a fenced
 * figure or panel of the reply's own colours and icons (07, "Replies that
 * show"). Nothing here is drawn by Setup itself, so whatever these show, the
 * AI can show too. The beside ones are 360 wide, because that is how wide the
 * thread is there.
 */

const fence = (language: "svg" | "html", title: string, code: string) => `\`\`\`${language} ${title}\n${code}\n\`\`\``;

const arrow = `<defs><marker id="tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke="var(--line)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>`;

/** Where work is kept, for one computer and for several. */
export function whereItLives(computers: "one" | "several") {
  const computer = (x: number, y: number, hue: string) =>
    `<rect x="${x}" y="${y}" width="68" height="44" rx="6" fill="var(--wash-${hue})" stroke="var(--${hue})" stroke-width="1.5"/><path d="M${x - 8} ${y + 52}H${x + 76}" stroke="var(--${hue})" stroke-width="2.5" stroke-linecap="round"/>`;
  const cloud = (x: number, y: number, hue: string) =>
    `<path transform="translate(${x} ${y})" d="M20 52a17 17 0 0 1-3-33.700A24 24 0 0 1 63 17 18 18 0 0 1 66 52z" fill="var(--wash-${hue})" stroke="var(--${hue})" stroke-width="1.5" stroke-linejoin="round"/>`;
  if (computers === "one")
    return fence(
      "svg",
      "",
      [
        `<svg viewBox="0 0 360 122"><title>Work kept on the computer, with a copy online every day</title>${arrow}`,
        `${computer(34, 18, "violet")}<icon name="document" x="57" y="28" size="23" color="var(--violet)"/>`,
        `<path d="M122 42H222" stroke="var(--line)" stroke-width="1.8" stroke-dasharray="1 7" stroke-linecap="round" marker-end="url(#tip)"/><text x="172" y="30" text-anchor="middle" font-size="12.5" fill="var(--muted)">every day</text>`,
        `${cloud(236, 12, "blue")}`,
        `<text x="68" y="100" text-anchor="middle" font-size="13" fill="var(--ink)">Your computer</text><text x="68" y="116" text-anchor="middle" font-size="12" fill="var(--muted)">where you work</text>`,
        `<text x="278" y="100" text-anchor="middle" font-size="13" fill="var(--ink)">A copy online</text><text x="278" y="116" text-anchor="middle" font-size="12" fill="var(--muted)">in case it is lost</text>`,
        `</svg>`,
      ].join("\n"),
    );
  return fence(
    "svg",
    "",
    [
      `<svg viewBox="0 0 360 160"><title>Work kept online, open on every computer</title>`,
      `${cloud(138, 6, "blue")}<icon name="document" x="170" y="27" size="20" color="var(--blue)"/>`,
      `<path d="M166 62C166 84 76 70 76 92" fill="none" stroke="var(--blue)" stroke-width="2" opacity="0.7"/><path d="M196 62C196 84 286 70 286 92" fill="none" stroke="var(--blue)" stroke-width="2" opacity="0.7"/>`,
      `${computer(42, 94, "violet")}${computer(252, 94, "green")}`,
      `<text x="181" y="118" text-anchor="middle" font-size="12.5" fill="var(--muted)">the same work,</text><text x="181" y="134" text-anchor="middle" font-size="12.5" fill="var(--muted)">as it changes</text>`,
      `</svg>`,
    ].join("\n"),
  );
}

/** One folder, the same on the computer and in the Library. */
export function folderBothWays(computer: string) {
  const files = (x: number, hue: string) => [40, 60, 80].map((y, at) => `<rect x="${x}" y="${y}" width="${[72, 58, 66][at]}" height="9" rx="4.5" fill="var(--${hue})" opacity="0.4"/>`).join("");
  const side = (x: number, hue: string, icon: string, name: string) =>
    `<rect x="${x}" y="8" width="112" height="96" rx="12" fill="var(--wash-${hue})" stroke="var(--${hue})" stroke-width="1.5"/><icon name="${icon}" x="${x + 12}" y="15" size="18" color="var(--${hue})"/><text x="${x + 36}" y="29" font-size="12.5" fill="var(--ink)">Physics</text>${files(x + 14, hue)}<text x="${x + 56}" y="122" text-anchor="middle" font-size="12.5" fill="var(--muted)">${name}</text>`;
  return fence(
    "svg",
    "",
    [
      `<svg viewBox="0 0 360 128"><title>A folder that is the same on the computer and in Spectra</title>${arrow}`,
      side(6, "orange", "folder", `Your ${computer === "Mac" ? "Mac" : "PC"}`),
      side(242, "violet", "library", "Your Library"),
      `<path d="M130 46H228" stroke="var(--line)" stroke-width="1.8" stroke-linecap="round" marker-end="url(#tip)"/><path d="M230 72H132" stroke="var(--line)" stroke-width="1.8" stroke-linecap="round" marker-end="url(#tip)"/>`,
      `</svg>`,
    ].join("\n"),
  );
}

/** What Spectra for desktop adds between this computer and Spectra. */
export function betweenBoth(computer: string) {
  const strands = [
    { y: 34, hue: "blue", name: "Folders, both ways" },
    { y: 74, hue: "orange", name: "Word, Excel, PowerPoint" },
    { y: 114, hue: "violet", name: "Your own AI plan" },
  ];
  return fence(
    "svg",
    "",
    [
      `<svg viewBox="0 0 360 130"><title>What Spectra for desktop joins together</title>`,
      `<rect x="6" y="14" width="70" height="108" rx="12" fill="var(--tile)"/><icon name="computer" x="27" y="46" size="28" color="var(--ink)"/><text x="41" y="96" text-anchor="middle" font-size="12.5" fill="var(--ink)">Your ${computer === "Mac" ? "Mac" : "PC"}</text>`,
      `<rect x="284" y="14" width="70" height="108" rx="12" fill="var(--tile)"/><icon name="library" x="305" y="46" size="28" color="var(--ink)"/><text x="319" y="96" text-anchor="middle" font-size="12.5" fill="var(--ink)">Spectra</text>`,
      ...strands.map(({ y, hue, name }) => `<path d="M84 ${y + 6}H276" stroke="var(--${hue})" stroke-width="2.5" stroke-linecap="round" opacity="0.75"/><text x="180" y="${y - 4}" text-anchor="middle" font-size="12.5" fill="var(--ink)">${name}</text>`),
      `</svg>`,
    ].join("\n"),
  );
}
