import type { ReactNode } from "react";

/* The marks of the two computers, and of the programs and files on them. */

const APPLE = "M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701";
export const Apple = ({ size = 16 }: { size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden><path d={APPLE} /></svg>;

const panes = (fill: string) => <g fill={fill}><rect x="1" y="1" width="8.5" height="8.5" rx=".8" /><rect x="10.5" y="1" width="8.5" height="8.5" rx=".8" /><rect x="1" y="10.5" width="8.5" height="8.5" rx=".8" /><rect x="10.5" y="10.5" width="8.5" height="8.5" rx=".8" /></g>;
export const Windows = ({ size = 16, colour = false }: { size?: number; colour?: boolean }) => (
  <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden>
    {colour ? <defs><linearGradient id="dk-win" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#5fc7f7" /><stop offset="1" stopColor="#0667c8" /></linearGradient></defs> : null}
    {panes(colour ? "url(#dk-win)" : "currentColor")}
  </svg>
);

/* ---- Files -------------------------------------------------------------- */

export type FileKind = "docx" | "xlsx" | "pptx" | "pdf" | "csv" | "md" | "apkg";
const LOOK: Record<FileKind, { letter: string; ink: string; deep: string; body: ReactNode }> = {
  docx: { letter: "W", ink: "#2b7cd3", deep: "#185abd", body: <path d="M18 17h20M18 23h20M18 29h20M18 35h13" stroke="#9cc3ec" strokeWidth="2.2" strokeLinecap="round" /> },
  pdf: { letter: "PDF", ink: "#e5252a", deep: "#c11a1f", body: <path d="M18 17h20M18 23h20M18 29h20M18 35h13" stroke="#e3c3c3" strokeWidth="2.2" strokeLinecap="round" /> },
  csv: { letter: "CSV", ink: "#4d9a6a", deep: "#2f7a4c", body: <path d="M17 17h5M26 17h5M35 17h4M17 23.5h5M26 23.5h5M35 23.5h4M17 30h5M26 30h5M35 30h4" stroke="#a9cdb7" strokeWidth="2.6" strokeLinecap="round" /> },
  md: { letter: "MD", ink: "#5d6470", deep: "#3f4550", body: <path d="M18 17h12M18 23h20M18 29h20M18 35h13" stroke="#c3c8d0" strokeWidth="2.2" strokeLinecap="round" /> },
  apkg: { letter: "★", ink: "#3f8fd6", deep: "#1f6fb8", body: <><rect x="17" y="15" width="17" height="12" rx="2" fill="#d5e6f6" /><rect x="22" y="22" width="17" height="12" rx="2" fill="#8fbde6" /></> },
  xlsx: { letter: "X", ink: "#21a366", deep: "#107c41", body: <path d="M17 16h22v20H17zM17 22.7h22M17 29.3h22M28 16v20" fill="none" stroke="#9ad3b3" strokeWidth="1.8" /> },
  pptx: { letter: "P", ink: "#d35230", deep: "#b7472a", body: <><circle cx="28" cy="25" r="9" fill="#f6c4b4" /><path d="M28 25V16a9 9 0 0 1 9 9z" fill="#e97f60" /></> },
};

/** A file as the computer shows it: a sheet of paper with its program's letter. */
export function FileIcon({ kind, size = 64 }: { kind: FileKind; size?: number }) {
  const { letter, ink, deep, body } = LOOK[kind];
  const wide = letter.length > 1 ? 12 + letter.length * 7 : 22;
  return (
    <svg className="dk-file-icon" viewBox="0 0 56 64" width={(size * 56) / 64} height={size} aria-hidden>
      <path d="M9 3h28l11 11v44a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z" fill="#fff" stroke="#cfd3da" />
      <path d="M37 3v8a3 3 0 0 0 3 3h8z" fill="#e9ecf1" stroke="#cfd3da" />
      {body}
      <rect x="2" y="40" width={wide} height="18" rx="3" fill={ink} />
      <rect x="2" y="40" width={wide} height="18" rx="3" fill={deep} opacity=".55" />
      <text x={2 + wide / 2} y={letter.length > 1 ? 53 : 53.8} fill="#fff" fontFamily="Segoe UI, system-ui, sans-serif" fontSize={letter.length > 1 ? 10.5 : 13} fontWeight="700" textAnchor="middle">{letter}</text>
    </svg>
  );
}

export const FolderIcon = ({ mac, size = 64 }: { mac: boolean; size?: number }) => (
  <svg viewBox="0 0 64 54" width={size} height={(size * 54) / 64} aria-hidden>
    {mac ? (
      <>
        <path d="M5 5h17c1.7 0 2.6.7 3.7 1.8L28.5 9.5H59a3.5 3.5 0 0 1 3.5 3.5v8h-61V8.5A3.5 3.5 0 0 1 5 5z" fill="#3f9fdc" />
        <path d="M1.5 17A3.5 3.5 0 0 1 5 13.5h54a3.5 3.5 0 0 1 3.5 3.5v30a3.5 3.5 0 0 1-3.5 3.5H5A3.5 3.5 0 0 1 1.5 47z" fill="#6cc4f5" />
        <path d="M5 13.5h54a3.5 3.5 0 0 1 3.5 3.5v1A3.5 3.5 0 0 0 59 14.5H5A3.5 3.5 0 0 0 1.5 18v-1A3.5 3.5 0 0 1 5 13.5z" fill="#a4dcfb" />
      </>
    ) : (
      <>
        <path d="M5 4h17.5c1.5 0 2.6.6 3.6 1.6L30 9.5h29A3.5 3.5 0 0 1 62.5 13v12h-61V7.5A3.5 3.5 0 0 1 5 4z" fill="#e8a317" />
        <path d="M1.5 47V19A3.5 3.5 0 0 1 5 15.5h20.5c1.3 0 2.3-.4 3.2-1.2l2.2-2c.8-.7 1.7-1 2.7-1H59a3.5 3.5 0 0 1 3.5 3.5V47a3.5 3.5 0 0 1-3.5 3.5H5A3.5 3.5 0 0 1 1.5 47z" fill="#fcd462" />
        <path d="M1.5 44v3A3.5 3.5 0 0 0 5 50.5h54a3.5 3.5 0 0 0 3.5-3.5v-3A3.5 3.5 0 0 1 59 47.5H5A3.5 3.5 0 0 1 1.5 44z" fill="#e3a92e" />
      </>
    )}
  </svg>
);

/* ---- Programs ----------------------------------------------------------- */

const Tile = ({ size, id, from, to, children }: { size: number; id: string; from: string; to: string; children: ReactNode }) => (
  <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden>
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={from} /><stop offset="1" stopColor={to} /></linearGradient></defs>
    <rect x="2" y="2" width="44" height="44" rx="10.5" fill={`url(#${id})`} />
    {children}
  </svg>
);
export const FinderIcon = ({ size = 46 }: { size?: number }) => (
  <Tile size={size} id="dk-finder" from="#e9f3fc" to="#d3e6f8">
    <path d="M26.5 2H12.5A10.5 10.5 0 0 0 2 12.5v23A10.5 10.5 0 0 0 12.5 46h16.3c-1.6-4.7-2.4-9.6-2.5-14.5H20C20.3 20.5 22.8 10.3 26.5 2z" fill="#1f9bf4" />
    <path d="M13.5 16v4.5M34.5 16v4.5" stroke="#10243c" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M11 31.5c7.5 6.5 18.5 6.5 26 0M26.5 2C22.8 10.3 20.3 20.5 20 31.5h6.3c.1 4.9.9 9.8 2.5 14.5" fill="none" stroke="#10243c" strokeWidth="1.8" strokeLinecap="round" />
  </Tile>
);
export const SafariIcon = ({ size = 46 }: { size?: number }) => (
  <Tile size={size} id="dk-safari" from="#fdfdfd" to="#e7e9ec">
    <circle cx="24" cy="24" r="17.5" fill="#1d8df0" />
    <circle cx="24" cy="24" r="15" fill="none" stroke="#fff" strokeWidth="2.4" strokeDasharray=".9 2.24" opacity=".85" />
    <path d="M35.5 12.5 26.2 26.2 21.8 21.8z" fill="#ff4a3d" /><path d="M12.5 35.5 21.8 21.8l4.4 4.4z" fill="#f4f6f8" />
  </Tile>
);
export const NotesIcon = ({ size = 46 }: { size?: number }) => (
  <Tile size={size} id="dk-notes" from="#fff" to="#f4f3ef">
    <path d="M12.5 2h23A10.5 10.5 0 0 1 46 12.5V15H2v-2.5A10.5 10.5 0 0 1 12.5 2z" fill="#fbcf3c" />
    <path d="M9 24h30M9 31h30M9 38h18" stroke="#cbc8c0" strokeWidth="1.6" />
  </Tile>
);
export const CalendarIcon = ({ size = 46 }: { size?: number }) => (
  <Tile size={size} id="dk-calendar" from="#fff" to="#f7f7f8">
    <text x="24" y="15" fill="#f0453a" fontFamily="var(--font-mac), system-ui" fontSize="8.5" fontWeight="600" textAnchor="middle">TUE</text>
    <text x="24" y="38.5" fill="#1d1d1f" fontFamily="var(--font-mac), system-ui" fontSize="24" textAnchor="middle">2</text>
  </Tile>
);
export const BinIcon = ({ size = 46 }: { size?: number }) => (
  <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden>
    <path d="M9 8h30l-3.5 34a4 4 0 0 1-4 3.5h-15a4 4 0 0 1-4-3.5z" fill="#f3f5f8" fillOpacity=".78" stroke="#fff" />
    <ellipse cx="24" cy="8" rx="15" ry="3.6" fill="#dfe4ea" stroke="#fff" />
    <path d="M16 15l2 25M24 15v26M32 15l-2 25" stroke="#c4cbd4" strokeWidth="1.2" />
  </svg>
);
/** Word's own icon. */
export const WordIcon = ({ size = 46, tile = false }: { size?: number; tile?: boolean }) => {
  const face = (
    <>
      <path d="M15 8h23a2.5 2.5 0 0 1 2.5 2.5V17h-28v-6.5A2.5 2.5 0 0 1 15 8z" fill="#41a5ee" /><path d="M12.5 17h28v7.5h-28z" fill="#2b7cd3" /><path d="M12.5 24.5h28V32h-28z" fill="#185abd" />
      <path d="M12.5 32h28v5.5A2.5 2.5 0 0 1 38 40H15a2.5 2.5 0 0 1-2.5-2.5z" fill="#103f91" /><rect x="5" y="14.5" width="19" height="19" rx="2" fill="#185abd" />
      <path d="m9 19 2.2 10L14.5 19l3.3 10L20 19" fill="none" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
    </>
  );
  return tile ? <Tile size={size} id="dk-word" from="#fff" to="#f1f3f6"><g transform="translate(4.6 4.2) scale(.82)">{face}</g></Tile> : <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden>{face}</svg>;
};
export const EdgeIcon = ({ size = 28 }: { size?: number }) => (
  <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden>
    <defs><linearGradient id="dk-edge" x1="0" x2="1" y1="0" y2=".6"><stop offset="0" stopColor="#1b9de2" /><stop offset="1" stopColor="#4fd98b" /></linearGradient></defs>
    <circle cx="24" cy="24" r="19.5" fill="#0d59a8" />
    <path d="M4.5 24C5.5 12 14 4.5 24.5 4.5c11 0 19 7.5 19 16.5 0 6.5-4.5 10-10 10-4 0-6-1.5-6-3 0-1 1.5-1.8 1.5-4.5 0-4-4-7.5-9.5-7.5-7 0-13 3-15 8z" fill="url(#dk-edge)" />
    <path d="M18.5 27c0 8 6 14.5 14.5 14.5 2 0 3.5-.4 5-1A19.5 19.5 0 0 1 4.6 26C6 19 11.5 16 17 16c1.3 0 2.5.2 3.6.6C19.3 19 18.5 23 18.5 27z" fill="#1267b8" />
  </svg>
);
