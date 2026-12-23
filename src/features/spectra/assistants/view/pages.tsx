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
import { go, listen, routeNow } from "./address";

/*
 * Spectra's own pages at Spectra's own addresses, each the component the app
 * draws there (src/app/(app)). A page's file fetches nothing of its own, so
 * what is repeated here is only which component an address means. The app's
 * membership check is the account gate's here: nobody connects without a school.
 */

const ChatShell = readyPart(() => import("../../pages/chat-shell").then((page) => page.ChatShell), LibraryLoading);
const SpectraShell = readyPart<NonNullable<Parameters<typeof LibraryPage>[0]>>(() => import("../../pages/spectra-shell").then((page) => page.SpectraShell), LibraryLoading);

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
const AnalyticsShell = lazy(() => import("../../pages/analytics-shell").then((page) => ({ default: page.AnalyticsShell })));
const AccountSection = lazy(() => import("../../profile/account-section").then((page) => ({ default: page.AccountSection })));
const AssignmentPage = lazy(() => import("../../sharing/assignment-page").then((page) => ({ default: page.AssignmentPage })));
const SentCopyReader = lazy(() => import("../../sharing/sent-copy-reader").then((page) => ({ default: page.SentCopyReader })));
const AgentLibraryShell = lazy(() => import("../../pages/agent-library-shell").then((page) => ({ default: page.AgentLibraryShell })));
const AgentPage = lazy(() => import("../../agents/page/agent-page").then((page) => ({ default: page.AgentPage })));

function Moved({ to }: { to: string }) {
  useEffect(() => go(to, { replace: true }), [to]);
  return null;
}

const settings = (asked: string) => (isSettingsSection(asked) ? <SettingsApplication initialSection={asked} /> : <Moved to={settingsHref(settingsSectionFor(asked))} />);

function connections(rest: string | undefined, query: URLSearchParams): ReactNode {
  switch (rest) {
    case undefined:
      return <ConnectionsFrame current="connections"><ConnectionsOverview /></ConnectionsFrame>;
    case "activity":
      return <ConnectionsFrame current="connections.activity"><DevicesPage embed={{ mode: "activity" }} /></ConnectionsFrame>;
    case "computers":
      return <ConnectionsFrame current="devices"><DevicesPage embed={{ mode: "computers", device: query.get("device") ?? undefined }} /></ConnectionsFrame>;
    case "settings":
      return <ConnectionsFrame current="connections.settings"><DevicesPage embed={{ mode: "settings" }} /></ConnectionsFrame>;
    default:
      return <Moved to="/connections" />;
  }
}

function profile(rest: string | undefined): ReactNode {
  switch (rest) {
    case undefined:
      return <ProfileFrame current="profile"><ProfileShell /></ProfileFrame>;
    case "activity":
      return <ProfileFrame current="profile.activity"><AnalyticsShell /></ProfileFrame>;
    case "account":
      return <ProfileFrame current="profile.account"><AccountSection /></ProfileFrame>;
    default:
      return <Moved to="/connections" />;
  }
}

function devices(query: URLSearchParams) {
  const tab = query.get("tab");
  if (tab === "settings" || tab === "activity") return <Moved to={`/connections/${tab}`} />;
  return <Moved to={`/connections/computers${query.size ? `?${query}` : ""}`} />;
}

/** The page at an address, and what keeps it mounted: the Library stays while works open and close in it. */
function pageAt(route: string): { key: string; page: ReactNode } {
  const { pathname, searchParams: query } = new URL(route, "https://spectra");
  const [area = "home", ...rest] = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const [first] = rest;
  const at = (page: ReactNode) => ({ key: pathname, page });
  switch (area) {
    case "library":
      return { key: "library", page: <SpectraShell surface="library" initialArtifactId={first} /> };
    case "workspace":
      if (first) return at(<Moved to={workspaceHref(first)} />);
      if (!isLibraryTarget((key) => query.has(key))) return at(<Moved to={HOME_PATH} />);
      return at(<SpectraShell surface="workspace" />);
    case "calendar": {
      if (first === "tasks") return at(<TasksApplication />);
      const when = Number(query.get("at"));
      return at(<CalendarApplication focusAt={when > 0 ? when : undefined} view={calendarViewOf(query.get("view") ?? undefined)} />);
    }
    case "mail": {
      const email = query.get("email");
      return at(<MailApplication openEmail={email && /^[a-z0-9]{10,64}$/i.test(email) ? email : undefined} />);
    }
    case "school":
      return at(<SchoolPage />);
    case "managebac":
      return at(<Moved to="/school" />);
    case "connections":
      return at(connections(first, query));
    case "devices":
      return at(devices(query));
    case "settings":
      return at(settings(first ?? query.get("section") ?? "ai"));
    case "profile":
      return at(profile(first));
    case "analytics":
      return at(<Moved to="/profile/activity" />);
    case "assignments":
      if (first) return at(<AssignmentPage assignmentId={first} handInId={query.get("handIn") ?? undefined} />);
      break;
    case "shared":
      if (first) return at(<SentCopyReader sentCopyId={first} />);
      break;
    case "agents":
      return at(first ? <AgentPage agentId={first} /> : <AgentLibraryShell />);
  }
  return { key: "home", page: <ChatShell /> };
}

export function Pages() {
  const { key, page } = pageAt(useSyncExternalStore(listen, routeNow));
  return (
    <Suspense key={key} fallback={key === "library" ? <LibraryLoading /> : <div className="h-full min-h-0" />}>
      {page}
    </Suspense>
  );
}
