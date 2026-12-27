"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Buttons, Lights } from "../outside/chrome";
import type { Os } from "../outside/os";
import appIcon from "./app-icon.svg";
import { Glyph, type GlyphName } from "./glyphs";
import { Apple, BinIcon, CalendarIcon, EdgeIcon, FileIcon, FinderIcon, FolderIcon, NotesIcon, SafariIcon, Windows, WordIcon, type FileKind } from "./marks";
import { Hills, Petals } from "./pictures";
import { TrayMenu, Tray, useTray } from "./tray";

/*
 * A Mac's desktop, or a Windows one: its picture, its bars, and the windows
 * on it. Drawn from the real ones, so nothing here follows Spectra's design.
 */

/* ---- The room it is drawn in -------------------------------------------- */

type Size = { from: number; width: number; height: number };

/** Draws the widest of `sizes` that its room has space for, scaled to fit. */
export function Fit({ sizes, children, className }: { sizes: Size[]; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(sizes[0]!.width);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const read = () => setRoom(node.clientWidth);
    read();
    const sized = new ResizeObserver(read);
    sized.observe(node);
    return () => sized.disconnect();
  }, []);
  const size = sizes.find(({ from }) => room >= from) ?? sizes.at(-1)!;
  const scale = room / size.width;
  return (
    <div ref={ref} className={className} data-fit={sizes.indexOf(size)} style={{ height: size.height * scale }}>
      <div className="dk-fit" style={{ width: size.width, height: size.height, transform: `scale(${scale})` }}>{children}</div>
    </div>
  );
}

/* ---- The desktop -------------------------------------------------------- */

const MENU = ["File", "Edit", "View", "Window", "Help"];

export function Computer({ os, app, dock = true, children, over }: { os: Os; /** The program in front, as a Mac names it. */ app: string; dock?: boolean; children: ReactNode; over?: ReactNode }) {
  const tray = useTray();
  return (
    <div className="dk-computer" data-os={os}>
      {os === "mac" ? <Hills /> : <Petals />}
      {os === "mac" ? (
        <div className="dk-menubar">
          <Apple size={15} />
          <b>{app}</b>
          {MENU.map((each) => <span key={each}>{each}</span>)}
          <span className="dk-menubar-end">
            <Tray os={os} tray={tray} />
            <Glyph of="battery" size={21} />
            <Glyph of="wifi" size={17} />
            <Glyph of="find" size={16} />
            <Glyph of="controls" size={17} />
            <span>Tue 2 Mar&ensp;18:42</span>
          </span>
        </div>
      ) : null}
      {children}
      {os === "mac" ? (
        dock ? (
          <div className="dk-dock" aria-hidden>
            <FinderIcon /><SafariIcon /><CalendarIcon /><NotesIcon />
            <span data-on=""><WordIcon tile /></span>
            <span data-on=""><AppIcon size={46} /></span>
            <i /><BinIcon />
          </div>
        ) : null
      ) : (
        <div className="dk-taskbar">
          <span className="dk-taskbar-middle" aria-hidden>
            <Windows size={24} colour />
            <span className="dk-taskbar-find"><Glyph of="find" size={15} />Search</span>
            <FolderIcon mac={false} size={25} /><EdgeIcon />
            <span data-on=""><WordIcon size={28} /></span>
            <span data-on=""><AppIcon size={26} /></span>
          </span>
          <span className="dk-taskbar-end">
            <Glyph of="chevronUp" size={14} />
            <Tray os={os} tray={tray} />
            <span><Glyph of="wifi" size={17} /><Glyph of="sound" size={17} /><Glyph of="battery" size={19} /></span>
            <span className="dk-taskbar-time">18:42<br />02/03/2027</span>
          </span>
        </div>
      )}
      {tray.open ? <TrayMenu os={os} tray={tray} /> : null}
      {over}
    </div>
  );
}

/** Spectra's own icon, as the dock and the taskbar have it. */
export const AppIcon = ({ size }: { size: number }) => <Image src={appIcon} alt="" width={size} height={size} unoptimized className="dk-app-icon" />;

/* ---- Windows on it ------------------------------------------------------ */

/** Spectra's own window: a plain title over the app itself. */
export function OwnWindow({ os, children }: { os: Os; children: ReactNode }) {
  return (
    <div className="dk-own" data-os={os}>
      <div className="dk-own-title">
        {os === "mac" ? <Lights /> : <AppIcon size={16} />}
        <b>Spectra</b>
        {os === "windows" ? <Buttons /> : null}
      </div>
      <div className="dk-own-page">{children}</div>
    </div>
  );
}

export type OnDisk = { id: string; name: string; kind: FileKind; fresh?: boolean };
const SIDE: Record<Os, [GlyphName, string][]> = {
  mac: [["airdrop", "AirDrop"], ["clock", "Recents"], ["apps", "Applications"], ["screen", "Desktop"], ["doc", "Documents"], ["down", "Downloads"]],
  windows: [["home", "Home"], ["picture", "Gallery"], ["screen", "Desktop"], ["down", "Downloads"], ["doc", "Documents"], ["picture", "Pictures"]],
};

/** A folder open in Finder or File Explorer. Each file is there to be opened. */
export function FolderWindow({ os, name, files, chosen, at = "Documents", onOpen, onClose }: { os: Os; name: string; /** Which place beside it is lit. */ at?: string; files: OnDisk[]; chosen?: string | null; onOpen?: (file: OnDisk) => void; onClose?: () => void }) {
  const mac = os === "mac";
  const side = (
    <div className="dk-folder-side">
      {mac ? <small>Favourites</small> : null}
      {SIDE[os].map(([glyph, words]) => (
        <span key={words} data-on={words === at ? "" : undefined}><Glyph of={glyph} size={16} />{words}</span>
      ))}
    </div>
  );
  return (
    <div className="dk-folder" data-os={os}>
      {mac ? (
        <>
          <div className="dk-folder-lights"><Lights /></div>
          {side}
          <div className="dk-folder-bar">
            <Glyph of="back" size={17} /><i><Glyph of="forward" size={17} /></i>
            <b>{name}</b>
            <Glyph of="grid" size={17} /><Glyph of="list" size={17} /><Glyph of="share" size={17} /><Glyph of="tag" size={17} /><Glyph of="find" size={17} />
          </div>
        </>
      ) : (
        <>
          <div className="dk-folder-tabs">
            <span><FolderIcon mac={false} size={16} />{name}<Glyph of="close" size={13} /></span>
            <Glyph of="add" size={15} />
            <Buttons onClose={onClose} />
          </div>
          <div className="dk-folder-address">
            <Glyph of="back" size={16} /><i><Glyph of="forward" size={16} /></i><Glyph of="up" size={16} /><Glyph of="reload" size={16} />
            <span><Glyph of="doc" size={15} />{at === name ? null : <><Glyph of="chevron" size={12} />{at}</>}<Glyph of="chevron" size={12} />{name}</span>
            <span data-find=""><u>Search {name}</u><Glyph of="find" size={15} /></span>
          </div>
          <div className="dk-folder-bar">
            <span><Glyph of="addRound" size={17} />New<Glyph of="chevronDown" size={12} /></span><i />
            <Glyph of="cut" size={17} /><Glyph of="paste" size={17} /><Glyph of="rename" size={17} /><Glyph of="share" size={17} /><Glyph of="bin" size={17} /><i />
            <span><Glyph of="sort" size={17} />Sort<Glyph of="chevronDown" size={12} /></span><span><Glyph of="list" size={17} />View<Glyph of="chevronDown" size={12} /></span><Glyph of="more" size={17} />
          </div>
          {side}
        </>
      )}
      <ul className="dk-folder-files">
        {files.map((file) => (
          <li key={file.id} data-file={file.id} data-on={chosen === file.id ? "" : undefined} data-fresh={file.fresh || undefined}>
            <button type="button" onClick={() => onOpen?.(file)}>
              <FileIcon kind={file.kind} />
              <span>{file.name}<wbr />.{file.kind}</span>
            </button>
          </li>
        ))}
      </ul>
      {mac ? null : <div className="dk-folder-foot">{files.length} items</div>}
    </div>
  );
}

export const place = (x: number, y: number, width: number, height: number) => ({ "--x": `${x}px`, "--y": `${y}px`, "--w": `${width}px`, "--h": `${height}px` }) as CSSProperties;
