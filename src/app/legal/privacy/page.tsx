import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/public-frame";

export const metadata: Metadata = {
  title: "Privacy Notice · Spectra",
  description: "What data Spectra processes and why.",
  alternates: { canonical: "https://spectra.ink/legal/privacy" },
};

export default function PrivacyNoticePage() {
  return (
    <LegalPage
      title="Privacy Notice"
      lead="This notice explains what data Spectra processes and why."
      related={[
        { href: "/legal/cookies", label: "Cookie Policy" },
        { href: "/legal/terms", label: "Terms of Service" },
      ]}
    >
      <LegalSection title="Data we process">
        <p>
          Account profile details, conversation content, attachments you upload, and operational events needed for safety,
          billing, and product reliability.
        </p>
      </LegalSection>

      <LegalSection title="How data is used">
        <p>
          We use your data to run the product, provide educational features, keep services secure, and improve quality.
          Optional analytics are only active if you consent.
        </p>
      </LegalSection>

      <LegalSection title="Google Drive, Docs, Sheets and Slides">
        <p>
          When you connect a Google account in Profile, Connections, Spectra asks for your name, email address and the
          Google Drive permission limited to files you choose (drive.file). Spectra can open only the files you pick in
          Google&apos;s own file picker and the files Spectra creates for you. It cannot see, list or search the rest of your
          Drive.
        </p>
        <p>
          The content of a linked file is stored in Spectra as one of your works, so you can open, edit and study it here.
          Changes you make on either side are copied to the other side for as long as the file stays linked. Spectra
          watches linked files for changes through Google&apos;s notifications and reads a file again only when it changed.
        </p>
        <p>
          The access token Google gives Spectra is stored encrypted and used only by Spectra&apos;s servers to sync your linked
          files. Content from Google is sent to an AI model only when you ask the assistant to work with that work, and
          only for that request.
        </p>
        <p>
          Spectra&apos;s use of information received from Google APIs adheres to the Google API Services User Data Policy,
          including the Limited Use requirements. Google user data is never sold, never used for advertising, never used
          to train or improve general-purpose AI models, and never read by people at Spectra unless you ask us to for
          support, it is needed for security or to comply with the law.
        </p>
      </LegalSection>

      <LegalSection title="Notion">
        <p>
          When you connect a Notion workspace, Spectra can reach only the pages you share with it on Notion&apos;s consent
          screen. A page you bring in or send out is stored in Spectra as one of your artifacts and kept synced with Notion
          while it stays linked. The Notion token is stored encrypted and used only to sync those pages. The same AI and
          sharing limits as Google apply.
        </p>
      </LegalSection>

      <LegalSection title="ChatGPT and Claude">
        <p>
          When you connect ChatGPT or Claude to Spectra, that assistant can look through your Library, calendar, school
          tasks and mail in Spectra to answer you, and make changes if you let it. What it reads is sent to OpenAI or
          Anthropic and kept in your account there, under their terms and privacy policy. Spectra doesn&apos;t receive the
          rest of your chat, only what the assistant sends when it uses Spectra.
        </p>
        <p>
          Spectra open inside a chat shows your own work, straight from Spectra. Nothing is connected until you agree
          while signed in to Spectra, and disconnecting it in Connections ends its access. What it
          already read stays in your chats until you delete them there.
        </p>
      </LegalSection>

      <LegalSection title="Your controls">
        <p>You can update cookie preferences anytime using the cookie settings button in the app.</p>
        <p>
          Disconnecting a Google or Notion account in Profile, Connections stops every sync with it, deletes its stored
          token and asks Google or Notion to revoke Spectra&apos;s access. Works you brought in stay in your Library until you
          delete them; deleting a work in Spectra never deletes the file or page it was linked to. You can also remove
          Spectra&apos;s access at any time from your Google Account or Notion settings.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
