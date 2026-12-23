import "./network";
import { createRoot } from "react-dom/client";
import { publishBridgeAvailability } from "../../bridge/availability";
import { app } from "./host";
import { View } from "./view";

const root = createRoot(document.getElementById("root")!);

// Leaving: the page unmounts, which leaves the live room and takes the person's cursor with it.
app.onteardown = () => {
  root.unmount();
  return {};
};

publishBridgeAvailability("out-of-reach");
root.render(<View />);
