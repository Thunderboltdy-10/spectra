"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { PanelTabs } from "@/components/ui/side-panel";
import { SubPage } from "@/components/ui/sub-page";
import { PROFILE_PAGES, type ProfilePage } from "./profile-pages";

/* The profile's frame: one header, its sub-pages as tabs, and the sub-page under them. Each tab is an address. */
export function ProfileFrame({ current, children }: { current: ProfilePage; children: ReactNode }) {
  const router = useRouter();
  const page = PROFILE_PAGES.find((entry) => entry.id === current) ?? PROFILE_PAGES[0]!;

  return (
    <div className="spectra-wave-y spectra-page-scroll relative isolate h-full min-h-0 flex-1 overflow-y-auto" data-spectra-app-surface="true">
      <PageBody className="profile-page">
        <PageHeader title="Profile" lifeKey="Profile" description={page.description} />
        <PanelTabs
          label="Profile pages"
          tabs={PROFILE_PAGES}
          value={current}
          onChange={(id) => {
            const next = PROFILE_PAGES.find((entry) => entry.id === id);
            if (next && next.id !== current) router.push(next.href, { scroll: false });
          }}
          className="profile-tabs"
        />
        <SubPage
          group="profile"
          id={current}
          order={PROFILE_PAGES.indexOf(page)}
          className="profile-sub"
          data-profile-page={current}
          data-spectra-section={current === "profile" ? "passport" : current.slice("profile.".length)}
        >
          {children}
        </SubPage>
      </PageBody>
    </div>
  );
}
