import { permanentRedirect } from "next/navigation";

/** Where the front page was while it was being made. */
export default function WorkLandingPage() {
  permanentRedirect("/landing");
}
