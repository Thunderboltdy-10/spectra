import { lazy, Suspense, useEffect, useSyncExternalStore, type ReactNode } from "react";
import type { SpectraShell as LibraryPage } from "../../pages/spectra-shell";
import LibraryLoading from "@/app/(app)/library/loading";
import { settingsHref } from "../../app-map";
import { prepareStudio } from "../../components/artifact-studio-part";
import { readyPart } from "../../shell/ready-part";
import { HOME_PATH } from "../../chat/home-routes";
import { calendarViewOf } from "../../calendar/domain/views";
import { workspaceHref } from "../../pages/shell-location";
import { isSettingsSection, settingsSectionFor } from "../../settings/settings-sections";
import { isLibraryTarget } from "../../today/home-route";
import { Button } from "@/components/ui/button";
import { heldPage, type HeldPage } from "../reach";
import { go, listen, routeNow, setHeld } from "./address";
import { openInSpectra } from "./host";
import { viewer } from "./session";

/*
 * Spectra's own pages at Spectra's own addresses, each the component the app
 * draws there (src/app/(app)). A page's file fetches nothing of its own, so
 * what is repeated here is only which component an address means. The app's
 * membership check is the account gate's here: nobody connects without a school.
 */

const ChatShell = readyPart(() => import("../../pages/chat-shell").then((page) => page.ChatShell), LibraryLoading);
const SpectraShell = readyPart<NonNullable<Parameters<typeof LibraryPage>[0]>>(() => import("../../pages/spectra-shell").then((page) => page.SpectraShell), LibraryLoading);

setHeld((pathname) => heldPage(pathname) !== null);

/** The parts an opening at this address needs, read while the sign-in is on its way. */
export async function preparePage(route: string) {
  const { pathname } = new URL(route, "https://spectra");
  if (pathname.startsWith("/library/")) await Promise.all([SpectraShell.prepare(), prepareStudio()]);
  else if (pathname.startsWith("/library") || pathname.startsWith("/workspace")) await SpectraShell.prepare();
  else if (pathname.startsWith("/home")) await ChatShell.prepare();
}
const CalendarApplication = lazy(() => import("../../calendar/ui/calendar-application").then((page) => ({ default: page.CalendarApplication })));
const TasksApplication = lazy(() => import("../../calendar/ui/tasks-application").then((page) => ({ default: page.TasksApplication })));
const MailApplication = lazy(() => import("../../mail/ui/mail-application").then((page) => ({ default: page.MailApplication })));
const SchoolPage = lazy(() => import("../../school/school-page").then((page) => ({ default: page.SchoolPage })));
const ConnectionsFrame = lazy(() => import("../../connections/connections-frame").then((page) => ({ default: page.ConnectionsFrame })));
const ConnectionsOverview = lazy(() => import("../../connections/connections-overview").then((page) => ({ default: page.ConnectionsOverview })));
const DevicesPage = lazy(() => import("../../devices/devices-page").then((page) => ({ default: page.DevicesPage })));
const SettingsApplication = lazy(() => import("../../settings/ui/settings-application").then((page) => ({ default: page.SettingsApplication })));
const ProfileFrame = lazy(() => import("../../profile/profile-frame").then((page) => ({ default: page.ProfileFrame })));
const ProfileShell = lazy(() => import("../../profile/profile-shell").then((page) => ({ default: page.ProfileShell })));
const ActivityPage = lazy(() => import("../../profile/activity-page").then((page) => ({ default: page.ActivityPage })));
const AccountSection = lazy(() => import("../../profile/account-section").then((page) => ({ default: page.AccountSection })));
const AssignmentPage = lazy(() => import("../../sharing/assignment-page").then((page) => ({ default: page.AssignmentPage })));
const SentCopyReader = lazy(() => import("../../sharing/sent-copy-reader").then((page) => ({ default: page.SentCopyReader })));
const AgentLibraryShell = lazy(() => import("../../pages/agent-library-shell").then((page) => ({ default: page.AgentLibraryShell })));
const AgentPage = lazy(() => import("../../agents/page/agent-page").then((page) => ({ default: page.AgentPage })));

/** The key that opens a mailbox can also send from it, so a connection that only reads doesn't get one. */
function MailElsewhere() {
  return (
    <div className="host-note">
      <h1>Mail opens in Spectra itself</h1>
      <p>This connection can only read, and opening a mailbox here would let it send too. The chat can still read your mail when you ask it to.</p>
      <Button variant="primary" onClick={() => openInSpectra("/mail")}>
        Open mail
      </Button>
    </div>
  );
}

function Moved({ to }: { to: string }) {
  useEffect(() => go(to, { replace: true }), [to]);
  return null;
}

const settings = (asked: string) => (isSettingsSection(asked) ? <SettingsApplication initialSection={asked} /> : <Moved to={settingsHref(settingsSectionFor(asked))} />);

type Asked = { /** What the address names: an artifact, an agent, a section. */ named?: string; query: URLSearchParams };

/** What the view draws for each page it holds (reach.ts). */
const SCREENS: Record<HeldPage, (asked: Asked) => ReactNode> = {
  home: () => <ChatShell />,
  library: () => <SpectraShell surface="library" />,
  "library.artifact": ({ named }) => <SpectraShell surface="library" initialArtifactId={named} />,
  "library.sent-copy": ({ named }) => <SentCopyReader sentCopyId={named!} />,
  assignment: ({ named, query }) => <AssignmentPage assignmentId={named!} handInId={query.get("handIn") ?? undefined} />,
  workspace: ({ named, query }) =>
    named ? <Moved to={workspaceHref(named)} /> : isLibraryTarget((key) => query.has(key)) ? <SpectraShell surface="workspace" /> : <Moved to={HOME_PATH} />,
  calendar: ({ query }) => {
    const when = Number(query.get("at"));
    return <CalendarApplication focusAt={when > 0 ? when : undefined} view={calendarViewOf(query.get("view") ?? undefined)} />;
  },
  "calendar.tasks": () => <TasksApplication />,
  mail: ({ query }) => {
    if (viewer()?.looking) return <MailElsewhere />;
    const email = query.get("email");
    return <MailApplication openEmail={email && /^[a-z0-9]{10,64}$/i.test(email) ? email : undefined} />;
  },
  school: () => <SchoolPage />,
  agents: () => <AgentLibraryShell />,
  "agents.agent": ({ named }) => <AgentPage agentId={named!} />,
  connections: () => <ConnectionsFrame current="connections"><ConnectionsOverview /></ConnectionsFrame>,
  devices: ({ query }) => <ConnectionsFrame current="devices"><DevicesPage embed={{ mode: "computers", device: query.get("device") ?? undefined }} /></ConnectionsFrame>,
  "connections.activity": () => <ConnectionsFrame current="connections.activity"><DevicesPage embed={{ mode: "activity" }} /></ConnectionsFrame>,
  "connections.settings": () => <ConnectionsFrame current="connections.settings"><DevicesPage embed={{ mode: "settings" }} /></ConnectionsFrame>,
  profile: () => <ProfileFrame current="profile"><ProfileShell /></ProfileFrame>,
  "profile.activity": () => <ProfileFrame current="profile.activity"><ActivityPage /></ProfileFrame>,
  "profile.account": () => <ProfileFrame current="profile.account"><AccountSection /></ProfileFrame>,
  settings: ({ named, query }) => settings(named ?? query.get("section") ?? "ai"),
};

/** An earlier address of a page leads to the one it has now, as in the app (next.config.ts). */
function movedFrom(pathname: string, query: URLSearchParams): string | null {
  if (pathname === "/timetable") return "/calendar?view=timetable";
  const tab = pathname === "/devices" ? query.get("tab") : null;
  return tab === "settings" || tab === "activity" ? `/connections/${tab}` : null;
}

/** The page at an address, and what keeps it mounted: the Library stays while works open and close in it. */
function pageAt(route: string): { key: string; page: ReactNode } {
  const { pathname, searchParams: query } = new URL(route, "https://spectra");
  const moved = movedFrom(pathname, query);
  if (moved) return { key: pathname, page: <Moved to={moved} /> };
  const id = heldPage(pathname) ?? "home";
  const [, named] = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const page = SCREENS[id]({ named, query });
  return { key: id === "library" || id === "library.artifact" ? "library" : id === "home" ? "home" : pathname, page };
}

export function Pages() {
  const { key, page } = pageAt(useSyncExternalStore(listen, routeNow));
  return (
    <Suspense key={key} fallback={key === "library" ? <LibraryLoading /> : <div className="h-full min-h-0" />}>
      {page}
    </Suspense>
  );
}
