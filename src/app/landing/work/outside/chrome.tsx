import type { ReactNode } from "react";
import { Web } from "./marks";
import type { Os } from "./os";

/** A Mac window's three buttons. With `onClose` the red one closes it. */
export const Lights = ({ onClose }: { onClose?: () => void }) =>
  onClose ? <span className="wx-lights"><button type="button" aria-label="Close" onClick={onClose} /><i /><i /></span> : <span className="wx-lights" aria-hidden><i /><i /><i /></span>;

/** A Windows window's three buttons. */
export function Buttons({ onClose }: { onClose?: () => void }) {
  const cross = <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden><path d="m.5.5 9 9m0-9-9 9" /></svg>;
  return (
    <span className="wx-buttons">
      <i><svg viewBox="0 0 10 10" width="10" height="10" aria-hidden><path d="M0 5h10" /></svg></i>
      <i><svg viewBox="0 0 10 10" width="10" height="10" aria-hidden><rect x=".5" y=".5" width="9" height="9" rx="1.4" /></svg></i>
      {onClose ? <button type="button" aria-label="Close" onClick={onClose}>{cross}</button> : <i>{cross}</i>}
    </span>
  );
}

/** ManageBac's own icon, as it stands in a browser tab. */
export const ManageBacMark = ({ size = 16 }: { size?: number }) => (
  <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden>
    <defs>
      <linearGradient id="wx-mb" x1="0" x2="1" y1="0" y2="1">
        <stop offset="0" stopColor="#fbc75d" />
        <stop offset="0.5" stopColor="#f79a72" />
        <stop offset="1" stopColor="#e84fa0" />
      </linearGradient>
    </defs>
    <circle cx="16" cy="16" r="16" fill="#2b0a30" />
    <path d="M7.4 21.2V11.4l3.9 5.4 3.9-5.4v9.8M18.9 11.6v9.4h3.3a2.6 2.6 0 0 0 .5-5.1 2.3 2.3 0 0 0-.7-4.3z M18.9 16h3" fill="none" stroke="url(#wx-mb)" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const TabFace = ({ name, mark }: { name: string; mark: ReactNode }) => (
  <>
    <svg className="wx-chrome-foot" viewBox="0 0 10 10" aria-hidden><path d="M10 0v10H0A10 10 0 0 0 10 0z" /></svg>
    {mark}
    <b>{name}</b>
    <Web icon="close" size={15} />
    <svg className="wx-chrome-foot" data-right="" viewBox="0 0 10 10" aria-hidden><path d="M0 0v10h10A10 10 0 0 1 0 0z" /></svg>
  </>
);
type Tab = { id: string; name: string; mark: ReactNode };

/** A window of Google Chrome. `tabs` are the ones open in it, each to be gone to; without them it has the one. */
export function Chrome({ tab, mark, host, path, tabs, at, onTab, os = "mac", children }: { tab: string; mark: ReactNode; host: string; path: string; tabs?: Tab[]; at?: string; onTab?: (id: string) => void; os?: Os; children: ReactNode }) {
  return (
    <div className="wx-chrome" data-os={os}>
      <div className="wx-chrome-strip">
        {os === "mac" ? <Lights /> : null}
        {tabs ? (
          <span className="wx-chrome-tabs" role="tablist" aria-label="Tabs">
            {tabs.map((each) => (
              <button key={each.id} type="button" role="tab" aria-selected={each.id === at} className="wx-chrome-tab" data-tab={each.id} onClick={() => onTab?.(each.id)}>
                <TabFace name={each.name} mark={each.mark} />
              </button>
            ))}
          </span>
        ) : (
          <span className="wx-chrome-tab">
            <TabFace name={tab} mark={mark} />
          </span>
        )}
        <span className="wx-chrome-add"><Web icon="plus" size={18} /></span>
        <span className="wx-chrome-find"><Web icon="tabs" size={18} /></span>
        {os === "windows" ? <Buttons /> : null}
      </div>
      <div className="wx-chrome-bar">
        <Web icon="back" />
        <span className="wx-chrome-off"><Web icon="forward" /></span>
        <Web icon="reload" />
        <span className="wx-chrome-address">
          <i><Web icon="tune" size={15} /></i>
          <span><b>{host}</b>{path}</span>
          <Web icon="star" size={18} />
        </span>
        <Web icon="puzzle" size={19} />
        <span className="wx-chrome-me">Y</span>
        <Web icon="dots" />
      </div>
      <div className="wx-chrome-page">{children}</div>
    </div>
  );
}
