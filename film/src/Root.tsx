import "./style.css";
import { Composition } from "remotion";
import { Film } from "./v3/film";
import { RATE } from "./v3/kit";
import { LENGTH } from "./v3/story";

export const Root = () => <Composition id="Launch" component={Film} width={1920} height={1080} fps={60} durationInFrames={Math.round((LENGTH / RATE) * 60)} />;
