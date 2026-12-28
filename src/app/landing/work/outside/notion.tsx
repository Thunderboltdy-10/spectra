import type { ReactNode } from "react";

/* A page in Notion, with its sidebar and bar, as it is in a browser. */

const Line = ({ size = 18, children }: { size?: number; children: ReactNode }) => (
  <svg viewBox="0 0 20 20" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
const Search = () => <Line><circle cx="8.800" cy="8.800" r="5.300" /><path d="m12.800 12.800 3.700 3.700" /></Line>;
const House = () => <Line><path d="M3.500 8.600 10 3.300l6.500 5.300v7.100a1 1 0 0 1-1 1h-3.700v-4.500H8.200v4.500H4.500a1 1 0 0 1-1-1z" /></Line>;
const Inbox = () => <Line><path d="M3.200 11.500 5 4.700a1 1 0 0 1 1-.7h8a1 1 0 0 1 1 .7l1.800 6.800v3.500a1 1 0 0 1-1 1H4.200a1 1 0 0 1-1-1zM3.200 11.500h4a2.800 2.800 0 0 0 5.600 0h4" /></Line>;
const Spark = () => <Line><path d="M6 7.500v1M14 7.500v1M10 7.500v3.500H9M7.300 13.600c1.700 1 3.700 1 5.400 0M3.800 4.900c.8-1.500 2.300-1.700 3.400-.9M12.800 4c1.100-.8 2.600-.6 3.400.9" /></Line>;
const Fold = () => <Line><path d="m10.500 5.500-4.500 4.500 4.500 4.500M15 5.500 10.500 10l4.500 4.500" /></Line>;
const Star = () => <Line><path d="m10 3.300 2 4.300 4.700.6-3.400 3.200.9 4.700L10 13.800l-4.200 2.300.9-4.700-3.400-3.200 4.700-.6z" /></Line>;
const Talk = () => <Line><path d="M4 4.500h12a1 1 0 0 1 1 1v7.500a1 1 0 0 1-1 1h-5.500L7 17v-3H4a1 1 0 0 1-1-1V5.500a1 1 0 0 1 1-1z" /></Line>;
const Dots = () => <Line><path d="M4.500 10h.01M10 10h.01M15.500 10h.01" strokeWidth="2.400" /></Line>;

export type NotionEntry = { id: string; name: string; icon: string };

export const Notion = ({ pages, at, onPick, children }: { pages: NotionEntry[]; at: string; onPick: (id: string) => void; children: ReactNode }) => {
  const here = pages.find(({ id }) => id === at)!;
  return (
    <div className="nx">
      <nav aria-label="Notion">
        <p className="nx-who"><i>Y</i><b>Your Notion</b><Fold /></p>
        <p><Search />Search</p>
        <p><House />Home</p>
        <p><Spark />Notion AI</p>
        <p><Inbox />Inbox</p>
        <small>Private</small>
        {pages.map(({ id, name, icon }) => <button key={id} type="button" aria-current={id === at || undefined} onClick={() => onPick(id)}><span aria-hidden>{icon}</span>{name}</button>)}
      </nav>
      <div className="nx-main">
        <p className="nx-bar"><span aria-hidden>{here.icon}</span>{here.name}<small>Edited just now</small><b>Share</b><Talk /><Star /><Dots /></p>
        <div className="nx-page">
          <span className="nx-icon" aria-hidden>{here.icon}</span>
          {children}
        </div>
      </div>
    </div>
  );
};
