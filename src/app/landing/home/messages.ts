/** What the sign-in page and the Home beside its form tell each other. */
export const HOME_PATH = "/landing/home";
export const HOME_READY = "spectra-home-ready";
export const HOME_NAME = "spectra-home-name";

export const isHomeName = (data: unknown): data is { type: string; name: string } =>
  typeof data === "object" && data !== null && "type" in data && data.type === HOME_NAME && "name" in data && typeof data.name === "string";
