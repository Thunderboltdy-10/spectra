import "./storage";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { app } from "./host";
import { WorkView } from "./work-view";

const root = createRoot(document.getElementById("root")!);

// Leaving: the editor unmounts, which leaves the room and takes the person's cursor with it.
app.onteardown = () => {
  root.unmount();
  return {};
};

root.render(
  <StrictMode>
    <WorkView />
  </StrictMode>,
);
