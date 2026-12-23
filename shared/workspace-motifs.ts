import { subjectOfCode } from "./class-identity";

/*
 * The engravings a workspace's cover can wear, and how one is found for a
 * name. In order: the one the person (or the AI) chose; what the name's own
 * words or its class code say; what the name means (`says`, compared by the
 * server in convex/workspaceMotifs.ts); and, failing all of them, a rosette
 * drawn from the workspace's id. The drawings are in `workspace-motif.tsx`.
 */

export const MOTIF_GROUPS = ["Sciences", "Maths and computing", "People and society", "Words and ideas", "Arts", "Life", "Patterns"] as const;

type Entry = { key: string; label: string; group: (typeof MOTIF_GROUPS)[number]; /** Starts of words that say it, without accents; the whole word where it ends in "!" or is short. */ words: string; /** What a name about it would mean. */ says?: string };

export const WORKSPACE_MOTIFS = [
  { key: "physics", label: "Waves", group: "Sciences", words: "physic fisic physik mechanics quantum optics thermodynamic", says: "physics, forces, waves, energy, mechanics" },
  { key: "chemistry", label: "Lattice", group: "Sciences", words: "chem quimic chimie molecul organic", says: "chemistry, molecules, reactions, laboratory" },
  { key: "biology", label: "Double helix", group: "Sciences", words: "bio biolog genetic zoolog botan anatom", says: "biology, cells, genetics, living things" },
  { key: "medicine", label: "Heartbeat", group: "Sciences", words: "medic nurs health salud clinic ucat bmat first=aid doctor", says: "medicine, health, hospital, nursing, wellbeing" },
  { key: "mind", label: "Mind", group: "Sciences", words: "psych psicolog psycholog neuro brain mental", says: "psychology, the mind, behaviour, memory" },
  { key: "nature", label: "Leaf", group: "Sciences", words: "environment renewab medio=ambiente ecolog nature natura garden sustainab climate clima ess plant", says: "environment, ecology, sustainability, climate, gardening" },
  { key: "space", label: "Orbits", group: "Sciences", words: "astro space espacio planet cosmos rocket", says: "astronomy, space, planets, stars" },
  { key: "science", label: "Atom", group: "Sciences", words: "science scien ciencia lab laborator stem!", says: "general science, experiments, laboratory work" },

  { key: "maths", label: "Curves", group: "Maths and computing", words: "math matem mathem algebra calcul geometr trigonom olympiad", says: "mathematics, algebra, calculus, geometry" },
  { key: "statistics", label: "Bell curve", group: "Maths and computing", words: "statistic estadistic probab data! datos analytic", says: "statistics, probability, data analysis" },
  { key: "computing", label: "Tree", group: "Maths and computing", words: "comput informatic programa programm coding code codigo software cs web app dev algorithm hackathon ai", says: "computer science, programming, software, websites, apps" },
  { key: "engineering", label: "Gears", group: "Maths and computing", words: "engineer ingenier robot mechanic mechatron maker technolog tecnolog dt electronic", says: "engineering, robotics, machines, building things" },

  { key: "economics", label: "Supply and demand", group: "People and society", words: "econ", says: "economics, markets, trade" },
  { key: "business", label: "Growth", group: "People and society", words: "business empresa negocio compan startup entrepreneur marketing sales", says: "business, company, startup, marketing, selling" },
  { key: "money", label: "Coins", group: "People and society", words: "financ money dinero budget presupuesto account contab tax invest bank", says: "personal finance, budget, money, accounting, taxes" },
  { key: "history", label: "Arches", group: "People and society", words: "histor war! wars! classic latin greek ancient archaeolog archit", says: "history, ancient civilisations, architecture, classics" },
  { key: "politics", label: "Assembly", group: "People and society", words: "politic law laws! derecho legal govern gobierno mun model=un debate parliament rights citizen", says: "politics, law, government, debate, Model United Nations" },
  { key: "land", label: "Contours", group: "People and society", words: "geograph geograf geolog earth map maps!", says: "geography, geology, maps, landscapes" },
  { key: "society", label: "Linked rings", group: "People and society", words: "sociolog societ social anthropolog antropolog communit comunidad cas volunt voluntar service servicio charity club", says: "community, volunteering, society, clubs, service, friends" },
  { key: "faith", label: "Rose window", group: "People and society", words: "relig theolog church bible faith islam christian", says: "religion, theology, faith" },

  { key: "language", label: "Quote marks", group: "Words and ideas", words: "english ingles french frances francais spanish espanol castellan lengua language idioma german aleman deutsch chinese chino mandarin italian italiano portugu japan arab russian catal vocab", says: "learning a foreign language, vocabulary, speaking" },
  { key: "literature", label: "Open book", group: "Words and ideas", words: "literatur shakespear book books libro reading lectura novel poe library", says: "literature, books, reading, novels, poetry" },
  { key: "essay", label: "Fanned pages", group: "Words and ideas", words: "essay ensayo thesis tesis tfg dissertat ee coursework research investigac paper papers journal writing", says: "long essay, thesis, research project, academic writing" },
  { key: "ideas", label: "Points of view", group: "Words and ideas", words: "tok knowledge conocimiento philosoph filosof ethic etica idea! ideas", says: "philosophy, theory of knowledge, ethics, ideas" },
  { key: "news", label: "Columns", group: "Words and ideas", words: "news newspaper magazine revista periodic journalis blog newsletter", says: "journalism, newspaper, magazine, blog" },

  { key: "arts", label: "Overlapping circles", group: "Arts", words: "art arts! arte! paint pintur draw dibujo sculpt visual", says: "visual art, painting, drawing" },
  { key: "design", label: "Golden spiral", group: "Arts", words: "design diseno graphic brand typograph logo fashion moda!", says: "graphic design, branding, product design, fashion" },
  { key: "music", label: "Stave", group: "Arts", words: "music musica piano guitar violin band! banda choir coro! orchestra song", says: "music, songs, playing an instrument" },
  { key: "theatre", label: "Curtain", group: "Arts", words: "theat teatro drama danc danz ballet perform stage", says: "theatre, drama, dance, performance" },
  { key: "film", label: "Aperture", group: "Arts", words: "film cine cinema photo foto video camera movie youtube", says: "film, photography, video, cinema" },

  { key: "sport", label: "Track", group: "Life", words: "sport deport football futbol soccer basket tennis tenis run running swim gym fitness training athlet pe sehs", says: "sport, fitness, training, a team" },
  { key: "travel", label: "Globe", group: "Life", words: "travel viaje trip trips vacation holiday vacaciones erasmus exchange summer verano ski", says: "a trip, travel, holidays, summer plans, exchange abroad" },
  { key: "future", label: "Laurel", group: "Life", words: "universit college ucas career carrera cv job jobs! trabajo intern scholarship beca admission graduat", says: "university applications, career, job search, scholarships, graduation" },
  { key: "home", label: "Floor plan", group: "Life", words: "home! house casa! hogar family familia flat! piso! personal life! vida!", says: "home, family, personal life, household" },
  { key: "food", label: "Table", group: "Life", words: "food comida cook cocina recipe receta restaurant baking kitchen nutrit", says: "cooking, recipes, food, restaurants" },
  { key: "games", label: "Board", group: "Life", words: "game games juego chess ajedrez gaming esport puzzle", says: "games, chess, video games" },

  { key: "rosette", label: "Rosette", group: "Patterns", words: "" },
  { key: "ripples", label: "Ripples", group: "Patterns", words: "" },
  { key: "weave", label: "Weave", group: "Patterns", words: "" },
  { key: "facets", label: "Facets", group: "Patterns", words: "" },
] as const satisfies readonly Entry[];

export type WorkspaceMotifKey = (typeof WORKSPACE_MOTIFS)[number]["key"];

const KEYS = new Set<string>(WORKSPACE_MOTIFS.map((motif) => motif.key));
export const isWorkspaceMotif = (key: unknown): key is WorkspaceMotifKey => typeof key === "string" && KEYS.has(key);

/** Up to this long, a start has to be the whole word: "art" is not "article". */
const SHORT = 3;
const STARTS = WORKSPACE_MOTIFS.flatMap(({ key, words }) => words.split(" ").filter(Boolean).map((said) => {
    const start = said.replace("=", " ").replace("!", "");
    return { key: key as WorkspaceMotifKey, start, whole: said.endsWith("!") || start.length <= SHORT };
  })).sort((a, b) => b.start.length - a.start.length);

/** What the words of a name say it is about, whichever way a school or a person writes it; null when they don't. */
export function motifOfName(name: string): WorkspaceMotifKey | null {
  // A code first ("2527PhysHL1"), read as the class it is.
  const said = [subjectOfCode(name), name].filter((text): text is string => Boolean(text));
  for (const text of said) {
    const plain = text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
    const words = plain.split(/[^a-z]+/).filter(Boolean);
    const line = ` ${words.join(" ")} `;
    // The word said first decides: "Physics lab" is Physics, "English literature" is English.
    let best: { at: number; length: number; key: WorkspaceMotifKey } | null = null;
    for (const { key, start, whole } of STARTS) {
      const at = line.indexOf(` ${start}${whole ? " " : ""}`);
      if (at >= 0 && (!best || at < best.at || (at === best.at && start.length > best.length))) best = { at, length: start.length, key };
    }
    if (best) return best.key;
  }
  return null;
}
