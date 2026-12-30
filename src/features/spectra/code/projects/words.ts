export const sentence = (error: unknown) => (error instanceof Error ? error.message.replace(/^[A-Z_]{4,}:\s*/, "") : "Something went wrong on this computer.");
