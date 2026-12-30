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

      <LegalSection id="spectra-ai" title="Spectra AI">
        <p>
          Spectra AI answers with models that other companies run. When you ask it something, or it does a job you set up,
          Spectra&apos;s servers send them what that needs: your message, the conversation, and the parts of your artifacts, files,
          calendar, school tasks or mail it reads for it. They aren&apos;t sent your password, or the keys of accounts you
          connected.
        </p>
        <p>
          These companies are Anthropic, and OpenRouter, which passes a request on to the company that runs the model:
          Amazon Web Services or OpenAI. For searching by meaning, the text of your artifacts goes to OpenAI through
          OpenRouter. When Spectra AI searches the web, the search goes to Parallel through OpenRouter.
        </p>
        <p>
          So that it can go on where it was, Spectra keeps Spectra AI&apos;s own record of a conversation, encrypted, for up to
          30 days after the last message. It is deleted with the thread or your account.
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

      <LegalSection title="GitHub">
        <p>
          When you connect GitHub, Spectra learns your user name, your name and the email address GitHub gives for your
          commits. It can reach only the repositories you choose on GitHub&apos;s own page. Spectra uses this to bring a
          repository to your computer, to send your commits, to open pull requests, and to read and write issues and the
          results of checks, when you ask for it or press the button for it.
        </p>
        <p>
          The files of a code project stay in its folder on your computer and on GitHub. Spectra keeps the
          project&apos;s name, which repository it belongs to and what you say in its chat. The key GitHub gives Spectra is stored encrypted, lasts
          eight hours at a time and is renewed on Spectra&apos;s servers. Your computer is lent it for one request to GitHub at a time and
          doesn&apos;t keep it, and no AI model is ever shown it. What Spectra reads from GitHub is sent to an AI model only
          for the request it was read for.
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

      <LegalSection id="codex-and-claude" title="Codex and Claude on your computer">
        <p>
          Spectra can use the Codex and Claude Code programs on your computer. Spectra is only the interface: the programs
          are made by OpenAI and Anthropic, and you use them with your own account, under their terms and privacy
          policies.
        </p>
        <p>
          You sign in through OpenAI&apos;s or Anthropic&apos;s own sign-in. If it gives you a code to paste, or you choose to use
          an API key, Spectra passes it straight to the program on your computer and doesn&apos;t keep it. The program keeps
          your sign-in. Spectra never reads, stores, sends or shares your password, sign-in tokens or saved keys, and your
          account is only used for your own Spectra. Spectra asks the program whether you are signed in, with what kind of
          plan, and how much of it is left, to show it to you.
        </p>
        <p>
          What you send, and the files it needs, go to the company you chose. Your conversation is kept in Spectra like any
          other thread, and a copy stays on your computer so it can continue. Deleting the thread for good deletes both, the copy as
          soon as that computer is on. What a command printed and what changed in a file stay on the computer; Spectra
          keeps one line for each step and the last few lines of what it printed.
        </p>
        <p>
          Spectra isn&apos;t made, endorsed by or a partner of OpenAI or Anthropic. Their use counts towards your own plan&apos;s
          limits or your own bill.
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
        <p>
          Disconnecting GitHub deletes the key and what Spectra knew of your GitHub account. Your projects and
          repositories stay as they are. To take Spectra off your GitHub account as well, open Applications in
          GitHub&apos;s settings.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
