import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/public-frame";

export const metadata: Metadata = {
  title: "Terms of Service · Spectra",
  description: "The terms for using Spectra.",
  alternates: { canonical: "https://spectra.ink/legal/terms" },
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      lead="These terms govern usage of Spectra services and features."
      related={[
        { href: "/legal/privacy", label: "Privacy Notice" },
        { href: "/legal/cookies", label: "Cookie Policy" },
      ]}
    >
      <LegalSection title="Acceptable use">
        <p>Use the platform for lawful educational activities. Do not misuse or abuse it, or try to get around these terms.</p>
      </LegalSection>

      <LegalSection title="User content">
        <p>You are responsible for content you submit. Upload only materials you are authorized to use.</p>
      </LegalSection>

      <LegalSection id="codex-and-claude" title="Codex and Claude on your computer">
        <p>
          Spectra can use the Codex and Claude Code programs on your computer. Spectra is only the interface: the programs
          are made by OpenAI and Anthropic, and you use them with your own account, under their terms and privacy
          policies.
        </p>
        <p>
          Use your own account, and don&apos;t share it with anyone through Spectra. What you use counts towards your own plan&apos;s
          limits or your own bill. Both can be wrong: check important answers, and what they change on your computer.
        </p>
        <p>
          Spectra isn&apos;t made, endorsed by or a partner of OpenAI or Anthropic. What Spectra keeps and what stays on your
          computer is in the <a href="/legal/privacy#codex-and-claude" className="underline underline-offset-2">Privacy Notice</a>.
        </p>
      </LegalSection>

      <LegalSection title="Service changes">
        <p>Features can evolve over time, including model availability, limits, and user interface behavior.</p>
      </LegalSection>

      <LegalSection title="Privacy and cookies">
        <p>Data handling is described in the Privacy Notice and Cookie Policy.</p>
      </LegalSection>
    </LegalPage>
  );
}
