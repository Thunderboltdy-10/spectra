import type { EnvelopeWire, MailboxWire } from "../../../../../convex/mail";
import { fn } from "@/features/spectra/showcase/showcase-provider";
import type { ShowcaseMutation, ShowcaseQuery } from "@/features/spectra/showcase/showcase-client";
import { LAB_REPORT } from "../how-it-works/how-works";
import type { Provider } from "./outside";

/*
 * Their mail. Outlook's inbox is one list both Outlook and Spectra are drawn
 * from: Spectra's Mail asks Microsoft for it itself, so it is answered here the
 * way Microsoft would. With Gmail, Spectra sends, and what is sent is in Sent.
 */

export type Mail = { id: string; from: string; address: string; subject: string; words: string[]; at: number; read: boolean; flagged?: boolean };
export type Sent = { id: string; to: string; subject: string; words: string; carried?: string; at: number };

const MINUTE = 60_000;
const START = Date.now();
export const INBOX: Mail[] = [
  { id: "coach", from: "Football club", address: "club@example.com", subject: "Training is on pitch 2", words: ["Hi all,", "Training is on pitch 2 this week. Same time, 5 pm.", "Bring water and a warm top."], at: START - 48 * MINUTE, read: false },
  { id: "library", from: "School library", address: "library@example.com", subject: "Your book is due back", words: ["Hello,", "The Weimar Republic is due back this week. You can keep it for one more week if you ask at the desk."], at: START - 190 * MINUTE, read: true },
  { id: "drama", from: "Drama club", address: "drama@example.com", subject: "Tickets for the winter play", words: ["Hi,", "You can take two tickets each. Pick them up from the hall at lunch."], at: START - 26 * 60 * MINUTE, read: true },
  { id: "maya", from: "Maya", address: "maya@example.com", subject: "Photos from the field trip", words: ["Here they are!", "The ones by the river came out best."], at: START - 30 * 60 * MINUTE, read: true },
  { id: "print", from: "Print room", address: "print@example.com", subject: "Your poster is ready", words: ["Your A2 poster is printed and ready to collect."], at: START - 51 * 60 * MINUTE, read: true },
];
export const ARRIVES: Mail = { id: "leo", from: "Leo", address: "leo@example.com", subject: "Yeast results for the report", words: ["Hey,", "I timed the last tube again and it gave 2.3 cm³ at 55 °C. That is the same as yours, so we can use it.", "Shall we do the graph tomorrow after school?"], at: START, read: false };
export const SENT: Sent[] = [
  { id: "s1", to: "Maya", subject: "Notes from Tuesday", words: "Here are my notes, tell me if I missed something.", at: START - 27 * 60 * MINUTE },
  { id: "s2", to: "Football club", subject: "Re: Saturday's match", words: "I can come, and I can bring the spare bibs.", at: START - 52 * 60 * MINUTE },
  { id: "s3", to: "School library", subject: "Keeping my book for a week", words: "Could I keep The Weimar Republic until next Friday?", at: START - 76 * 60 * MINUTE },
  { id: "s4", to: "Leo", subject: "Re: Lab on Thursday", words: "I will bring the yeast and the sugar.", at: START - 98 * 60 * MINUTE },
];
export const WRITTEN = "Hi Leo, here is my lab report.";
export const ADDED = " Can you check the graph before Friday?";

const GRAPH = "https://graph.microsoft.com/v1.0";
const TOKEN = "/api/spectra/mail/token";
const FOLDERS = [["inbox", "Inbox"], ["sentitems", "Sent"], ["drafts", "Drafts"], ["archive", "Archive"], ["junkemail", "Junk"], ["deleteditems", "Trash"]] as const;
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });

export class Post {
  inbox: Mail[] = INBOX;
  sent: Sent[] = SENT;
  private version = 1;
  private draft = 1;
  private envelope: EnvelopeWire & { bodyHtml: string };
  private listeners = new Set<() => void>();
  private readonly connection: string;

  constructor(readonly provider: Provider) {
    this.connection = `cn-${provider}`;
    this.envelope = this.fresh();
  }

  on = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private told() {
    this.version += 1;
    for (const listener of [...this.listeners]) listener();
  }

  /** The mail as it is when the story begins again. */
  again() {
    this.inbox = INBOX;
    this.sent = SENT;
    this.draft += 1;
    this.envelope = this.fresh();
    this.told();
  }
  arrive(mail: Mail) {
    this.inbox = [mail, ...this.inbox];
    this.told();
  }
  change(id: string, to: Partial<Mail>) {
    this.inbox = this.inbox.map((mail) => (mail.id === id ? { ...mail, ...to } : mail));
    this.told();
  }

  private fresh() {
    return {
      id: `cn-draft-${this.draft}`,
      connectionId: this.connection,
      to: [{ name: "Leo", address: "leo@example.com" }],
      cc: [],
      bcc: [],
      subject: "Yeast lab report",
      preview: WRITTEN,
      bodyHtml: `<p>${WRITTEN}</p>`,
      attachments: [{ workId: LAB_REPORT._id, title: LAB_REPORT.title }],
      state: "draft",
      origin: "person",
      attempts: 0,
      updatedAt: Date.now() - 4 * MINUTE,
    } as unknown as EnvelopeWire & { bodyHtml: string };
  }

  /** What is written in the email so far, when it was not a person who typed it. */
  write(words: string) {
    this.envelope = { ...this.envelope, bodyHtml: `<p>${words}</p>` };
  }
  /** It goes, and is in Sent. */
  send() {
    const { subject, bodyHtml, to, attachments } = this.envelope;
    const at = Date.now();
    this.envelope = { ...this.envelope, state: "sent", sentAt: at } as typeof this.envelope;
    this.sent = [{ id: `sent-${at}`, to: to[0]?.name ?? to[0]?.address ?? "", subject, words: bodyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), carried: attachments[0]?.title, at }, ...this.sent];
    this.told();
    return at;
  }

  readonly queries: Record<string, ShowcaseQuery> = {
    [fn("orgTree", "placementForSource")]: ({ sourceId }) => ({ node: { nodeId: `node-${String(sourceId)}`, kind: "work", name: LAB_REPORT.title, typeKey: "document", sourceId }, ancestors: [] }),
    [fn("mail", "boxes")]: () => [this.box()],
    [fn("mail", "folderCounts")]: () => ({ drafts: this.envelope.state === "draft" ? 1 : 0, scheduled: 0 }),
    [fn("mail", "lanes")]: () => [],
    [fn("mail", "envelopes")]: ({ folder }) => {
      const mine = folder === "drafts" ? "draft" : folder;
      return this.provider === "google" && this.envelope.state === mine ? [this.envelope] : [];
    },
    [fn("mail", "envelope")]: ({ id }) => (id === this.envelope.id ? this.envelope : null),
  };
  readonly mutations: Record<string, ShowcaseMutation> = {
    [fn("mail", "saveDraft")]: ({ id, ...rest }) => {
      if (id === this.envelope.id) this.envelope = { ...this.envelope, ...rest, updatedAt: Date.now() } as typeof this.envelope;
    },
    [fn("mail", "send")]: () => ({ status: "sent", sendAt: this.send() }),
    [fn("mail", "noteUnread")]: () => null,
    [fn("mail", "checkOnOpen")]: () => null,
    [fn("mailStore", "keepOlder")]: () => null,
  };

  private box() {
    return {
      id: `box-${this.connection}`,
      connectionId: this.connection,
      provider: this.provider,
      address: "you@example.com",
      nickname: this.provider === "google" ? "Gmail" : "Outlook",
      colour: "blue",
      state: this.provider === "google" ? "send_only" : "active",
      unread: this.inbox.filter(({ read }) => !read).length,
      version: this.version,
      signature: "",
      isDefault: true,
      sorting: false,
      sortingSince: null,
    } as unknown as MailboxWire;
  }

  /** Answers what Spectra's Mail asks Microsoft, for as long as the scene is on the page. */
  answer() {
    const before = window.fetch;
    const mine: typeof window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes(TOKEN) && url.includes(this.connection)) return json({ accessToken: "showcase" });
      return url.startsWith(GRAPH) ? this.graph(new URL(url), init) : before(input, init);
    };
    window.fetch = mine;
    return () => {
      if (window.fetch === mine) window.fetch = before;
    };
  }
  private graph(url: URL, init?: RequestInit) {
    const path = decodeURIComponent(url.pathname.replace("/v1.0", ""));
    const folder = ([id, displayName]: (typeof FOLDERS)[number]) => ({ id: `folder-${id}`, displayName, unreadItemCount: id === "inbox" ? this.inbox.filter(({ read }) => !read).length : 0, totalItemCount: id === "inbox" ? this.inbox.length : 0 });
    if (path === "/$batch") return json({ responses: FOLDERS.map((each) => ({ id: each[0], status: 200, body: folder(each) })) });
    if (path === "/me/mailFolders") return json({ value: FOLDERS.map(folder) });
    const one = /^\/me\/messages\/([^/]+)(\/attachments)?/.exec(path);
    if (one?.[2]) return json({ value: [] });
    const mail = one && this.inbox.find(({ id }) => id === one[1]);
    if (mail && init?.method === "PATCH") {
      const { isRead, flag } = JSON.parse(String(init.body)) as { isRead?: boolean; flag?: { flagStatus: string } };
      this.change(mail.id, { ...(isRead === undefined ? {} : { read: isRead }), ...(flag ? { flagged: flag.flagStatus === "flagged" } : {}) });
      return json(this.message(mail));
    }
    if (mail) return json(this.message(mail));
    const inbox = /^\/me\/mailFolders\/(folder-)?inbox\/messages/.test(path);
    const wanted = url.searchParams.get("$filter") ?? "";
    return json({ value: (inbox || wanted.includes("flagged") ? this.inbox : []).filter((each) => (wanted.includes("isRead eq false") ? !each.read : wanted.includes("flagged") ? each.flagged : true)).map((each) => this.message(each)) });
  }
  private message({ id, from, address, subject, words, at, read, flagged }: Mail) {
    return {
      id,
      conversationId: `with-${id}`,
      subject,
      from: { emailAddress: { name: from, address } },
      toRecipients: [{ emailAddress: { name: "You", address: "you@example.com" } }],
      receivedDateTime: new Date(at).toISOString(),
      bodyPreview: words.join(" "),
      isRead: read,
      hasAttachments: false,
      inferenceClassification: "focused",
      flag: { flagStatus: flagged ? "flagged" : "notFlagged" },
      body: { contentType: "html", content: words.map((line) => `<p>${line}</p>`).join("") },
    };
  }
}
