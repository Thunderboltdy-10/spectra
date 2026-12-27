"use client";

import { F, G, type GoogleGlyph } from "./glyphs";
import { AppIcon } from "./icons";
import type { Mail, Sent } from "./post";

/* Gmail's Sent with an email opened from it, and Outlook's inbox, as they are on the web. */

const hour = (at: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at);
const day = (at: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, options).format(at);
const today = (at: number) => new Date(at).toDateString() === new Date().toDateString();
const Gs = ({ of }: { of: GoogleGlyph[] }) => of.map((name) => <span key={name} className="cn-round"><G of={name} /></span>);

export function Gmail({ sent, open, onOpen }: { sent: Sent[]; open: string | null; onOpen: (id: string | null) => void }) {
  const mail = sent.find(({ id }) => id === open);
  return (
    <div className="cn-gm">
      <header aria-hidden><Gs of={["menu"]} /><AppIcon of="gmail" size={30} /><b>Gmail</b><span className="cn-gm-search"><G of="search" />in:sent</span><span className="cn-you">Y</span></header>
      <main>
        {mail ? (
          <>
            <p className="cn-gm-tools"><button type="button" aria-label="Back to Sent" className="cn-round" onClick={() => onOpen(null)}><G of="back" /></button><Gs of={["archive", "bin", "unread", "snooze", "more"]} /></p>
            <article>
              <h4>{mail.subject}<small>Sent</small></h4>
              <div className="cn-gm-who"><i>Y</i><p><b>You</b> <span>&lt;you@example.com&gt;</span><br /><span>to {mail.to}<G of="down" size={16} /></span></p><time>{hour(mail.at)}</time><G of="star" size={18} /><G of="reply" size={18} /></div>
              <div className="cn-gm-words"><p>{mail.words}</p>{mail.carried ? <><p>Sent from Spectra:</p><ul><li><u>{mail.carried}</u></li></ul></> : null}</div>
            </article>
          </>
        ) : (
          <>
            <p className="cn-gm-tools" aria-hidden><i /><Gs of={["down", "more"]} /><small>1–{sent.length} of {sent.length}</small></p>
            <ul>
              {sent.map((each) => (
                <li key={each.id} data-mail={each.id} data-new={each.carried ? "" : undefined}>
                  <button type="button" onClick={() => onOpen(each.id)}><i /><G of="star" size={18} /><b>To: {each.to}</b><span>{each.subject}<em> - {each.words}</em></span><time>{today(each.at) ? hour(each.at) : day(each.at, { day: "numeric", month: "short" })}</time></button>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}

export function OutlookInbox({ inbox, at, onOpen, onFlag }: { inbox: Mail[]; at: string | null; onOpen: (id: string) => void; onFlag: (id: string, on: boolean) => void }) {
  return (
    <div className="cn-ol">
      <header aria-hidden><F of="launcher" /><b>Outlook</b><span><F of="search" size={16} />Search</span><span className="cn-you">Y</span></header>
      <nav aria-hidden><span data-on=""><F of="mailOn" /></span><F of="cal" /><F of="people" /><F of="todo" /></nav>
      <main>
        <h4 aria-hidden><b>Focused</b><span>Other</span><F of="filter" size={18} /><F of="sort" size={18} /></h4>
        <ul>
          {inbox.map((mail) => (
            <li key={mail.id} data-mail={mail.id} data-unread={!mail.read || undefined} data-on={mail.id === at || undefined}>
              <button type="button" onClick={() => onOpen(mail.id)}>
                <i>{mail.from[0]}</i>
                <span><b>{mail.from}</b><strong>{mail.subject}<time>{today(mail.at) ? hour(mail.at) : day(mail.at, { weekday: "short", hour: "numeric", minute: "2-digit" }).replace(",", "")}</time></strong><em>{mail.words.join(" ")}</em></span>
              </button>
              <button type="button" className="cn-ol-flag" data-flagged={mail.flagged || undefined} aria-label={mail.flagged ? `Remove the flag from ${mail.subject}` : `Flag ${mail.subject}`} onClick={() => onFlag(mail.id, !mail.flagged)}><F of="flag" size={16} /></button>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
