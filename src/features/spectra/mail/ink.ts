/** A mail account's stripe: the colour its connection wears everywhere (Connections, Calendar). */
export const boxInk = (colour: string | undefined) => (colour ? `var(--hue-${colour})` : "var(--brand-primary)");
