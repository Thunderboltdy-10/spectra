/** The film is cut to 100 beats a minute: at 60 frames a second a beat is 36 frames. */
export const FPS = 60;
export const BEAT = 36;
export const BEATS = 42;
export const FRAMES = BEATS * BEAT;

/** Each program is on screen for three beats, from the fourth. */
export const PLACES_FROM = 4;
export const PER_PLACE = 3;
export const arrives = (index: number) => PLACES_FROM + index * PER_PLACE;
export const PULL_BACK = 19;
export const LIT = (index: number) => 20.5 + index * 0.5;
export const RING = 24;
export const GATHER = 25.5;
export const WEEK_IN = 31;
export const WORK = (index: number) => 35.2 + index;
export const PUSH = 39;
