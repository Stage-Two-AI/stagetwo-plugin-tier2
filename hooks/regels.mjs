/**
 * De beslisregels van de plugin-hook (U3 en U4, KTD6 en KTD7): zuivere functies, zonder
 * bestandssysteem, zonder netwerk en zonder process.env. Alles komt als argument binnen;
 * stack-hook.mjs voert ze uit en de tests roepen ze rechtstreeks aan.
 *
 * Het onderliggende principe (uit de vorige hook in de template): een afspraak die de
 * agent moet ónthouden, breekt uiteindelijk; een afspraak die de tooling afdwingt, niet.
 * Er staat hier geen weigering die niet óók zonder deze hook wordt afgedwongen: `pnpm dev`
 * weigert zelf (scripts/dev.mjs), pushen en force-pushen naar main weigert de ruleset, en
 * wijzigingen aan templatebestanden laat de check guard:template rood staan. De hook maakt
 * dat alleen eerder merkbaar: bij de toetsaanslag in plaats van bij een rode check.
 *
 * Sinds uitgave 50 (melding #151) staat hij daar weer precies op: een push wordt beoordeeld op
 * zijn doel en niet op het woord "main" ergens in de regel, `--force-with-lease` naar een eigen
 * branch mag, `wrangler deploy --dry-run` mag, een nieuw bestand in .claude/ of
 * .github/workflows/ mag (alleen de bestanden uit het manifest zijn beschermd), en een pull
 * request zonder concept krijgt een waarschuwing in plaats van een weigering.
 *
 * Welke paden van de template zijn, komt uit .claude/stack-manifest.json van de repo
 * zelf (R4), dus ook voor een app van de openbare template (versie 43): daar staat de servercode
 * van de template met naam in `vervangen` (workers/app.ts, src/entry.server.tsx en de bestanden
 * in src/lib/server/), en is de rest van `src/` en `workers/` van het project (`vanHetProject`).
 * De hook neemt geen tier of template aan, alleen het manifest: de lijst `vervangen`, plus expliciet .github/CODEOWNERS. Een nieuw bestand in .github/workflows/ of .claude/ is van het
 * project (sinds uitgave 50): guard:template kijkt ook alleen naar de lijst.
 * De bestanden uit `sleutelsSamenvoegen` (package.json) en `tussenMarkeringen`
 * (AGENTS.md) zijn níet beschermd: het projectdeel daarvan mag bewerkt worden en de
 * CI-check bewaakt het templatedeel.
 *
 * Eén regel weigert niets maar herinnert: wie in supabase/migrations/ schrijft, krijgt de
 * route docs/routes/databasewijziging.md voorgehouden (`context`). Die route was eerder
 * een eigen skill; nu komt hij precies op het moment dat het ertoe doet.
 *
 * Sinds uitgave 39 kijkt de bewaker ook naar schrijven via Bash: een omleiding (`>`, `>>`),
 * `tee`, `sed -i`, `perl -i`, `cp`, `mv`, `rm`, `touch`, `truncate`, `dd of=`, `git rm` en
 * `git mv`, en een korte `node -e` of `python -c` die een beschermd pad noemt én schrijft.
 * Dat is een vroege waarschuwing, geen volledige shell: wat hier doorglipt, zet guard:template
 * alsnog rood. Terugzetten mag altijd (`git checkout`, `git restore`).
 *
 * En één regel herinnert aan een afspraak uit de route: een pull request begint als concept
 * (`gh pr create --draft`). Tot uitgave 50 was dat een weigering; nu een waarschuwing
 * (`context`), want GitHub dwingt het niet af (keuze van Christijn, 14-12-2026). Een volle Kwaliteitspoort bij elke tussenstap
 * kost GitHub-minuten (meting oktober 2026: de grootste post). Sinds uitgave 45 geldt die regel
 * ook voor de twee wegen waarlangs een pull request in een cloudsessie (claude.ai) ontstaat,
 * want `gh pr create` werkt daar niet: `gh api repos/<eigenaar>/<naam>/pulls -X POST` zonder
 * `draft=true`, en het gereedschap `create_pull_request` van de GitHub-koppeling zonder
 * `draft: true`.
 *
 * Werkmap (uitgave 39): staat er in de projectmap geen manifest, maar wel apps één niveau
 * dieper, dan beoordeelt beoordeelWerkmap elk bestand in de map van de app waar het in staat,
 * en de Bash-regels alleen als de opdracht in een app draait (cwd, `cd <app>`, `git -C <app>`,
 * `--repo <eigenaar>/<app>`). Zo werkt de bewaker ook als de bouwer boven zijn apps start.
 *
 * Sinds uitgave 49 kijken de Bash-regels alleen naar wat er wordt uitgevoerd (`uitgevoerd`
 * hieronder): de woorden van elke losse opdracht, zonder de tekst van een here-document en
 * zonder tekst tussen aanhalingstekens (een commitbericht, de tekst van een pull request).
 * Wat een shell in zo'n tekst toch uitvoert, telt wel mee: `bash -c "..."`, `eval`, een
 * here-document dat naar een shell gaat, en `$(...)` of backticks tussen dubbele
 * aanhalingstekens.
 *
 * Een worktree van de Claude-app (`.claude/worktrees/<naam>/`) is een tweede checkout van
 * dezelfde app: een pad daarin wordt beoordeeld alsof het in de app zelf staat (uitgave 49).
 *
 * De kopie van de template in de organisatie van een klant (`sjabloon`, uitgave 49) is geen
 * app: daar weigert de bewaker elke wijziging. Die repo staat er om apps bij te werken en
 * wordt bij elke levering overschreven.
 *
 * Bewust openlaten kan met STACK_ALLOW_POLICY_EDIT=1 (padbewerkingen, ook via Bash), voor
 * wanneer je met opzet aan het vangnet zelf werkt. De dev-server heeft zijn eigen, kleinere
 * ontsnapping: STACK_ALLOW_DEV=1, voor lokaal kijken voor jezelf.
 */
import { posix as pad } from "node:path";
import { NIET_IN_LEVERING, TEMPLATE_GEWOON, openbaarNietBereikbaar, templateVan } from "../lib/levering.mjs";
import { actieUit, datumNL, PAGINA_URL } from "../lib/updates.mjs";

/** De gereedschappen die de hook beoordeelt; hooks.json gebruikt dezelfde tekst. */
export const MATCHER = "Edit|Write|MultiEdit|NotebookEdit|Bash|mcp__.*__create_pull_request";

/** Per padgereedschap het veld in tool_input dat het pad draagt. */
const PAD_VELD = {
  Edit: "file_path",
  Write: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};

/** Mappen waarin elk bestand, ook een nieuw, bij de template hoort. */
export const BESCHERMDE_PREFIXEN = [];

/** De herinnering bij een pull request zonder concept, voor alle drie de wegen. Een waarschuwing, geen weigering. */
const CONCEPT_REDEN = [
  "stack: deze pull request gaat open zonder concept. Dat mag, maar de afspraak is dat een pull",
  "request als concept begint: `gh pr create --draft`. Is hij al klaar om te beoordelen, dan is dit goed.",
  "In een cloudsessie werkt `gh pr create` niet. Daar is het",
  "`gh api repos/<eigenaar>/<naam>/pulls -X POST -f title=... -f head=... -f base=main -f body=... -F draft=true`,",
  "of het gereedschap van de GitHub-koppeling met `draft: true`.",
  "",
  "Waarom: bij een concept draaien alleen de snelle controles. De zware database- en",
  "browsertest wachten tot de pull request op klaar staat. Zonder concept draait bij elke",
  "push de volle Kwaliteitspoort, en dat kost de klant GitHub-minuten voor tussenstappen",
  "die nog niemand hoeft te beoordelen. Dat geldt ook voor een pull request met een migratie.",
  "",
  "Op klaar zetten doe je later, als de gebruiker het werk goed vindt (stap 7 van",
  "docs/routes/verder-werken.md): vul in de PR-tekst het kopje \"Voor de architectuur\" in,",
  "draai `pnpm check`, en dan `gh pr ready <nummer>` en `gh pr checks --watch` (in een",
  "cloudsessie: op klaar zetten met de GitHub-koppeling, `draft: false`).",
].join("\n");

/**
 * De vier Bash-regels uit de vorige hook in de template (.claude/hooks/guard.mjs),
 * letterlijk overgenomen. `tenzij(commando, env)` is de ontsnapping van een regel.
 */
export const BASH_REGELS = [
  {
    // Ook `react-router dev`: de dev-server van de openbare template (versie 43), die scripts/dev.mjs
    // daar zelf start; rechtstreeks aanroepen zou om de weigering van dat script heen gaan.
    patroon: /\b(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?dev\b|\bvite\s*$|\bvite\s+(?!build|preview)|\breact-router\s+dev\b/,
    // Lokaal kijken voor jezelf mag, mits expliciet: met STACK_ALLOW_DEV=1 vóór het
    // commando (of in de omgeving van de sessie). Dezelfde ontsnapping als scripts/dev.mjs,
    // zodat de hook nooit strenger is dan de kern. In de Claude-app hoeft dit niet: daar
    // start de preview via .claude/launch.json, buiten de Bash-tool om.
    tenzij: (commando, env) => /\bSTACK_ALLOW_DEV=1\b/.test(commando) || env?.STACK_ALLOW_DEV === "1",
    reden: [
      "Geen dev-server om werk te laten zien.",
      "",
      "Previews gaan via de preview van je pull request (de Cloudflare-preview, de link staat in de PR): dat is de enige",
      "omgeving die de klant kan openen en die is wat er ook echt live gaat.",
      "Zie docs/WERKWIJZE.md, hoofdstuk Werkafspraken.",
      "",
      "Wil je iets controleren zonder browser? Draai `pnpm test` of `pnpm test:e2e`.",
      "Wil je voor jezelf zien wat je gemaakt hebt? In de Claude-app gaat dat via de",
      "preview (de knop boven het gesprek, ingesteld in .claude/launch.json); start die in",
      "plaats van een dev-server in Bash. Buiten de Claude-app mag het expliciet:",
      "`STACK_ALLOW_DEV=1 pnpm dev`, volgens de route docs/routes/lokaal-kijken.md.",
    ].join("\n"),
  },
  {
    // Naar het doel van de push kijken (uitgave 50): `git push -u origin fix-main-menu` mag, `git push
    // origin main` en `git push origin HEAD:main` niet. Ook `git -C <map> push`, vanuit een werkmap.
    past: (opdracht) => pushNaarMain(gitPush(opdracht)),
    reden: [
      "Rechtstreeks naar main pushen kan niet, en hoeft niet.",
      "",
      "Alles gaat via een pull request, ook het werk van de bouwer. Deployen = mergen.",
      "Maak een branch, open een PR en laat de checks hun werk doen.",
    ].join("\n"),
  },
  {
    // `--force-with-lease` naar een eigen branch mag (uitgave 50): GitHub weigert alleen op main.
    past: (opdracht) => forcePushTeVeel(gitPush(opdracht)),
    reden: [
      "Deze force push gaat niet.",
      "",
      "Naar main kan het nooit, en een gewone --force herschrijft historie die anderen al",
      "hebben opgehaald. Naar je eigen branch kan het wel, veilig: `git push --force-with-lease`.",
      "Of los het op met een extra commit of een revert.",
    ].join("\n"),
  },
  {
    // Met een woordgrens na elk woord: `wrangler deployments list` leest alleen en mag.
    patroon: /\b(?:vercel|wrangler)\s+(?:deploy\b|--prod\b|versions\s+(?:upload|deploy)\b)|\bsupabase\s+(?:db\s+push|functions\s+deploy|link)\b/,
    // Een proefrun rolt niets uit (uitgave 50).
    behalve: /\bwrangler\s+(?:deploy|versions\s+upload)\b.*\s--dry-run\b/,
    reden: [
      "Niet met de hand deployen of aan de database van een omgeving zitten.",
      "",
      "Deployen gebeurt door te mergen: Actions past de migraties toe en rolt de",
      "nieuwe versie uit naar Cloudflare. Een handmatige ingreep laat de repo uit de pas lopen",
      "met de werkelijkheid, en dan is de historie waardeloos.",
      "",
      "Databasewijziging nodig? Schrijf een migratie in supabase/migrations/.",
      "Een migratie test je door hem te pushen: de Kwaliteitspoort draait hem in een eigen Supabase.",
    ].join("\n"),
  },
  {
    // Snoeipunt 1 van de meting van oktober 2026: concept afdwingen in plaats van vragen. De
    // tekst kan "gh pr create" ook in een commitbericht noemen; daarom kijkt `tenzij` naar de
    // echte opdrachten in de regel, niet naar de tekst.
    patroon: /\bgh\s+pr\s+create\b|\bgh\s+api\b[^\n]*\/pulls\b/,
    tenzij: (commando) => !segmenten(lexeer(commando)).some((seg) => isPrZonderConcept(woordenVan(seg))),
    waarschuwing: true,
    reden: CONCEPT_REDEN,
  },
];

/**
 * De argumenten van `git push` in één uitgevoerde opdracht (de woorden met een spatie ertussen),
 * als `{vlaggen, remote, refspecs}`; null als het geen `git push` is.
 */
export function gitPush(opdracht) {
  const woorden = String(opdracht).split(" ").filter(Boolean);
  let k = woorden.findIndex((w) => naamVan(w) === "git");
  if (k === -1) return null;
  k++;
  while (k < woorden.length && woorden[k].startsWith("-")) {
    if (["-C", "-c", "--git-dir", "--work-tree", "--namespace"].includes(woorden[k])) k++;
    k++;
  }
  if (woorden[k] !== "push") return null;
  const vlaggen = [];
  const vrij = [];
  const MET_WAARDE = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
  for (let i = k + 1; i < woorden.length; i++) {
    const w = woorden[i];
    if (w === "--") {
      vrij.push(...woorden.slice(i + 1));
      break;
    }
    if (w.startsWith("-")) {
      vlaggen.push(w);
      if (MET_WAARDE.has(w)) i++;
    } else vrij.push(w);
  }
  return { vlaggen, remote: vrij[0] ?? null, refspecs: vrij.slice(1) };
}

const HOOFDTAK = /^(?:refs\/heads\/)?(?:main|master)$/;

/** Het doel van een refspec: `x:main` en `main` en `+main` gaan allemaal naar main. */
function doelVan(refspec) {
  const zonderPlus = refspec.replace(/^\+/, "");
  return zonderPlus.includes(":") ? zonderPlus.split(":").pop() : zonderPlus;
}

/** Gaat deze push naar main of master? Alleen als dat er als doel staat. */
export function pushNaarMain(push) {
  if (!push) return false;
  if (push.vlaggen.some((v) => v === "--mirror")) return true;
  return push.refspecs.some((r) => HOOFDTAK.test(doelVan(r)));
}

/** Een force push die niet mag: naar main, of met een gewone --force (of -f, of een `+refspec`). */
export function forcePushTeVeel(push) {
  if (!push) return false;
  const gewoon = push.vlaggen.some((v) => v === "--force" || /^-[A-Za-z]*f[A-Za-z]*$/.test(v)) || push.refspecs.some((r) => r.startsWith("+"));
  const lease = push.vlaggen.some((v) => v === "--force-with-lease" || v.startsWith("--force-with-lease=") || v === "--force-if-includes");
  if (gewoon) return true;
  return lease && pushNaarMain(push);
}

/** Een pull request openen zonder concept, in deze woorden van één opdracht: met `gh pr create` of via de REST-API. */
function isPrZonderConcept(woorden) {
  const gh = woorden.findIndex((w) => naamVan(w) === "gh");
  if (gh === -1) return false;
  const rest = woorden.slice(gh + 1);
  if (rest[0] === "pr" && rest[1] === "create") {
    return !rest.slice(2).some((w) => w === "--draft" || w === "-d" || w === "--draft=true");
  }
  if (rest[0] !== "api" || !rest.some((w) => PULLS_PAD.test(w))) return false;
  // Zonder velden en zonder -X is het een GET (de lijst opvragen); met velden maakt gh er zelf een POST van.
  const methode = waardeNa(rest, ["-X", "--method"]);
  const velden = rest.filter((w, i) => VELD_VLAG.has(rest[i - 1]) || /^(?:-[fF]|--(?:raw-)?field=)./.test(w));
  const maaktAan = methode ? methode.toUpperCase() === "POST" : velden.length > 0;
  if (!maaktAan) return false;
  // Met --input staat de inhoud in een bestand; dat kan de bewaker niet lezen.
  if (rest.some((w) => w === "--input" || w.startsWith("--input="))) return false;
  return !velden.some((w) => /(?:^|=|[fF])draft=true$/.test(w));
}

const PULLS_PAD = /^\/?repos\/[^/]+\/[^/]+\/pulls\/?$/;
const VELD_VLAG = new Set(["-f", "-F", "--field", "--raw-field"]);

/** De waarde van een vlag: `-X POST`, `--method POST`, `-XPOST` of `--method=POST`; anders null. */
function waardeNa(woorden, vlaggen) {
  for (let k = 0; k < woorden.length; k++) {
    for (const vlag of vlaggen) {
      if (woorden[k] === vlag) return woorden[k + 1] ?? null;
      if (vlag.startsWith("--") && woorden[k].startsWith(`${vlag}=`)) return woorden[k].slice(vlag.length + 1);
      if (!vlag.startsWith("--") && woorden[k].startsWith(vlag) && woorden[k].length > vlag.length) return woorden[k].slice(vlag.length);
    }
  }
  return null;
}

/** Het gereedschap van een GitHub-koppeling dat een pull request aanmaakt (`mcp__<naam>__create_pull_request`). */
export function isPrKoppeling(toolName) {
  return typeof toolName === "string" && /^mcp__.+__create_pull_request$/.test(toolName);
}

/** Een pull request via de GitHub-koppeling: alleen met `draft: true`. */
function beoordeelPrKoppeling(toolInput) {
  return toolInput.draft === true ? { weiger: false, reden: null } : { weiger: false, reden: null, context: CONCEPT_REDEN };
}

// ---------------------------------------------------------------- paden

/**
 * De beschermde paden uit een manifest: `exact` (een Set van relatieve paden) en
 * `prefixen` (mappen). CODEOWNERS staat in het manifest onder vanHetProject (het
 * opzetscript bewerkt het), maar bepaalt wie een melding krijgt en is daarom hier
 * expliciet beschermd, net als in de vorige hook.
 */
export function beschermdePaden(manifest) {
  const lijst = manifest?.vanDeTemplate?.vervangen;
  const exact = new Set();
  if (Array.isArray(lijst)) {
    for (const p of lijst) {
      const n = typeof p === "string" ? pad.normalize(p.replaceAll("\\", "/")) : "";
      if (n && n !== "." && !n.startsWith("../")) exact.add(n);
    }
  }
  exact.add(".github/CODEOWNERS");
  return { exact, prefixen: [...BESCHERMDE_PREFIXEN] };
}

/** Een Windows-pad met stationsletter (C:/...) is ook absoluut, al ziet posix dat niet. */
function isAbsoluut(p) {
  return p.startsWith("/") || /^[A-Za-z]:\//.test(p);
}

/**
 * Het pad relatief aan de projectmap, met `/` als scheiding, of null als het buiten de
 * projectmap ligt (of geen bruikbaar pad is). Buiten is niet beschermd: wat niet in deze
 * repo staat, kan geen templatebestand van deze repo zijn.
 */
export function normaliseerPad(projectmap, p) {
  if (typeof projectmap !== "string" || typeof p !== "string" || !projectmap || !p) return null;
  const map = pad.normalize(projectmap.replaceAll("\\", "/")).replace(/\/+$/, "") || "/";
  const los = p.replaceAll("\\", "/");
  const absoluut = isAbsoluut(los) ? pad.normalize(los) : pad.join(map, los);
  const relatief = pad.relative(map, absoluut);
  if (!relatief || relatief === ".." || relatief.startsWith("../") || isAbsoluut(relatief)) return null;
  return relatief;
}

function isBeschermd(relatief, { exact, prefixen }) {
  if (exact.has(relatief)) return true;
  return prefixen.some((prefix) => relatief.startsWith(prefix));
}

function weigerPad(relatief, { viaBash = false } = {}) {
  return {
    weiger: true,
    reden: [
      "Dit bestand hoort bij de gedeelde Stage Two-template en wordt niet per project gewijzigd.",
      "",
      `Bestand: ${relatief}`,
      ...(viaBash
        ? ["", "Dat geldt ook via de opdrachtregel (een omleiding met >, sed -i, cp, mv, rm en dergelijke)."]
        : []),
      "",
      "Wil je de nieuwste versie van dit bestand? Draai dan /stagetwo-tier2:updaten: dat brengt",
      "de hele app naar de nieuwste template, als pull request.",
      "Wil je dat het anders werkt? Los het dan op in de eigen code van de app; dat kan altijd,",
      "en niemand hoeft erop te wachten. Moet het in een volgende versie van de template voor",
      "iedereen anders, dan kan de gebruiker dat aan Stage Two doorgeven.",
      "",
      "Wijzig je het hier zonder meer, dan zet de check guard:template de pull request rood en",
      "zet de volgende update het terug.",
      "",
      "Is het bewust? Dan kan het: zet de regel `Bevestigd: templatebestanden gewijzigd` in de PR-tekst",
      "en start de sessie met STACK_ALLOW_POLICY_EDIT=1. De volgende update slaat dit bestand dan over.",
    ].join("\n"),
  };
}

/**
 * Een worktree van de Claude-app staat in de repo zelf, onder `.claude/worktrees/<naam>/`. Dat
 * is een tweede checkout van dezelfde app, dus een pad daarin telt als het pad in de app:
 * `.claude/worktrees/x/src/a.tsx` wordt `src/a.tsx`. De map van de worktree zelf (aanmaken,
 * weggooien) is van niemand: null. Elk ander pad komt ongewijzigd terug.
 */
export function binnenWorktree(relatief) {
  if (typeof relatief !== "string") return null;
  const m = /^\.claude\/worktrees(?:\/([^/]+)(?:\/(.+))?)?$/.exec(relatief);
  if (!m) return relatief;
  return m[2] ?? null;
}

/** De regel bij sessiestart in de kopie van de template bij een klant. */
export const MELDING_SJABLOON = [
  "stack: dit is de kopie van de Stage Two-template in jullie organisatie, geen app. Hij staat hier alleen",
  "om apps bij te werken en wordt bij elke nieuwe versie overschreven. Wijzig hier niets; bouwen gaat in de",
  "repo van de app zelf (/stagetwo-tier2:verder-werken), een nieuwe app begint met /stagetwo-tier2:nieuwe-app.",
].join("\n");

/** De uitleg in de kopie van de template bij een klant: hier wordt niet gebouwd. */
export const SJABLOON_REDEN = [
  "Dit is de kopie van de Stage Two-template in jullie organisatie, geen app.",
  "",
  "Deze repo staat hier alleen om apps bij te werken (/stagetwo-tier2:updaten leest hem). Bij elke",
  "nieuwe versie wordt hij in zijn geheel overschreven, dus wat je hier bouwt, gaat verloren en",
  "komt in geen enkele app terecht.",
  "",
  "Bouw in de repo van de app zelf, met /stagetwo-tier2:verder-werken. Een nieuwe app begint met",
  "/stagetwo-tier2:nieuwe-app. Moet de template zelf voor iedereen anders, dan kan de gebruiker",
  "dat aan Stage Two doorgeven; in de eigen app kan het altijd meteen.",
].join("\n");

/**
 * Schrijft deze Bash-opdracht in de kopie van de template (`projectmap`)? Elk schrijfdoel
 * binnen de map telt, en `git commit` als de opdracht in de map draait.
 */
export function schrijftInSjabloon({ commando, cwd, projectmap, env = {} }) {
  if (env?.STACK_ALLOW_POLICY_EDIT === "1" || /\bSTACK_ALLOW_POLICY_EDIT=1\b/.test(commando)) return false;
  const binnen = (map) => typeof map === "string" && (normaliseerPad(projectmap, map) !== null || zelfdeMap(projectmap, map));
  let map = cwd;
  for (const seg of segmenten(lexeer(commando))) {
    const woorden = woordenVan(seg);
    if (woorden[0] === "cd" || woorden[0] === "pushd") {
      map = volgendeMap(map, woorden[1]);
      continue;
    }
    if (schrijfdoelen(seg).paden.some((p) => padVanuit(projectmap, map, p) !== null)) return true;
    const git = woorden.findIndex((w) => naamVan(w) === "git");
    if (git !== -1) {
      const rest = woorden.slice(git + 1);
      const c = rest.indexOf("-C");
      const gitMap = c !== -1 ? volgendeMap(map, rest[c + 1]) : map;
      if (rest.includes("commit") && binnen(gitMap)) return true;
    }
  }
  return false;
}

function zelfdeMap(a, b) {
  const kaal = (p) => pad.normalize(String(p).replaceAll("\\", "/")).replace(/\/+$/, "");
  return kaal(a) === kaal(b);
}

// ---------------------------------------------------------------- beoordeelTool

/** De map met migraties; wie daarin schrijft, krijgt de databaseroute voorgehouden. */
export const MIGRATIEMAP = "supabase/migrations/";

export const MIGRATIE_CONTEXT = [
  "stack: dit is een databasewijziging. Lees vóór je verder schrijft docs/routes/databasewijziging.md",
  "in zijn geheel en loop die stappen af (stap 0: bezit deze app de database wel?), naast de",
  "route verder-werken. Migraties zijn aanvullend, elke nieuwe tabel krijgt RLS, een grant,",
  "policies en een A/B-test met `controleerAfscherming` (tests/rls/lib/afscherming.ts) in tests/rls/,",
  "of staat met een reden in `open_tabellen` van stack.config.json, en daarna `pnpm db:types`.",
  "Raakt de migratie bestaande rijen (UPDATE of DELETE), zet dan bovenin per tabel één regel",
  "`-- verwachting: <tabel> <min>-<max>`. Een leesrol van een andere app (`leesrollen` in",
  "stack.config.json) krijgt alleen select; schrijven gaat via een functie in deze app.",
].join("\n");

/**
 * Beoordeelt één gereedschapsaanroep: `{weiger, reden, context}`. Zonder manifest (geen
 * stack-repo) wordt nooit geweigerd. Bash gaat langs BASH_REGELS en daarna langs het
 * schrijven op templatebestanden; de padgereedschappen langs de beschermde paden, tenzij
 * env.STACK_ALLOW_POLICY_EDIT === "1". `cwd` is de map waarin een Bash-opdracht start
 * (standaard de projectmap); relatieve paden in de opdracht gelden vanaf daar. `context` is
 * een herinnering die de agent bij een toegestane aanroep meekrijgt (nu alleen voor
 * migraties).
 */
export function beoordeelTool({ projectmap, manifest, toolName, toolInput, env = {}, cwd = null, sjabloon = false }) {
  const toe = { weiger: false, reden: null };
  if (!manifest || typeof manifest !== "object") return toe;
  if (!toolInput || typeof toolInput !== "object") return toe;

  if (toolName === "Bash") {
    const commando = toolInput.command;
    if (typeof commando !== "string") return toe;
    const regel = bashRegel(commando, env);
    if (regel?.weiger) return regel;
    if (sjabloon && schrijftInSjabloon({ commando, cwd: cwd ?? projectmap, projectmap, env })) return { weiger: true, reden: SJABLOON_REDEN };
    const geraakt = schrijftOpTemplate({ commando, cwd: cwd ?? projectmap, projectmap, manifest, env });
    if (geraakt) return weigerPad(geraakt, { viaBash: true });
    return regel ?? toe;
  }

  if (isPrKoppeling(toolName)) return beoordeelPrKoppeling(toolInput);

  if (Object.hasOwn(PAD_VELD, toolName)) {
    if (env?.STACK_ALLOW_POLICY_EDIT === "1") return toe;
    const inProject = normaliseerPad(projectmap, toolInput[PAD_VELD[toolName]]);
    if (inProject && sjabloon) return { weiger: true, reden: SJABLOON_REDEN };
    const relatief = binnenWorktree(inProject);
    if (!relatief) return toe;
    if (isBeschermd(relatief, beschermdePaden(manifest))) return weigerPad(inProject);
    if (relatief.startsWith(MIGRATIEMAP)) return { ...toe, context: MIGRATIE_CONTEXT };
    return toe;
  }

  return toe;
}

/**
 * De eerste regel uit BASH_REGELS die deze opdracht weigert, als `{weiger: true, reden}`. Raakt de
 * opdracht alleen een waarschuwing, dan `{weiger: false, reden: null, context}`. Anders null.
 * Een regel past op een opdracht met `past(opdracht)` of `patroon`, tenzij `behalve` ook past.
 */
export function bashRegel(commando, env = {}) {
  const opdrachten = uitgevoerd(commando);
  let waarschuwing = null;
  for (const regel of BASH_REGELS) {
    const treft = (o) => (regel.past ? regel.past(o) : regel.patroon.test(o)) && !regel.behalve?.test(o);
    if (!opdrachten.some(treft)) continue;
    if (regel.tenzij?.(commando, env ?? {})) continue;
    if (regel.waarschuwing) {
      waarschuwing ??= { weiger: false, reden: null, context: regel.reden };
      continue;
    }
    return { weiger: true, reden: regel.reden };
  }
  return waarschuwing;
}

/**
 * Het eerste templatebestand (relatief pad) waar deze Bash-opdracht in schrijft, of null.
 * `cd <map>` en `pushd <map>` verleggen de map voor de opdrachten erna.
 */
export function schrijftOpTemplate({ commando, cwd, projectmap, manifest, env = {} }) {
  if (env?.STACK_ALLOW_POLICY_EDIT === "1" || /\bSTACK_ALLOW_POLICY_EDIT=1\b/.test(commando)) return null;
  const beschermd = beschermdePaden(manifest);
  let map = cwd;
  for (const seg of segmenten(lexeer(commando))) {
    const woorden = woordenVan(seg);
    if (woorden[0] === "cd" || woorden[0] === "pushd") {
      map = volgendeMap(map, woorden[1]);
      continue;
    }
    const { paden, code } = schrijfdoelen(seg);
    for (const p of paden) {
      const inProject = padVanuit(projectmap, map, p);
      const relatief = binnenWorktree(inProject);
      if (relatief && isBeschermd(relatief, beschermd)) return inProject;
    }
    for (const stuk of code) {
      const relatief = beschermdInCode(stuk, beschermd, projectmap);
      if (relatief) return relatief;
    }
  }
  return null;
}

function volgendeMap(map, doel) {
  if (typeof doel !== "string" || !doel || doel === "-" || doel.startsWith("~") || doel.includes("$")) return null;
  const los = doel.replaceAll("\\", "/");
  if (isAbsoluut(los)) return pad.normalize(los);
  return map ? pad.join(map, los) : null;
}

/** Het pad `p` uit een opdracht die in `map` draait, relatief aan de projectmap; of null. */
function padVanuit(projectmap, map, p) {
  if (typeof p !== "string" || !p || p.startsWith("~") || p.includes("$")) return null;
  const los = p.replaceAll("\\", "/");
  if (isAbsoluut(los)) return normaliseerPad(projectmap, los);
  if (!map) return null;
  return normaliseerPad(projectmap, pad.join(map.replaceAll("\\", "/"), los));
}

/** Een stukje code (node -e, python -c) dat schrijft én een beschermd pad noemt. */
const SCHRIJFT_IN_CODE =
  /\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|copyFile(?:Sync)?|rename(?:Sync)?|unlink(?:Sync)?|rmSync|createWriteStream|write_text|write_bytes|shutil\.(?:copy\w*|move)|os\.(?:remove|rename|replace|unlink))\b|\bopen\([^)]*,\s*['"][wax]/;

function beschermdInCode(code, { exact, prefixen }, projectmap) {
  if (!SCHRIJFT_IN_CODE.test(code)) return null;
  const voor = `(?:^|['"\`]|${escape(`${String(projectmap).replace(/\/+$/, "")}/`)})(?:\\./)?`;
  for (const p of exact) if (new RegExp(`${voor}${escape(p)}['"\`]`).test(code)) return p;
  for (const p of prefixen) if (new RegExp(`${voor}${escape(p)}`).test(code)) return p;
  return null;
}

function escape(tekst) {
  return tekst.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---------------------------------------------------------------- de opdrachtregel lezen

/**
 * Een kleine lezer voor één Bash-opdracht: woorden (met de aanhalingstekens eraf),
 * omleidingen (`>`, `>>`, `2>`, `&>`, `<<`) en scheidingstekens (`&&`, `||`, `;`, `|`,
 * een nieuwe regel). De tekst van een here-document slaat hij over, zodat een `>` in een
 * commitbericht geen omleiding wordt. Geen volledige shell: genoeg om te zien wat er
 * geschreven wordt.
 */
export function lexeer(tekst) {
  const tokens = [];
  const n = tekst.length;
  const heredocs = [];
  let woord = null;
  // Wat de shell binnen dubbele aanhalingstekens van dit woord toch uitvoert: `$(...)` en backticks.
  let substituties = [];
  let i = 0;
  const sluit = () => {
    if (woord !== null) tokens.push(substituties.length > 0 ? { soort: "woord", waarde: woord, substituties } : { soort: "woord", waarde: woord });
    woord = null;
    substituties = [];
  };
  while (i < n) {
    const c = tekst[i];
    if (c === "\n") {
      sluit();
      tokens.push({ soort: "scheiding", waarde: "\n" });
      i++;
      while (heredocs.length > 0) {
        const { tag, tabs, token } = heredocs.shift();
        const inhoud = [];
        while (i < n) {
          const eind = tekst.indexOf("\n", i);
          const regel = tekst.slice(i, eind === -1 ? n : eind);
          i = eind === -1 ? n : eind + 1;
          if ((tabs ? regel.replace(/^\t+/, "") : regel) === tag) break;
          inhoud.push(regel);
        }
        // De tekst van het here-document: alleen van belang als hij naar een shell gaat (`uitgevoerd`).
        token.inhoud = inhoud.join("\n");
      }
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      sluit();
      i++;
      continue;
    }
    if (c === "#" && woord === null) {
      while (i < n && tekst[i] !== "\n") i++;
      continue;
    }
    if (c === "\\") {
      if (tekst[i + 1] !== "\n") woord = (woord ?? "") + (tekst[i + 1] ?? "");
      i += 2;
      continue;
    }
    if (c === "'") {
      const eind = tekst.indexOf("'", i + 1);
      woord = (woord ?? "") + tekst.slice(i + 1, eind === -1 ? n : eind);
      i = eind === -1 ? n : eind + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let stuk = "";
      // `ruw` is dezelfde tekst, met een spatie op de plek van elk teken met een backslash ervoor:
      // een `\$(` of een backtick met backslash voert de shell niet uit.
      let ruw = "";
      while (j < n && tekst[j] !== '"') {
        if (tekst[j] === "\\" && j + 1 < n && '"\\$`'.includes(tekst[j + 1])) {
          stuk += tekst[j + 1];
          ruw += " ";
          j += 2;
        } else {
          stuk += tekst[j];
          ruw += tekst[j];
          j++;
        }
      }
      for (const m of ruw.matchAll(/`([^`]*)`|\$\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) substituties.push(m[1] ?? m[2]);
      woord = (woord ?? "") + stuk;
      i = j + 1;
      continue;
    }
    if (c === ">" || c === "<" || (c === "&" && tekst[i + 1] === ">")) {
      const m = /^(?:&>>|&>|>>|>\||>&|>|<<<|<<-|<<|<&|<>|<)/.exec(tekst.slice(i));
      if (woord !== null && /^\d+$/.test(woord)) woord = null;
      else sluit();
      const omleiding = { soort: "omleiding", waarde: m[0] };
      tokens.push(omleiding);
      i += m[0].length;
      if (m[0] === "<<" || m[0] === "<<-") {
        while (tekst[i] === " " || tekst[i] === "\t") i++;
        const d = /^(['"]?)([^\s'";&|<>()]+)\1/.exec(tekst.slice(i));
        if (d) {
          heredocs.push({ tag: d[2], tabs: m[0] === "<<-", token: omleiding });
          i += d[0].length;
        }
      }
      continue;
    }
    const scheiding = ["&&", "||", ";;", ";", "|&", "|", "&", "(", ")"].find((s) => tekst.startsWith(s, i));
    if (scheiding) {
      sluit();
      tokens.push({ soort: "scheiding", waarde: scheiding });
      i += scheiding.length;
      continue;
    }
    woord = (woord ?? "") + c;
    i++;
  }
  sluit();
  return tokens;
}

/** De tokens per losse opdracht (gesplitst op scheidingstekens), zonder lege. */
export function segmenten(tokens) {
  const uit = [[]];
  for (const t of tokens) {
    if (t.soort === "scheiding") uit.push([]);
    else uit.at(-1).push(t);
  }
  return uit.filter((s) => s.length > 0);
}

/** De woorden van een opdracht, zonder omleidingen en hun doel. */
export function woordenVan(seg) {
  const woorden = [];
  for (let k = 0; k < seg.length; k++) {
    if (seg[k].soort === "omleiding") {
      if (seg[k + 1]?.soort === "woord") k++;
      continue;
    }
    woorden.push(seg[k].waarde);
  }
  return woorden;
}

function naamVan(woord) {
  return String(woord).replaceAll("\\", "/").split("/").pop();
}

const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh"]);
const MAX_DIEPTE = 3;

/**
 * Wat deze Bash-regel uitvoert, als één tekst per losse opdracht: de woorden met een spatie
 * ertussen. Een woord met witruimte erin is tekst tussen aanhalingstekens (een commitbericht,
 * de tekst van een pull request) en wordt `""`: daar staat niets in wat wordt uitgevoerd. De
 * tekst van een here-document slaat de lezer al over. Wat een shell in zo'n tekst toch uitvoert,
 * komt als eigen opdracht terug: het argument van `bash -c` en van `eval`, een here-document
 * dat naar een shell gaat, en `$(...)` of backticks tussen dubbele aanhalingstekens.
 */
export function uitgevoerd(commando, diepte = 0) {
  const uit = [];
  if (typeof commando !== "string") return uit;
  const dieper = (tekst) => (diepte < MAX_DIEPTE ? uitgevoerd(tekst, diepte + 1) : [tekst]);
  for (const seg of segmenten(lexeer(commando))) {
    const tokens = [];
    const heredocs = [];
    for (let k = 0; k < seg.length; k++) {
      if (seg[k].soort === "omleiding") {
        if (typeof seg[k].inhoud === "string") heredocs.push(seg[k].inhoud);
        if (seg[k + 1]?.soort === "woord") k++;
        continue;
      }
      tokens.push(seg[k]);
    }
    let s = 0;
    while (s < tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[s].waarde) || VOORVOEGSELS.has(tokens[s].waarde))) s++;
    const naam = naamVan(tokens[s]?.waarde ?? "");
    const delen = [];
    tokens.forEach((t, k) => {
      if (!/\s/.test(t.waarde)) {
        delen.push(t.waarde);
        return;
      }
      const isCode = k > s && (naam === "eval" || (SHELLS.has(naam) && /^-[A-Za-z]*c$/.test(tokens[k - 1].waarde)));
      if (isCode) uit.push(...dieper(t.waarde));
      else for (const stuk of t.substituties ?? []) uit.push(...dieper(stuk));
      delen.push('""');
    });
    if (delen.length > 0) uit.push(delen.join(" "));
    if (SHELLS.has(naam)) for (const inhoud of heredocs) uit.push(...dieper(inhoud));
  }
  return uit;
}

const SCHRIJF_OMLEIDING = new Set([">", ">>", ">|", "&>", "&>>", "<>"]);
const VOORVOEGSELS = new Set(["sudo", "env", "command", "exec", "nohup", "time", "builtin"]);
const SCHRIJVERS = new Set(["rm", "unlink", "truncate", "touch", "shred", "tee"]);
const INTERPRETERS = new Set(["node", "python", "python3", "ruby", "deno", "bun"]);

/**
 * Waar één opdracht in schrijft: `paden` (zoals ze in de opdracht staan) en `code` (een
 * stukje node -e of python -c, dat beschermdInCode leest).
 */
export function schrijfdoelen(seg) {
  const paden = [];
  const code = [];
  for (let k = 0; k < seg.length; k++) {
    const t = seg[k];
    if (t.soort !== "omleiding" || seg[k + 1]?.soort !== "woord") continue;
    const doel = seg[k + 1].waarde;
    if (SCHRIJF_OMLEIDING.has(t.waarde) || (t.waarde === ">&" && !/^(?:\d+|-)$/.test(doel))) paden.push(doel);
  }
  const alle = woordenVan(seg);
  let s = 0;
  while (s < alle.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(alle[s]) || VOORVOEGSELS.has(alle[s]))) s++;
  if (s >= alle.length) return { paden, code };
  const naam = naamVan(alle[s]);
  const args = alle.slice(s + 1);
  const isVlag = (a) => a.startsWith("-") && a !== "-";
  const gewoon = args.filter((a) => !isVlag(a) && a !== "");

  if (SCHRIJVERS.has(naam)) paden.push(...gewoon);
  else if (naam === "sed" || naam === "gsed") {
    if (args.some((a) => /^-[A-Za-z]*i/.test(a) || a.startsWith("--in-place"))) paden.push(...gewoon);
  } else if (naam === "perl") {
    if (args.some((a) => /^-[A-Za-z]*i/.test(a))) paden.push(...gewoon);
    else code.push(...naVlag(args, ["-e", "-E"]));
  } else if (naam === "cp" || naam === "install" || naam === "ln" || naam === "mv") {
    const t = args.indexOf("-t");
    const doel = t !== -1 ? args[t + 1] : gewoon.at(-1);
    const bronnen = gewoon.filter((a) => a !== doel);
    if (doel) paden.push(doel, ...bronnen.map((b) => `${doel.replace(/\/+$/, "")}/${naamVan(b)}`));
    if (naam === "mv") paden.push(...bronnen);
  } else if (naam === "dd") {
    for (const a of args) if (a.startsWith("of=")) paden.push(a.slice(3));
  } else if (naam === "git") {
    let k = 0;
    let basis = "";
    while (k < args.length && args[k].startsWith("-")) {
      if (args[k] === "-C") {
        basis = `${args[k + 1] ?? ""}/`;
        k += 2;
      } else k++;
    }
    if (args[k] === "rm" || args[k] === "mv") paden.push(...args.slice(k + 1).filter((a) => !isVlag(a)).map((a) => `${basis}${a}`));
  } else if (INTERPRETERS.has(naam)) {
    code.push(...naVlag(args, ["-e", "-c", "-p", "--eval", "--print"]));
  }
  return { paden, code };
}

function naVlag(args, vlaggen) {
  const uit = [];
  for (let k = 0; k < args.length - 1; k++) if (vlaggen.includes(args[k])) uit.push(args[k + 1]);
  return uit;
}

// ---------------------------------------------------------------- werkmap

/**
 * Beoordeelt een gereedschapsaanroep in een werkmap (de map boven de apps, zonder eigen
 * manifest; zie lib/werkmap.mjs). `apps` is de lijst uit appsInWerkmap. Een pad wordt
 * beoordeeld in de app waar het in staat; buiten een app is alles toegestaan. Een
 * Bash-opdracht valt onder BASH_REGELS als hij in een app draait (de cwd ligt in een app,
 * of de opdracht noemt er een met `cd`, `git -C`, `pnpm --dir`, `--repo`/`-R` of het pad
 * `repos/<eigenaar>/<app>/...` van `gh api`), en het
 * schrijven op templatebestanden wordt voor elke app bekeken.
 */
export function beoordeelWerkmap({ werkmap, apps, toolName, toolInput, env = {}, cwd = null }) {
  const toe = { weiger: false, reden: null };
  if (!Array.isArray(apps) || apps.length === 0 || !toolInput || typeof toolInput !== "object") return toe;

  if (Object.hasOwn(PAD_VELD, toolName)) {
    const veld = PAD_VELD[toolName];
    const relatief = normaliseerPad(werkmap, toolInput[veld]);
    const app = appVanRelatief(relatief, apps);
    if (!app) return toe;
    // Het pad als absoluut pad doorgeven: relatief is het ten opzichte van de werkmap, niet van de app.
    const absoluut = pad.join(pad.normalize(werkmap.replaceAll("\\", "/")), relatief);
    return beoordeelTool({ projectmap: app.map, manifest: app.manifest, toolName, toolInput: { ...toolInput, [veld]: absoluut }, env, sjabloon: app.sjabloon === true });
  }

  // De GitHub-koppeling noemt de repo in een eigen veld: de regel geldt als dat een app van hier is.
  if (isPrKoppeling(toolName)) {
    return apps.some((a) => a.naam === toolInput.repo) ? beoordeelPrKoppeling(toolInput) : toe;
  }

  if (toolName === "Bash") {
    const commando = toolInput.command;
    if (typeof commando !== "string") return toe;
    const start = cwd && normaliseerPad(werkmap, cwd) ? cwd : werkmap;
    const regel = appsInOpdracht({ commando, werkmap, cwd: start, apps }).length > 0 ? bashRegel(commando, env) : null;
    if (regel?.weiger) return regel;
    for (const app of apps) {
      if (app.sjabloon === true && schrijftInSjabloon({ commando, cwd: start, projectmap: app.map, env })) return { weiger: true, reden: SJABLOON_REDEN };
      const geraakt = schrijftOpTemplate({ commando, cwd: start, projectmap: app.map, manifest: app.manifest, env });
      if (geraakt) return weigerPad(`${app.naam}/${geraakt}`, { viaBash: true });
    }
    if (regel) return regel;
  }
  return toe;
}

function appVanRelatief(relatief, apps) {
  if (!relatief) return null;
  const eerste = relatief.split("/")[0];
  return apps.find((a) => a.naam === eerste) ?? null;
}

/** De apps waarin deze opdracht draait of die hij met naam aanwijst. */
export function appsInOpdracht({ commando, werkmap, cwd, apps }) {
  const gevonden = new Set();
  const opPad = (map) => {
    const app = appVanRelatief(map ? normaliseerPad(werkmap, map) : null, apps);
    if (app) gevonden.add(app);
  };
  opPad(cwd);
  let map = cwd;
  for (const seg of segmenten(lexeer(commando))) {
    const woorden = woordenVan(seg);
    if (woorden[0] === "cd" || woorden[0] === "pushd") {
      map = volgendeMap(map, woorden[1]);
      opPad(map);
      continue;
    }
    for (let k = 0; k < woorden.length - 1; k++) {
      const w = woorden[k];
      const volgende = woorden[k + 1];
      if (w === "-C" || w === "--dir" || w === "--prefix") opPad(volgendeMap(map, volgende));
      if (w === "--repo" || w === "-R") {
        const app = apps.find((a) => a.naam === String(volgende).split("/").pop());
        if (app) gevonden.add(app);
      }
    }
    // `gh api repos/<eigenaar>/<app>/...` wijst de app aan in het pad.
    for (const w of woorden) {
      const m = /^\/?repos\/[^/]+\/([^/?]+)/.exec(w);
      const app = m && apps.find((a) => a.naam === m[1]);
      if (app) gevonden.add(app);
    }
  }
  return [...gevonden];
}

/**
 * De ene regel bij sessiestart in een werkmap: welke apps hier staan, dat wijzigingen via
 * verder-werken in de map van de app gaan, en alleen als er apps achterlopen ook welke. Niets
 * uit een logboek of geschiedenis: dat gaat vervelen (Christijn 29-10).
 */
export function meldingWerkmap({ apps, eigenaren = [], versieOpAfstand = null, versies = null }) {
  if (!Array.isArray(apps) || apps.length === 0) return null;
  // De kopie van de template is geen app: apart noemen, en nooit als achterloper.
  const sjablonen = apps.filter((a) => a.sjabloon === true);
  const kopie = sjablonen.length > 0 ? ` De kopie van de template (${opsomming(sjablonen.map((a) => a.naam))}) staat hier alleen om apps bij te werken: daar wijzig je niets.` : "";
  apps = apps.filter((a) => a.sjabloon !== true);
  if (apps.length === 0) return `stack:${kopie}`;
  const van = eigenaren.length > 0 ? ` van ${opsomming(eigenaren)}` : "";
  let regel = `stack: je staat boven de apps${van}: ${opsomming(apps.map((a) => a.naam))}; wijzigingen gaan via /stagetwo-tier2:verder-werken in de map van de app.${kopie}`;
  // Elke app tegen de nieuwste versie van zijn eigen template (twee templates sinds versie 43);
  // `versieOpAfstand` alleen is de gewone template, zoals vóór 43.
  const doelen = versies && typeof versies === "object" ? versies : { [TEMPLATE_GEWOON]: versieOpAfstand };
  const doelVan = (a) => doelen[templateVan(a.manifest)];
  const achter = apps.filter((a) => isKleinGetal(a.versie) && isKleinGetal(doelVan(a)) && a.versie < doelVan(a));
  if (achter.length > 0) {
    const eenDoel = new Set(achter.map(doelVan)).size === 1;
    const lijst = eenDoel
      ? `Achter op de nieuwste template (versie ${doelVan(achter[0])}): ${opsomming(achter.map((a) => `${a.naam} (versie ${a.versie})`))}`
      : `Achter op de nieuwste versie van hun template: ${opsomming(achter.map((a) => `${a.naam} (versie ${a.versie}, nieuwste ${doelVan(a)})`))}`;
    regel += ` ${lijst}; noem dat één keer en bied /stagetwo-tier2:updaten aan, zonder het uit te voeren.`;
  }
  return regel;
}

function opsomming(namen) {
  return namen.length <= 1 ? (namen[0] ?? "") : `${namen.slice(0, -1).join(", ")} en ${namen.at(-1)}`;
}

/** De bestandsnaam (zonder .json) van de stempel van een werkmap. */
export function werkmapStempelNaam(werkmap) {
  return `werkmap_${veilig(werkmap ?? "onbekend") || "onbekend"}`;
}

// ---------------------------------------------------------------- sessiestart

const DAG_MS = 24 * 60 * 60 * 1000;

/**
 * Moet de hook op afstand kijken? Alleen zonder stempel, met een onleesbare stempel of
 * als de vorige controle 24 uur of langer geleden is (R6: hooguit één keer per dag per
 * repo). De hook vraagt dit vóór de netwerkvraag, zodat een tweede sessie op dezelfde
 * dag GitHub niet aanraakt.
 */
export function moetControleren({ stempel, nu }) {
  const t = Date.parse(stempel?.tijdstip ?? "");
  if (Number.isNaN(t)) return true;
  return nu.getTime() - t >= DAG_MS;
}

function isKleinGetal(n) {
  return Number.isSafeInteger(n) && n >= 0 && n < 1_000_000;
}

/**
 * De beslissing bij sessiestart: `{melding, nieuweStempel}`. Geen melding zonder lokale
 * versie, zonder versie op afstand (geen netwerk, geen tag), bij een gelijke of lagere
 * versie op afstand (wel een stempel, want de controle is gedaan) of binnen 24 uur na de
 * vorige controle (dan ook geen nieuwe stempel: er is niet gekeken). De melding is
 * context met een instructie aan de agent (KTD7).
 *
 * Met `bronFout` "manifest" zegt het manifest van de app niet eenduidig uit welke template hij
 * komt (`manifestFout` zegt wat er mis is); ook dan hooguit één keer per dag een melding.
 *
 * Met `bronFout` "niet-in-levering" (de app is van de openbare template en die zit niet in de
 * levering van de klant) volgt hooguit één keer per dag een melding daarover, zonder netwerk.
 *
 * Uitzondering op "geen versie op afstand": met `bronFout` "geen-toegang" (GitHub weigert of
 * kent de repo `bron` niet, zie versie-op-afstand.mjs) volgt wel een melding, met een stempel,
 * dus hooguit één keer per dag. Dat gebeurt als een app na het afschermen van de bronrepo
 * nog niet op de kopie van de klant staat; stil blijven zou betekenen dat er nooit meer een
 * nieuwe versie gemeld wordt zonder dat iemand het merkt. Met `openbaar` (de app is van de
 * openbare template uit de levering) zegt die melding wat de owner aan die levering doet.
 *
 * `uitgaven` komt uit het changelog op stagetwo.nl (lib/updates.mjs, uitgavenTussen): de
 * uitgaven tussen de lokale versie en die op afstand, nieuwste eerst. Dan noemt de melding wat
 * er nieuw is (hooguit drie titels) en, als een uitgave `actieNodig` heeft, wat er moet en vóór
 * wanneer, met de vraag het nadrukkelijk aan te bieden. Een lege lijst (site onbereikbaar,
 * onbekend formaat) geeft de melding zonder changelog.
 */
export function beoordeelStart({ versieLokaal, versieOpAfstand, stempel, nu, bronFout = null, bron = null, manifestFout = null, openbaar = false, uitgaven = [] }) {
  const niets = { melding: null, nieuweStempel: null };
  if (!isKleinGetal(versieLokaal)) return niets;
  // Het manifest zegt niet eenduidig uit welke template de app komt (sinds versie 43): hooguit
  // één keer per dag zeggen wat er mis is, zonder netwerk.
  if (bronFout === "manifest") {
    if (!moetControleren({ stempel, nu })) return niets;
    const melding = [
      `stack: ${manifestFout ?? "het manifest van deze app (.claude/stack-manifest.json) klopt niet"}.`,
      "Bouwen gaat gewoon door; alleen bijwerken naar een nieuwe versie kan zo niet. Zeg het één keer aan de gebruiker, in gewone taal, en voer zelf niets uit.",
    ].join("\n");
    return { melding, nieuweStempel: { versieOpAfstand: null, tijdstip: nu.toISOString() } };
  }
  // Een app van de openbare template, terwijl die niet in de levering zit (sinds versie 43).
  if (bronFout === "niet-in-levering") {
    if (!moetControleren({ stempel, nu })) return niets;
    const melding = [
      `stack: ${NIET_IN_LEVERING}.`,
      "Dit blokkeert niets. Zeg het één keer aan de gebruiker, in gewone taal, en voer zelf niets uit.",
    ].join("\n");
    return { melding, nieuweStempel: { versieOpAfstand: null, tijdstip: nu.toISOString() } };
  }
  if (!isKleinGetal(versieOpAfstand)) {
    if (bronFout !== "geen-toegang" || !moetControleren({ stempel, nu })) return niets;
    // De openbare template uit de levering die niet bereikbaar is: installatie helpt dan niet,
    // de levering in die repo is (nog) niet gelukt. Zeggen wat de owner doet.
    if (openbaar) {
      const melding = [
        `stack: ${openbaarNietBereikbaar(bron ?? "de openbare template")}.`,
        "Dit blokkeert niets. Zeg het één keer aan de gebruiker, in gewone taal, en voer zelf niets uit.",
      ].join("\n");
      return { melding, nieuweStempel: { versieOpAfstand: null, tijdstip: nu.toISOString() } };
    }
    const melding = [
      `stack: de plugin kan de nieuwste versie van de Stage Two-template niet opvragen bij ${bron ?? "de template"}`,
      "(GitHub kent die repo niet of geeft geen toegang). Daardoor komt een nieuwe versie hier niet als melding",
      "binnen. Dit blokkeert niets: de app werkt gewoon door. Zeg dit één keer aan de gebruiker, in gewone taal,",
      "en bied aan het samen goed te zetten: meestal moet deze computer nog naar de kopie van de werkwijze in de",
      "eigen organisatie, en dat doet /stagetwo-tier2:installatie (de app volgt met /stagetwo-tier2:updaten).",
      "Voer zelf niets uit voordat de gebruiker dat wil.",
    ].join("\n");
    return { melding, nieuweStempel: { versieOpAfstand: null, tijdstip: nu.toISOString() } };
  }
  if (!moetControleren({ stempel, nu })) return niets;
  const nieuweStempel = { versieOpAfstand, tijdstip: nu.toISOString() };
  if (versieOpAfstand <= versieLokaal) return { melding: null, nieuweStempel };
  const lijst = Array.isArray(uitgaven) ? uitgaven.filter((u) => u && typeof u.titel === "string") : [];
  if (lijst.length === 0) {
    const melding = [
      `stack: er is een nieuwere versie van de Stage Two-template. Deze app staat op versie ${versieLokaal},`,
      `de template is op versie ${versieOpAfstand}.`,
      NOEM_BIJWERKEN,
    ].join("\n");
    return { melding, nieuweStempel };
  }
  const regels = [
    `stack: er is een nieuwere versie van de Stage Two-template. Deze app staat op versie ${versieLokaal},`,
    `de template is op versie ${versieOpAfstand}. Wat er nieuw is (nieuwste eerst):`,
    ...lijst.slice(0, MAX_TITELS).map((u) => `- versie ${u.versie}: ${u.titel}`),
  ];
  if (lijst.length > MAX_TITELS) regels.push(`- en ${lijst.length - MAX_TITELS} eerdere uitgave(n)`);
  regels.push(`Alles staat op ${PAGINA_URL}.`);
  const actie = actieUit(lijst);
  if (actie) {
    const wanneer = actie.voor ? ` vóór ${datumNL(actie.voor)}` : "";
    regels.push(
      `Deze update is nodig${wanneer}: ${actie.wat}`,
      "Zeg dit duidelijk aan de gebruiker, met de datum, en bied /stagetwo-tier2:updaten nadrukkelijk aan",
      "(dat opent een pull request), niet terloops. Voer het niet uit zonder dat de gebruiker erom vraagt.",
    );
  } else {
    regels.push(
      NOEM_BIJWERKEN,
    );
  }
  return { melding: regels.join("\n"), nieuweStempel };
}

const MAX_TITELS = 3;

/**
 * Wanneer de sessie een nieuwere versie noemt (uitgave 50, melding #150): niet achter een antwoord
 * op iets anders, maar als het de vraag raakt, of één keer aan het begin van het eerste antwoord.
 */
const NOEM_BIJWERKEN = [
  "Noem dit alleen als de gebruiker ernaar vraagt of als het raakt aan wat hij vraagt; anders één keer",
  "kort aan het begin van je eerste antwoord, nooit als toevoeging achter een antwoord op iets anders.",
  "Bied dan /stagetwo-tier2:updaten aan om de app bij te werken (dat opent een pull request).",
  "Voer het niet uit zonder dat de gebruiker erom vraagt.",
].join("\n");

// ---------------------------------------------------------------- andere apps

/**
 * De regel over andere apps van het bedrijf die achterlopen (lib/andere-apps.mjs), of null
 * als er geen zijn. `dezeAppBij` zegt of de open app zelf op de nieuwste versie staat; ook
 * dan volgt de regel, want anders hoort niemand over een app die nooit meer open gaat.
 */
export function meldingAndereApps({ apps, dezeAppBij }) {
  if (!Array.isArray(apps) || apps.length === 0) return null;
  const MAX = 5;
  const namen = apps.slice(0, MAX).map((a) => `${a.naam} (versie ${a.versie})`);
  if (apps.length > MAX) namen.push(`nog ${apps.length - MAX} andere`);
  const opsomming = namen.length === 1 ? namen[0] : `${namen.slice(0, -1).join(", ")} en ${namen.at(-1)}`;
  const aantal = apps.length === 1 ? "1 andere app loopt" : `${apps.length} andere apps lopen`;
  return [
    dezeAppBij
      ? `stack: deze app is bij, maar ${aantal} achter: ${opsomming}.`
      : `stack: ook ${aantal} achter: ${opsomming}.`,
    "Noem dit één keer aan de gebruiker en bied /stagetwo-tier2:updaten aan; dat werkt ook apps bij die",
    "niet op deze computer staan. Voer het niet uit zonder dat de gebruiker erom vraagt.",
  ].join("\n");
}

/** De bestandsnaam (zonder .json) van de stempel voor de andere apps: één per organisatie. */
export function orgStempelNaam(eigenaar) {
  return `org_${veilig(eigenaar ?? "onbekend") || "onbekend"}`;
}

// ---------------------------------------------------------------- stempelnaam

function veilig(tekst) {
  return String(tekst).replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
}

/**
 * De bestandsnaam (zonder .json) van de stempel: `<eigenaar>_<repo>` uit de origin-URL
 * (https, ssh met git@host:pad, of ssh://), anders een veilige naam uit de projectmap.
 * Zo krijgen twee repo's van dezelfde klant twee stempels, ook zonder origin.
 */
export function stempelNaam({ origin, projectmap }) {
  if (typeof origin === "string") {
    const url = origin.trim().replace(/\.git$/, "");
    const m = /^(?:[a-z+]+:\/\/[^/]+\/|[^/@:]+@[^/:]+:|)(?:.*\/)?([^/:]+)\/([^/:]+)$/.exec(url);
    if (m && /[:/]/.test(url)) {
      const naam = `${veilig(m[1])}_${veilig(m[2])}`;
      if (naam.length > 1 && !naam.startsWith("_") && !naam.endsWith("_")) return naam;
    }
  }
  return `map_${veilig(projectmap ?? "onbekend") || "onbekend"}`;
}
