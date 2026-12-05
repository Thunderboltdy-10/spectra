import type { MailboxWire } from "../../../../../convex/mail";

/*
 * The provider's own mark (Gmail's M, Outlook's O), drawn in its own colours
 * so an account reads at a glance. Spectra's glyphs stay the fallback for
 * anything else.
 */

export function ProviderMark({ provider, size = 14, className }: { provider: MailboxWire["provider"]; size?: number; className?: string }) {
  if (provider === "microsoft")
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={className} style={{ flexShrink: 0 }}>
        <path fill="#0A64C2" d="M9 4.5h11a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H9z" />
        <path fill="#28A8EA" d="M9 4.5h12.5v6.6L15.2 15 9 11.1z" />
        <path fill="#0078D4" d="M9 11.1l6.2 3.9 6.3-3.9v6.9a1.5 1.5 0 0 1-1.5 1.5H9z" />
        <rect x="2.5" y="7" width="10" height="10" rx="1.6" fill="#0F5BB5" />
        <ellipse cx="7.5" cy="12" rx="2.45" ry="2.85" fill="none" stroke="#fff" strokeWidth="1.55" />
      </svg>
    );
  return (
    <svg width={size} height={size} viewBox="52 42 88 66" aria-hidden className={className} style={{ flexShrink: 0 }}>
      <path fill="#4285F4" d="M58 108h14V74L52 59v43c0 3.32 2.69 6 6 6" />
      <path fill="#34A853" d="M120 108h14c3.32 0 6-2.69 6-6V59l-20 15" />
      <path fill="#FBBC04" d="M120 48v26l20-15v-8c0-7.42-8.47-11.65-14.4-7.2" />
      <path fill="#EA4335" d="M72 74V48l24 18 24-18v26L96 92" />
      <path fill="#C5221F" d="M52 51v8l20 15V48l-5.6-4.2c-5.94-4.45-14.4-.22-14.4 7.2" />
    </svg>
  );
}

/** What an account is called on a row: its nickname, or the provider when the nickname is only the address. */
export const boxName = (box: Pick<MailboxWire, "nickname" | "address" | "provider">) =>
  box.nickname && box.nickname.toLowerCase() !== box.address.toLowerCase() ? box.nickname : box.provider === "microsoft" ? "Outlook" : "Gmail";
