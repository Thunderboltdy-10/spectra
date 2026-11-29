"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { PanelTabs } from "@/components/ui/side-panel";
import { PROFILE_PAGES, profileHref, profilePageFromTab, type ProfilePage } from "./profile-pages";

/* The profile's frame: one header, its tabs, and the tab's page under them. */
export function ProfileFrame({ current, children }: { current: ProfilePage; children: ReactNode }) {
  const router = useRouter();
  const page = PROFILE_PAGES.find((entry) => entry.id === current) ?? PROFILE_PAGES[0];

  return (
    <div className="spectra-wave-y spectra-page-scroll relative isolate h-full min-h-0 flex-1 overflow-y-auto" data-spectra-app-surface="true">
      <PageBody className="profile-page">
        <PageHeader title="Profile" lifeKey="Profile" description={page.description} />
        <PanelTabs
          label="Profile pages"
          tabs={PROFILE_PAGES}
          value={current}
          onChange={(id) => {
            const next = profilePageFromTab(id);
            if (next !== current) router.push(profileHref(next), { scroll: false });
          }}
          className="profile-tabs"
        />
        <div className="profile-sub" key={current} data-profile-page={current} data-spectra-section={current}>
          {children}
        </div>
      </PageBody>
    </div>
  );
}
