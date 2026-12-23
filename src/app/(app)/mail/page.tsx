import { MailRoute } from "./mail-route";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/** ?email=<id> opens one email written in Spectra (a Needs you row links here). */
export default function MailPage() {
  return <MailRoute />;
}
