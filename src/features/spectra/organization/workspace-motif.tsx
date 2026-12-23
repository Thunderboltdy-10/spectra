import { memo } from "react";
import { isWorkspaceMotif, motifOfName, type WorkspaceMotifKey } from "../../../../shared/workspace-motifs";

/*
 * What is engraved on a workspace's cover. Which one is `shared/workspace-motifs.ts`;
 * here is how each is drawn, worked out rather than traced, in lines only and in
 * the cover's own light. A rosette comes from the workspace's id, so no two are
 * alike and none ever changes.
 */

const W = 168;
const H = 84;
const at = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;

function curve(from: number, to: number, step: number, point: (t: number) => readonly [number, number]) {
  let path = "";
  for (let t = from; t <= to + step / 2; t += step) path += `${path ? "L" : "M"}${at(...point(t))}`;
  return path;
}
const ring = (x: number, y: number, r: number) => `M${at(x - r, y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const many = (count: number, draw: (index: number) => string) => Array.from({ length: count }, (_, index) => draw(index)).join("");

/** Fine lines, then the few that lead. */
type Motif = { fine: string; bold?: string };

const MOTIFS: Record<Exclude<WorkspaceMotifKey, "rosette">, () => Motif> = {
  maths: () => ({
    fine: many(11, (i) => `M${48 + i * 12} 0V${H}`) + many(7, (i) => `M40 ${6 + i * 12}H${W}`),
    bold: `M40 42H${W}M108 0V${H}` + curve(40, W, 2, (x) => [x, 42 - 27 * Math.sin((x - 108) / 13)]) + curve(74, 142, 2, (x) => [x, 74 - (x - 108) ** 2 / 15]),
  }),
  physics: () => ({
    fine: many(12, (i) => ring(82, 20, 6 + i * 8)) + many(12, (i) => ring(140, 64, 6 + i * 8)),
    bold: ring(82, 20, 2) + ring(140, 64, 2),
  }),
  chemistry: () => {
    const cell = (x: number, y: number, r: number) => many(6, (i) => `${i ? "L" : "M"}${at(x + r * Math.sin((i * Math.PI) / 3), y - r * Math.cos((i * Math.PI) / 3))}`) + "Z";
    const lattice = (r: number) => many(5, (row) => many(6, (col) => cell(62 + col * 25.98 + (row % 2) * 12.99, 2 + row * 22.5, r)));
    return { fine: lattice(15), bold: cell(126.95, 47, 15) + cell(126.95, 47, 10) + cell(152.93, 47, 15) };
  },
  biology: () => {
    const strand = (turn: number) => curve(36, W, 2, (x) => [x, 42 + 27 * Math.sin(x / 15 + turn)]);
    return { fine: many(26, (i) => { const x = 38 + i * 5.2; return `M${at(x, 42 + 27 * Math.sin(x / 15))}L${at(x, 42 - 27 * Math.sin(x / 15))}`; }), bold: strand(0) + strand(Math.PI) };
  },
  economics: () => ({
    fine: many(6, (i) => curve(66, 160, 3, (x) => [x, 10 + i * 6 + ((x - 60) / 100) ** 1.5 * 56])),
    bold: `M62 4V74H164` + curve(66, 160, 3, (x) => [x, 10 + ((x - 60) / 100) ** 1.5 * 56]) + curve(66, 160, 3, (x) => [x, 70 - ((x - 60) / 100) ** 1.5 * 60]) + ring(121, 37, 3),
  }),
  computing: () => {
    // A tree, each level half as wide as the one over it.
    const branch = (x: number, y: number, spread: number, depth: number): string =>
      ring(x, y, depth ? 2.4 : 3) + (depth === 4 ? "" : [-1, 1].map((side) => `M${at(x, y + 3)}V${y + 9}H${at(x + side * spread, y + 9)}V${y + 16}` + branch(x + side * spread, y + 18, spread / 2, depth + 1)).join(""));
    return { fine: branch(112, 6, 28, 0), bold: `M112 9V15H140V22M140 27V33H126V40M126 45V51H133V58` + ring(112, 6, 3) + ring(140, 24, 2.4) + ring(126, 42, 2.4) + ring(133, 60, 2.4) };
  },
  language: () => {
    const mark = (x: number, s: number) => `M${at(x + 26 * s, 42 - 30 * s)}C${at(x + 8 * s, 42 - 24 * s)} ${at(x, 42 - 8 * s)} ${at(x, 42 + 10 * s)}A${13 * s} ${13 * s} 0 1 0 ${at(x + 13 * s, 42 - 3 * s)}C${at(x + 13 * s, 42 - 14 * s)} ${at(x + 18 * s, 42 - 21 * s)} ${at(x + 28 * s, 42 - 25 * s)}Z`;
    return { fine: many(6, (i) => mark(76 - i * 3, 0.7 + i * 0.16) + mark(118 - i * 1, 0.7 + i * 0.16)), bold: mark(76, 0.7) + mark(118, 0.7) };
  },
  ideas: () => ({
    // Rings that don't share a middle: the same thing, seen from different places.
    fine: many(13, (i) => ring(118 - i * 2.6, 40 + Math.sin(i * 0.9) * 3, 5 + i * 6)),
    bold: ring(118, 40, 5) + ring(107.6, 38.7, 29),
  }),
  essay: () => {
    // Pages held at the foot and fanned open.
    const page = (turn: number) => {
      const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
      const corner = (x: number, y: number) => at(112 + x * cos - y * sin, 96 + x * sin + y * cos);
      return `M${corner(-19, -14)}L${corner(-19, -80)}L${corner(19, -80)}L${corner(19, -14)}Z`;
    };
    return { fine: many(13, (i) => page((i - 6) * 0.15)), bold: page(0) + many(5, (i) => `M100 ${28 + i * 8}H${i === 4 ? 114 : 124}`) };
  },
  history: () => ({
    fine: many(9, (i) => `M${at(112 - 9 - i * 8, 90)}V${56 - i * 6}A${9 + i * 8} ${9 + i * 8} 0 0 1 ${at(112 + 9 + i * 8, 56 - i * 6)}V90`),
    bold: `M103 90V56A9 9 0 0 1 121 56V90`,
  }),
  land: () => ({
    fine: many(10, (i) => curve(0, 6.3, 0.12, (t) => { const r = 8 + i * 8; return [112 + r * 1.25 * Math.cos(t) * (1 + 0.16 * Math.sin(3 * t + i * 0.25)), 44 + r * 0.8 * Math.sin(t) * (1 + 0.2 * Math.cos(2 * t))]; })),
    bold: "M108 48L112 38L116 48Z",
  }),
  arts: () => ({
    fine: many(9, (i) => ring(96, 34, 6 + i * 4)) + many(9, (i) => ring(130, 34, 6 + i * 4)) + many(9, (i) => ring(113, 62, 6 + i * 4)),
    bold: ring(96, 34, 38) + ring(130, 34, 38) + ring(113, 62, 38),
  }),
  music: () => ({
    fine: many(5, (i) => curve(36, W, 4, (x) => [x, 24 + i * 9 + 7 * Math.sin(x / 24)])),
    bold: many(4, (i) => { const x = 66 + i * 26; const y = 42 + 7 * Math.sin(x / 24) + [9, 0, 4.5, -9][i]!; return ring(x, y, 4) + `M${at(x + 4, y)}V${y - 26}`; }),
  }),
  business: () => ({
    fine: many(12, (i) => { const x = 54 + i * 10; const top = 66 - (i / 11) ** 1.4 * 52 - (i % 3) * 4; return `M${x} 90V${top.toFixed(1)}H${x + 6}V90`; }),
    bold: curve(54, 170, 4, (x) => [x, 58 - ((x - 54) / 110) ** 1.4 * 52]),
  }),
  statistics: () => ({
    fine: many(17, (i) => { const x = 50 + i * 7; const top = 76 - 62 * Math.exp(-((x - 108) ** 2) / 900); return `M${x} 78V${top.toFixed(1)}H${x + 5}V78`; }),
    bold: curve(40, W, 2, (x) => [x, 72 - 62 * Math.exp(-((x - 110.5) ** 2) / 900)]) + `M40 78H${W}`,
  }),
  medicine: () => {
    const beat = (drop: number, size: number) => many(3, (i) => { const x = 40 + i * 46; const y = 42 + drop; return `${i ? "L" : "M"}${at(x, y)}H${x + 12}L${at(x + 17, y - 6 * size)}L${at(x + 21, y)}L${at(x + 25, y + 8 * size)}L${at(x + 31, y - 34 * size)}L${at(x + 37, y + 20 * size)}L${at(x + 41, y)}H${x + 46}`; });
    return { fine: many(6, (i) => beat(0, 0.15 + i * 0.14)), bold: beat(0, 1) };
  },
  mind: () => ({
    // One line wound in on itself, with a second mind beside it.
    fine: many(5, (i) => curve(0, 25, 0.12, (t) => { const r = 2 + t * 1.75 + i * 1.8; return [112 + r * Math.cos(t), 42 + r * 0.86 * Math.sin(t)]; })),
    bold: curve(0, 25, 0.12, (t) => { const r = 2 + t * 1.75; return [112 + r * Math.cos(t), 42 + r * 0.86 * Math.sin(t)]; }),
  }),
  nature: () => {
    // A leaf on its rib, its veins evenly out to the edge.
    const edge = (t: number, side: number) => { const x = 52 + t * 116; return [x, 62 - t * 40 + side * 34 * Math.max(0, Math.sin(Math.PI * t)) ** 0.8] as const; };
    const rib = (t: number) => [52 + t * 116, 62 - t * 40] as const;
    return {
      fine: many(13, (i) => { const t = 0.06 + i * 0.065; return [-1, 1].map((side) => `M${at(...rib(t))}L${at(...edge(Math.min(1, t + 0.14), side))}`).join(""); }) + many(3, (i) => [-1, 1].map((side) => curve(0, 1, 0.04, (t) => edge(t, side * (0.25 + i * 0.25)))).join("")),
      bold: curve(0, 1, 0.03, (t) => edge(t, 1)) + curve(0, 1, 0.03, (t) => edge(t, -1)) + `M36 68L${at(...rib(1))}`,
    };
  },
  space: () => {
    const orbit = (r: number) => curve(0, 6.3, 0.1, (t) => [116 + r * Math.cos(t) * 0.94 + r * 0.34 * Math.sin(t) * 0.34, 42 + r * 0.44 * Math.sin(t) - r * Math.cos(t) * 0.3]);
    const planet = (r: number, t: number, size: number) => ring(116 + r * Math.cos(t) * 0.94 + r * 0.34 * Math.sin(t) * 0.34, 42 + r * 0.44 * Math.sin(t) - r * Math.cos(t) * 0.3, size);
    return { fine: many(8, (i) => orbit(14 + i * 8)), bold: ring(116, 42, 6) + orbit(38) + planet(38, 2.5, 3.5) + planet(22, 5.4, 2) + planet(62, 3.7, 4.5) + planet(62, 0.6, 2) };
  },
  science: () => {
    const path = (turn: number, r: number) => curve(0, 6.3, 0.1, (t) => { const [x, y] = [r * Math.cos(t), r * 0.36 * Math.sin(t)]; return [114 + x * Math.cos(turn) - y * Math.sin(turn), 42 + x * Math.sin(turn) + y * Math.cos(turn)]; });
    return { fine: many(3, (i) => many(4, (j) => path(0.2 + (i * Math.PI) / 3, 34 + j * 6))), bold: many(3, (i) => path(0.2 + (i * Math.PI) / 3, 46)) + ring(114, 42, 4) };
  },
  engineering: () => {
    const gear = (x: number, y: number, r: number, teeth: number, turn: number) => curve(0, 2 * Math.PI, Math.PI / (teeth * 8), (t) => { const wave = Math.max(-0.7, Math.min(0.7, Math.sin(t * teeth + turn) * 1.8)); const at = r + wave * 5; return [x + at * Math.cos(t), y + at * Math.sin(t)]; });
    return {
      fine: many(5, (i) => ring(96, 46, 8 + i * 4)) + many(3, (i) => ring(145, 22, 5 + i * 4)) + many(12, (i) => { const t = (i * Math.PI) / 6; return `M${at(96 + 8 * Math.cos(t), 46 + 8 * Math.sin(t))}L${at(96 + 24 * Math.cos(t), 46 + 24 * Math.sin(t))}`; }),
      bold: gear(96, 46, 32, 16, 0) + gear(145, 22, 20, 10, 2.2) + ring(96, 46, 8) + ring(145, 22, 5),
    };
  },
  money: () => ({
    fine: many(3, (stack) => many([9, 6, 3][stack]!, (i) => { const x = 80 + stack * 32; const y = 76 - i * 7; return `M${x - 13} ${y}a13 4 0 0 0 26 0`; })) + many(3, (stack) => { const x = 80 + stack * 32; const top = 76 - ([9, 6, 3][stack]! - 1) * 7; return `M${x - 13} ${top}V76M${x + 13} ${top}V76`; }),
    bold: many(3, (stack) => { const x = 80 + stack * 32; const y = 76 - ([9, 6, 3][stack]! - 1) * 7; return `M${x - 13} ${y}a13 4 0 1 0 26 0a13 4 0 1 0 -26 0`; }),
  }),
  politics: () => ({
    // Seats around the floor.
    fine: many(6, (row) => many(9 + row * 4, (i) => { const t = Math.PI * (1 + i / (8 + row * 4)); const r = 24 + row * 10; return ring(112 + r * Math.cos(t), 80 + r * Math.sin(t), 2.2); })),
    bold: `M98 80a14 14 0 0 1 28 0Z` + many(11, (i) => { const t = Math.PI * (1.36 + i * 0.034); return ring(112 + 74 * Math.cos(t), 80 + 74 * Math.sin(t), 0.4); }),
  }),
  society: () => ({
    fine: many(4, (i) => many(3, (j) => ring(72 + i * 27, i % 2 ? 50 : 34, 13 + j * 3))),
    bold: many(4, (i) => ring(72 + i * 27, i % 2 ? 50 : 34, 19)),
  }),
  faith: () => {
    const spoke = (r: number, size: number, count: number, turn = 0) => many(count, (i) => { const t = turn + (i * 2 * Math.PI) / count; return ring(114 + r * Math.cos(t), 42 + r * Math.sin(t), size); });
    return { fine: spoke(20, 9, 12) + spoke(39, 9.5, 24, 0.13) + ring(114, 42, 52), bold: ring(114, 42, 8) + ring(114, 42, 29) + spoke(20, 5, 12) };
  },
  literature: () => ({
    fine: many(8, (i) => `M112 ${74 - i * 1.5}C${100 - i} ${60 - i * 5} ${76 - i * 2} ${60 - i * 6} ${54 + i * 2} ${66 - i * 7}M112 ${74 - i * 1.5}C${124 + i} ${60 - i * 5} ${148 + i * 2} ${60 - i * 6} ${170 - i * 2} ${66 - i * 7}`),
    bold: `M112 74C100 60 76 60 54 66V22C76 14 100 16 112 30C124 16 148 14 170 22V66C148 60 124 60 112 74V30`,
  }),
  news: () => ({
    fine: many(3, (col) => many(13, (i) => (col === 1 && i < 6 ? "" : `M${62 + col * 36} ${22 + i * 5}h${i === 12 ? 18 : 30}`))),
    bold: `M62 6H164M62 13H164M98 22H128V48H98Z`,
  }),
  design: () => {
    // Quarter turns, each side the golden part of the last.
    const G = 0.618034;
    let [x, y, size] = [60, 0, 84];
    let squares = "";
    let spiral = "";
    for (let i = 0; i < 9; i += 1) {
      squares += `M${at(x, y)}h${size.toFixed(1)}v${size.toFixed(1)}h${(-size).toFixed(1)}Z`;
      const next = size * G;
      const [from, to] = ([[[x, y + size], [x + size, y]], [[x, y], [x + size, y + size]], [[x + size, y], [x, y + size]], [[x + size, y + size], [x, y]]] as const)[i % 4]!;
      spiral += `M${at(from[0], from[1])}A${size.toFixed(1)} ${size.toFixed(1)} 0 0 1 ${at(to[0], to[1])}`;
      [x, y] = ([[x + size, y], [x + size - next, y + size], [x - next, y + size - next], [x, y - next]] as const)[i % 4]!;
      size = next;
    }
    return { fine: squares, bold: spiral };
  },
  theatre: () => ({
    fine: many(12, (i) => { const x = 58 + i * 10; const pull = (i - 5.5) * 1.5; return `M${x} 0C${x + pull} 26 ${x - pull * 2} 54 ${x + pull * 2} 90`; }) + many(4, (i) => many(5, (j) => `M${52 + j * 26} 0q13 ${10 + i * 5} 26 0`)),
    bold: many(5, (j) => `M${52 + j * 26} 0q13 ${30} 26 0`),
  }),
  film: () => ({
    fine: many(6, (i) => ring(114, 42, 44 + i * 5)) + many(6, (i) => { const t = (i * Math.PI) / 3; return many(4, (j) => { const a = t + j * 0.09; return `M${at(114 + 15 * Math.cos(a), 42 + 15 * Math.sin(a))}L${at(114 + 40 * Math.cos(a + 1.15), 42 + 40 * Math.sin(a + 1.15))}`; }); }),
    bold: ring(114, 42, 40) + many(6, (i) => { const t = (i * Math.PI) / 3; return `M${at(114 + 15 * Math.cos(t), 42 + 15 * Math.sin(t))}L${at(114 + 40 * Math.cos(t + 1.15), 42 + 40 * Math.sin(t + 1.15))}`; }) + many(6, (i) => { const t = (i * Math.PI) / 3; return `${i ? "L" : "M"}${at(114 + 15 * Math.cos(t), 42 + 15 * Math.sin(t))}`; }) + "Z",
  }),
  sport: () => {
    const lane = (r: number) => `M${96} ${42 - r}H146A${r} ${r} 0 0 1 146 ${42 + r}H96A${r} ${r} 0 0 1 96 ${42 - r}`;
    return { fine: many(8, (i) => lane(10 + i * 5)), bold: lane(10) + lane(45) + `M120 ${52}V87` };
  },
  travel: () => ({
    fine: many(6, (i) => { const r = i * 8; return `M112 -6a${r} 48 0 0 0 0 96a${r} 48 0 0 0 0 -96`; }) + many(7, (i) => { const y = 42 + (i - 3) * 13; const half = Math.sqrt(48 ** 2 - (y - 42) ** 2); return `M${at(112 - half, y)}h${(2 * half).toFixed(1)}`; }),
    bold: ring(112, 42, 48) + `M76 60Q108 -2 150 32` + ring(76, 60, 2.6) + ring(150, 32, 2.6),
  }),
  future: () => {
    const side = (way: number, scale: number) => many(8, (i) => { const t = 0.35 + i * 0.3; const [x, y] = [112 + way * 33 * Math.sin(t), 42 + 33 * Math.cos(t)]; const a = Math.atan2(-Math.sin(t), way * Math.cos(t)); return [-0.55, 0.75].map((lean) => { const b = a + lean * way; const [dx, dy] = [Math.cos(b), Math.sin(b)]; const l = 15 * scale; const w = 4 * scale; return `M${at(x, y)}Q${at(x + dx * l * 0.5 - dy * w, y + dy * l * 0.5 + dx * w)} ${at(x + dx * l, y + dy * l)}Q${at(x + dx * l * 0.5 + dy * w, y + dy * l * 0.5 - dx * w)} ${at(x, y)}`; }).join(""); });
    const stem = (way: number) => curve(0.1, 2.75, 0.1, (t) => [112 + way * 33 * Math.sin(t), 42 + 33 * Math.cos(t)]);
    return { fine: side(1, 1) + side(-1, 1) + side(1, 0.6) + side(-1, 0.6), bold: stem(1) + stem(-1) };
  },
  home: () => ({
    fine: many(8, (i) => `M${66 + i * 6} 12V${44}`) + many(5, (i) => `M126 ${50 + i * 5}H160`) + `M66 56a14 14 0 0 1 14 14M112 44a12 12 0 0 1 12 -12`,
    bold: `M64 10H162V74H80M66 74H64V10M64 44H100M112 44H126V10M126 44V60M126 72V74`,
  }),
  food: () => ({
    fine: many(6, (i) => ring(112, 42, 6 + i * 5)) + many(4, (i) => `M${64 + i * 3.4} 14V32`),
    bold: ring(112, 42, 36) + ring(112, 42, 24) + `M64 32q5 6 10.200 0M69.100 35V74M158 74V12q-9 10 -8 30h8`,
  }),
  games: () => ({
    fine: many(8, (row) => many(8, (col) => ((row + col) % 2 ? many(5, (i) => `M${70 + col * 12 + i * 2.4} ${-6 + row * 12}v12`) : ""))),
    bold: `M70 -6H166V90H70ZM118 -6V90M70 42H166`,
  }),
  ripples: () => ({ fine: many(16, (i) => curve(40, W, 3, (x) => [x, i * 6 - 3 + 5 * Math.sin(x / 11 + i * 0.55) * Math.min(1, (x - 40) / 60)])) }),
  weave: () => ({ fine: many(13, (i) => many(8, (j) => { const [x, y] = [44 + i * 10, j * 11 - 2]; return (i + j) % 2 ? `M${x} ${y}h10M${x} ${y + 3}h10M${x} ${y + 6}h10` : `M${x + 2} ${y - 2}v10M${x + 5} ${y - 2}v10M${x + 8} ${y - 2}v10`; })) }),
  facets: () => {
    // A field of points, each a little off its place, joined to its neighbours.
    const point = (i: number, j: number) => [44 + i * 18 + 6 * Math.sin(i * 2.4 + j * 1.7), j * 19 - 6 + 5 * Math.cos(i * 1.3 + j * 2.9)] as const;
    return { fine: many(8, (i) => many(6, (j) => `M${at(...point(i, j))}L${at(...point(i + 1, j))}M${at(...point(i, j))}L${at(...point(i, j + 1))}M${at(...point(i, j))}L${at(...point(i + 1, j + 1))}`)), bold: `M${at(...point(3, 1))}L${at(...point(4, 1))}L${at(...point(5, 2))}L${at(...point(4, 3))}L${at(...point(3, 2))}Z` };
  },
};

function seedOf(id: string) {
  let hash = 7;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  return (hash ^ (hash >>> 11) ^ (hash >>> 19)) >>> 0;
}

/** An engraver's rosette: one petalled line, turned a little at a time. */
function rosette(id: string): Motif {
  const seed = seedOf(id);
  const petals = 3 + (seed % 5);
  const depth = 0.16 + ((seed >>> 4) % 5) * 0.05;
  const turns = 9 + ((seed >>> 8) % 4);
  const line = (size: number, turn: number) =>
    curve(0, 6.3, 0.07, (t) => {
      const r = size * (1 + depth * Math.cos(petals * t + turn));
      return [114 + r * Math.cos(t), 40 + r * Math.sin(t)];
    });
  return { fine: many(turns, (i) => line(46, (i * 2 * Math.PI) / turns)) + many(6, (i) => line(20, (i * Math.PI) / 3)), bold: line(62, 0) };
}

/** The engraving for a workspace: the one it was given, or what its name says. */
export function WorkspaceMotif({ id, name, motif }: { /** Seeds the rosette of a workspace whose name says nothing. */ id: string; name: string; motif?: string | null }) {
  const key = isWorkspaceMotif(motif) ? motif : (motifOfName(name) ?? "rosette");
  return <Engraving motif={key} seed={id} />;
}

/** One engraving, drawn to fill the right end of whatever holds it. */
export const Engraving = memo(function Engraving({ motif, seed }: { motif: WorkspaceMotifKey; seed: string }) {
  const { fine, bold } = motif === "rosette" ? rosette(seed) : MOTIFS[motif]();
  return (
    <svg aria-hidden className="workspace-cover-motif" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMaxYMid slice" fill="none" stroke="currentColor">
      <path d={fine} strokeWidth={0.6} opacity={bold ? 0.62 : 0.8} />
      {bold ? <path d={bold} strokeWidth={1.1} /> : null}
    </svg>
  );
});
