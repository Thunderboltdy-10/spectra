/*
 * Builds the word lists proofing and autocorrect read, into .spectra-local/spelling/
 * (never into git: they are uploaded to R2 by scripts/spelling/upload.mjs and
 * read by the browser from the blobs Worker's /spelling/ route).
 *
 *   mkdir sources && cd sources
 *   npm pack wordlist-english an-array-of-english-words dictionary-en dictionary-en-gb dictionary-es dictionary-fr
 *   (unpack each .tgz into a folder named like the package, without the version)
 *   node scripts/spelling/build.mjs sources
 *
 * Then write the printed names into shared/spelling-files.ts and run upload.mjs.
 *
 * English: each line is a word and how common it is (0 commonest … 7 rare, from
 * SCOWL, Copyright 2000-2016 Kevin Atkinson); 8 is a word that is known but
 * never offered in place of another (Hunspell en_US and en_GB, LGPL/MPL via
 * wooorm/dictionaries; an-array-of-english-words, MIT). Spanish (MPL-1.1) and
 * French (MPL-2.0) are every form their Hunspell dictionary allows, expanded
 * once here with nspell, packed (src/features/spectra/writing/proofing/packed-words.ts).
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import nspell from "nspell";

const sources = process.argv[2];
if (!sources) throw new Error("usage: node scripts/spelling/build.mjs <folder with the unpacked packages>");
const OUT = ".spectra-local/spelling";
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const pkg = (name) => {
  const dir = join(sources, name, "package");
  if (!existsSync(dir)) throw new Error(`missing ${dir}`);
  return dir;
};
const expand = (dir) => nspell(readFileSync(join(dir, "index.aff")), readFileSync(join(dir, "index.dic")));
const words = (text) => text.split(/\s+/).filter(Boolean);

/* ---- English ---- */

const TIERS = ["10", "20", "35", "40", "50", "55", "60", "70"];
// What students write that general lists miss: school subjects, the IB, and the words of the tools they use.
const OWN_EN = words(`
  ai app apps online offline email emails wifi website websites laptop laptops smartphone smartphones toolbar username usernames login logins logout
  dropdown dropdowns screenshot screenshots google youtube spectra managebac onenote powerpoint excel ib ee tok cas ia ias myp dp extracurricular
  organelle organelles eukaryote eukaryotes eukaryotic prokaryote prokaryotes prokaryotic polymerase helicase ligase amylase lipase protease catalase
  titration titrations titrand titrant moles molarity allele alleles codon codons intron introns exon exons cristae thylakoid thylakoids stroma
  kinesthetic bourgeoisie proletariat intertextuality juxtaposition epistemic epistemological heuristics heuristic paywall dataset datasets maths
  backend backends frontend frontends lifecycle lifecycles viewport viewports filesystem filesystems onboarding whitespace affordance affordances
  config configs realtime subtree subtrees backoff localhost loopback validator validators repo repos allowlist allowlists blocklist blocklists
  lookup lookups fullscreen rollout rollouts rebase namespace namespaces deduplication deduplicate deduplicated iframe iframes reachability lockfile
  hardcoded hardcode tooltip tooltips webhook webhooks textarea stylesheet stylesheets resync debounce debounced autocomplete autocompleted unmount
  chatbot chatbots codebase codebases async teardown newline newlines runbook runbooks tradeoff tradeoffs workflow workflows workspace workspaces
  runtime runtimes timestamp timestamps checkbox checkboxes sidebar sidebars popup popups plugin plugins wiki wikis blog blogs vlog podcast podcasts
  hashtag hashtags emoji emojis selfie selfies livestream streamer streamers gameplay esports metadata middleware javascript typescript python html css
  api apis url urls json csv pdf pdfs ui ux gif gifs jpeg png svg usb hdmi bluetooth ios android macos linux github npm sql nosql http https
  algorithm algorithms boolean booleans subarray hashmap bitmask recursion recursive iterative pseudocode debug debugging debugger compiler compilers
  microplastic microplastics biodiversity sustainability greenhouse geothermal hydroelectric photovoltaic decarbonisation decarbonization
  postcolonial postcolonialism neoliberal neoliberalism globalisation globalization geopolitical geopolitics socioeconomic sociocultural
`);
// Misspellings that some long lists keep as words: never known, so they are caught.
const NOT_WORDS = new Set(words(`
  teh adn hte thier wich ot fo recieve recieved reciever seperate seperated seperately definately definatly occured occurence untill becuase freind
  freinds beleive beleived goverment enviroment accomodate accomodation begining existance foriegn grammer independant knowlege neccessary noticable
  persue persued posession publically reccomend reccommend refered relevent rythm succesful succesfully tommorow tommorrow truely wierd acheive
  acheived acheivement adress agressive apparantly arguement athiest basicly beggining belive buisness catagory cemetary collegue comming commitee
  concious copywrite curiousity decieve dilemna dissapear dissapoint embarass embarassed excercise experiance familar finaly florescent fourty
  gaurd happend harrass heigth hieght humerous ignorence imediately immediatly inbetween incase infact infront intresting irrelevent jewelery
  labratory lenght libary lisence maintainance millenium minature mischevious misspel momento neice nieghbor noone occassion occassionally
  ommission oppurtunity orignal paralell particulary pavillion peice perseverence personel playwrite possesion potatos preceed presance privelege
  probaly professer pronounciation propoganda questionaire realy recomend remeber resistence responsability rediculous sargent scedule
  sentance sieze similiar sincerly speach strenght sucess supercede suprise surprize temperture tendancy therefor threshhold tounge tradgedy
  truley twelth tyrany underate unforseen unfortunatly unneccessary vaccuum vegtable visable wether whereever wierdly withold writen thankyou
  everytime eachother aswell atleast alot tho thru alittle abit ofcourse allready allways alltogether
`));
const en = new Map();
const scowl = pkg("wordlist-english");
for (const file of readdirSync(scowl)) {
  const tier = TIERS.indexOf(/-(\d+)\.json$/.exec(file)?.[1] ?? "");
  if (tier < 0) continue;
  for (const word of JSON.parse(readFileSync(join(scowl, file), "utf8"))) {
    const plain = word.toLowerCase();
    if (/^[a-z']+$/.test(plain)) en.set(plain, Math.min(en.get(plain) ?? 9, tier));
  }
}
for (const word of OWN_EN) if (!en.has(word) || en.get(word) > 5) en.set(word, 5);
const known = (word) => {
  const plain = word.toLowerCase();
  if (/^[a-z']+$/.test(plain) && plain.length > 1 && !en.has(plain) && !NOT_WORDS.has(plain)) en.set(plain, 8);
};
for (const name of ["dictionary-en", "dictionary-en-gb"]) for (const word of Object.keys(expand(pkg(name)).data)) known(word);
for (const word of JSON.parse(readFileSync(join(pkg("an-array-of-english-words"), "index.json"), "utf8"))) known(word);
for (const word of NOT_WORDS) en.delete(word);
const enText = [...en].sort(([a], [b]) => (a < b ? -1 : 1)).map(([word, tier]) => word + tier).join("\n");

/* ---- Spanish and French ---- */

const BLOCK = 32;
const ZERO = 48;
function packWords(sorted) {
  const lines = [];
  let previous = "";
  sorted.forEach((word, index) => {
    let shared = 0;
    if (index % BLOCK !== 0) {
      const most = Math.min(previous.length, word.length, 60);
      while (shared < most && previous[shared] === word[shared]) shared += 1;
    }
    lines.push(String.fromCharCode(ZERO + shared) + word.slice(shared));
    previous = word;
  });
  return lines.join("\n");
}
const OWN = {
  es: words(`vacuola vacuolas orgánulo orgánulos eucariota eucariotas procariota procariotas tilacoide tilacoides estroma mitocondria mitocondrias
    cloroplasto cloroplastos ribosoma ribosomas alelo alelos codón codones intrón exón titulación molaridad email emails online wifi app apps
    blog blogs selfie selfies influencer influencers youtuber youtubers smartphone smartphones software hardware internet web webs pdf ib tdc cas
    monografía monografías videojuego videojuegos ciberacoso hashtag hashtags`),
  fr: words(`vacuole vacuoles organite organites eucaryote eucaryotes procaryote procaryotes thylakoïde thylakoïdes stroma mitochondrie mitochondries
    allèle allèles codon codons intron exon titrage molarité email emails mail mails wifi appli applis blog blogs selfie selfies influenceur
    influenceurs youtubeur youtubeurs smartphone smartphones logiciel internet web pdf ib tdc cas`),
};
const packed = {};
for (const [lang, name] of [["es", "dictionary-es"], ["fr", "dictionary-fr"]]) {
  const dir = pkg(name);
  const forms = new Set(Object.keys(expand(dir).data).filter((word) => /^[\p{L}'’-]+$/u.test(word) && word.length < 40));
  for (const word of OWN[lang]) forms.add(word);
  packed[lang] = packWords([...forms].sort());
  copyFileSync(join(dir, "license"), join(OUT, `${lang}-LICENSE.txt`));
  console.log(`${lang}: ${forms.size} forms`);
}
console.log(`en: ${en.size} words`);
copyFileSync(join(scowl, "Copyright"), join(OUT, "en-LICENSE.txt"));

/* ---- Written under their content's name, so a browser keeps each for good ---- */

const names = {};
for (const [lang, text] of [["en", enText], ["es", packed.es], ["fr", packed.fr]]) {
  const name = `${lang}-${createHash("sha256").update(text).digest("hex").slice(0, 10)}.txt`;
  writeFileSync(join(OUT, name), text);
  names[lang] = name;
  console.log(`${name}: ${Math.round(text.length / 1024)} KB`);
}
writeFileSync(join(OUT, "names.json"), JSON.stringify(names, null, 2));
