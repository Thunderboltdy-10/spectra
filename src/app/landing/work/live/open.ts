/*
 * What the story needs once it opens the draft: the app's document editor, a
 * sample account and the layer that draws who is in it. They are most of the
 * page's weight and nothing on the front page uses them, so they are fetched
 * after it is up (scene.tsx).
 */
export { InteractionLayer } from "@/features/spectra/components/presence/interaction-layer";
export { Desk } from "./draft";
export { LiveDraft } from "./live-draft";
