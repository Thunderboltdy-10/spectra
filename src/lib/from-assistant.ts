/** Someone who pressed Connect in ChatGPT or Claude and isn't signed in: Spectra introduces itself first. */
export const fromAssistant = (redirectUrl: string | undefined) => Boolean(redirectUrl && /^(?:https?:\/\/[^/]+)?\/connect-assistant(?:[?#]|$)/.test(redirectUrl));
