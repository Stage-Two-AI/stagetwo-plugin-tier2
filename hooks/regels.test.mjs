/**
 * Tests voor de hook van de plugin (U3 en U4): de zuivere regels uit regels.mjs, de
 * parser en de netwerkvraag uit versie-op-afstand.mjs (met een exec-stub, dus zonder
 * netwerk), en de hook zelf als proces met een tijdelijke projectmap.
 *
 * De hook krijgt in de procestests STACK_VERSIE_OP_AFSTAND_TEST mee, de testhaak die de
 * netwerkvraag vervangt (zie stack-hook.mjs), zodat geen enkel scenario GitHub raakt. Het
 * changelog en de andere apps staan standaard op "geen" (STAGETWO_UPDATES_TEST en
 * STAGETWO_ANDERE_APPS_TEST); een test die ze nodig heeft, geeft ze mee.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BASH_REGELS,
  BESCHERMDE_PREFIXEN,
  MATCHER,
  MIGRATIE_CONTEXT,
  appsInOpdracht,
  beoordeelStart,
  beoordeelTool,
  beoordeelWerkmap,
  beschermdePaden,
  binnenWorktree,
  isPrKoppeling,
  lexeer,
  meldingAndereApps,
  meldingWerkmap,
  schrijfdoelen,
  segmenten,
  uitgevoerd,
  MELDING_SJABLOON,
  SJABLOON_REDEN,
  moetControleren,
  normaliseerPad,
  orgStempelNaam,
  stempelNaam,
  werkmapStempelNaam,
} from "./regels.mjs";
import { bronOpAfstand, hoogsteStackVersie, soortFout, versieOpAfstand } from "./versie-op-afstand.mjs";

const HIER = dirname(fileURLToPath(import.meta.url));
const HOOK = join(HIER, "stack-hook.mjs");
const PROJECT = "/home/klant/app";

// Een verkleinde kopie van .claude/stack-manifest.json uit de template (versie 9-vorm,
// met manifestFormaat), zodat de tests niet afhangen van een checkout van de template.
const MANIFEST = {
  manifestFormaat: 1,
  variant: "cloudflare",
  stackVersion: 9,
  vanDeTemplate: {
    vervangen: [
      ".claude/settings.json",
      ".claude/stack-manifest.json",
      ".claude/stack-version",
      "CLAUDE.md",
      ".github/workflows/ci.yml",
      ".github/workflows/deploy-db.yml",
      ".github/pull_request_template.md",
      "scripts/guard-template.mjs",
      "scripts/dev.mjs",
      "docs/WERKWIJZE.md",
      "docs/routes/verder-werken.md",
      "biome.json",
    ],
    sleutelsSamenvoegen: { "package.json": ["scripts", "devDependencies"] },
    tussenMarkeringen: { "AGENTS.md": "stack" },
  },
  vanHetProject: ["src/**", ".github/CODEOWNERS", "README.md"],
};

const TOE = { weiger: false, reden: null };
const bewerk = (file_path, extra = {}) =>
  beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST, toolName: "Edit", toolInput: { file_path }, ...extra });
const bash = (command, env = {}) =>
  beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST, toolName: "Bash", toolInput: { command }, env });

function geweigerd(uit, ...fragmenten) {
  assert.equal(uit.weiger, true, "hoort geweigerd te zijn");
  assert.equal(typeof uit.reden, "string");
  for (const f of fragmenten) assert.ok(uit.reden.includes(f), `reden hoort "${f}" te bevatten, maar is:\n${uit.reden}`);
  assert.doesNotMatch(uit.reden, /\u2014/, "geen em-dashes in klantgerichte tekst");
}

/** Een waarschuwing (uitgave 50): niet geweigerd, wel een herinnering als context. */
function gewaarschuwd(uit, ...fragmenten) {
  assert.equal(uit.weiger, false, "hoort niet geweigerd te zijn");
  assert.equal(typeof uit.context, "string", "hoort een waarschuwing te geven");
  for (const f of fragmenten) assert.ok(uit.context.includes(f), `waarschuwing hoort "${f}" te bevatten, maar is:\n${uit.context}`);
  assert.doesNotMatch(uit.context, /\u2014/, "geen em-dashes in klantgerichte tekst");
}

// ---------------------------------------------------------------- BASH_REGELS en matcher

test("regels: BASH_REGELS zijn de vier regels uit guard.mjs plus de conceptregel, met patroon, tenzij en reden", () => {
  assert.equal(BASH_REGELS.length, 5);
  for (const r of BASH_REGELS) {
    assert.ok(r.patroon instanceof RegExp || typeof r.past === "function");
    assert.equal(typeof r.reden, "string");
    assert.doesNotMatch(r.reden, /\u2014/);
  }
  assert.equal(typeof BASH_REGELS[0].tenzij, "function");
});

test("regels: de matcher noemt precies de gereedschappen die de hook beoordeelt", () => {
  assert.equal(MATCHER, "Edit|Write|MultiEdit|NotebookEdit|Bash|mcp__.*__create_pull_request");
  // De hook draait alleen voor wat in hooks.json staat: die twee horen gelijk te blijven.
  const hooks = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "hooks.json"), "utf8"));
  assert.equal(hooks.hooks.PreToolUse[0].matcher, MATCHER);
  assert.match("mcp__github__create_pull_request", new RegExp(`^(?:${MATCHER})$`));
});

// ---------------------------------------------------------------- beschermdePaden

test("paden: exact = vervangen plus .github/CODEOWNERS; geen prefixen meer", () => {
  const { exact, prefixen } = beschermdePaden(MANIFEST);
  assert.ok(exact.has(".github/workflows/ci.yml"));
  assert.ok(exact.has("biome.json"));
  assert.ok(exact.has("docs/routes/verder-werken.md"));
  assert.ok(exact.has(".github/CODEOWNERS"));
  assert.ok(!exact.has("AGENTS.md"), "markeringsbestand: het projectdeel mag bewerkt worden");
  assert.ok(!exact.has("package.json"), "sleutelsbestand: het projectdeel mag bewerkt worden");
  // Sinds uitgave 50 geen prefixen meer: een nieuw bestand in .claude/ of .github/workflows/ is van het project.
  assert.deepEqual(prefixen, []);
  assert.deepEqual(BESCHERMDE_PREFIXEN, []);
});

test("paden: een manifest zonder vervangen-lijst geeft alleen CODEOWNERS en de prefixen", () => {
  const { exact } = beschermdePaden({ vanDeTemplate: {} });
  assert.deepEqual([...exact], [".github/CODEOWNERS"]);
  assert.deepEqual([...beschermdePaden(null).exact], [".github/CODEOWNERS"]);
});

// ---------------------------------------------------------------- normaliseerPad

test("pad: relatief, absoluut en met backslashes komt alles uit op hetzelfde relatieve pad", () => {
  assert.equal(normaliseerPad(PROJECT, ".github/workflows/ci.yml"), ".github/workflows/ci.yml");
  assert.equal(normaliseerPad(PROJECT, "./.github/workflows/ci.yml"), ".github/workflows/ci.yml");
  assert.equal(normaliseerPad(PROJECT, `${PROJECT}/.github/workflows/ci.yml`), ".github/workflows/ci.yml");
  assert.equal(normaliseerPad(`${PROJECT}/`, `${PROJECT}/src/App.tsx`), "src/App.tsx");
  assert.equal(normaliseerPad(PROJECT, ".github\\workflows\\ci.yml"), ".github/workflows/ci.yml");
  assert.equal(normaliseerPad("C:\\Users\\klant\\app", "C:\\Users\\klant\\app\\biome.json"), "biome.json");
  assert.equal(normaliseerPad(PROJECT, "src/../biome.json"), "biome.json");
});

test("pad: buiten de projectmap telt als buiten (null)", () => {
  assert.equal(normaliseerPad(PROJECT, "../ander/biome.json"), null);
  assert.equal(normaliseerPad(PROJECT, "/home/klant/ander/biome.json"), null);
  assert.equal(normaliseerPad(PROJECT, "/home/klant/app-2/biome.json"), null, "geen prefix-verwarring tussen app en app-2");
  assert.equal(normaliseerPad(PROJECT, ".."), null);
  assert.equal(normaliseerPad(PROJECT, ""), null);
  assert.equal(normaliseerPad(PROJECT, 42), null);
});

// ---------------------------------------------------------------- beoordeelTool: paden

test("tool: Edit van .github/workflows/ci.yml wordt geweigerd en de reden noemt /stagetwo-tier2:updaten", () => {
  geweigerd(bewerk(".github/workflows/ci.yml"), "/stagetwo-tier2:updaten", ".github/workflows/ci.yml", "Stage Two", "guard:template");
});

test("tool: src/App.tsx, AGENTS.md en package.json zijn toegestaan", () => {
  assert.deepEqual(bewerk("src/App.tsx"), TOE);
  assert.deepEqual(bewerk(`${PROJECT}/src/App.tsx`), TOE);
  assert.deepEqual(bewerk("AGENTS.md"), TOE);
  assert.deepEqual(bewerk("package.json"), TOE);
  assert.deepEqual(bewerk("README.md"), TOE);
});

test("tool: .github/CODEOWNERS wordt geweigerd, ook al staat het in vanHetProject", () => {
  geweigerd(bewerk(".github/CODEOWNERS"), ".github/CODEOWNERS");
});

test("tool: nieuwe bestanden in .github/workflows/ en .claude/ mogen, de bestanden uit het manifest niet (uitgave 50)", () => {
  assert.deepEqual(bewerk(".github/workflows/nachtwerk.yml"), TOE);
  assert.deepEqual(bewerk(".claude/settings.local.json"), TOE);
  assert.deepEqual(bewerk(".claude/hooks/x.mjs"), TOE);
  geweigerd(bewerk(".github/workflows/ci.yml"), ".github/workflows/ci.yml");
  geweigerd(bewerk(".claude/settings.json"), ".claude/settings.json");
  assert.deepEqual(bewerk("docs/routes/eigen.md"), TOE);
});

test("tool: Write, MultiEdit en NotebookEdit worden op hun padveld beoordeeld", () => {
  const t = (toolName, toolInput) => beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST, toolName, toolInput });
  geweigerd(t("Write", { file_path: "biome.json", content: "{}" }), "biome.json");
  geweigerd(t("MultiEdit", { file_path: "CLAUDE.md", edits: [] }), "CLAUDE.md");
  geweigerd(t("NotebookEdit", { notebook_path: "CLAUDE.md" }), "CLAUDE.md");
  assert.deepEqual(t("NotebookEdit", { notebook_path: ".claude/proef.ipynb" }), TOE, "een nieuw bestand in .claude/ is van het project");
  assert.deepEqual(t("NotebookEdit", { notebook_path: "notebooks/proef.ipynb" }), TOE);
  assert.deepEqual(t("Read", { file_path: "biome.json" }), TOE, "buiten de matcher: niet beoordeeld");
});

test("tool: een Windows-pad met backslashes wordt genormaliseerd en geweigerd", () => {
  geweigerd(bewerk(".github\\workflows\\ci.yml"), ".github/workflows/ci.yml");
  const uit = beoordeelTool({
    projectmap: "C:\\Users\\klant\\app",
    manifest: MANIFEST,
    toolName: "Edit",
    toolInput: { file_path: "C:\\Users\\klant\\app\\.github\\workflows\\ci.yml" },
  });
  geweigerd(uit, ".github/workflows/ci.yml");
});

test("tool: een pad met .. buiten de projectmap is toegestaan (buiten is niet beschermd)", () => {
  assert.deepEqual(bewerk("../ander/.github/workflows/ci.yml"), TOE);
  assert.deepEqual(bewerk("/ergens/anders/biome.json"), TOE);
});

test("tool: een absoluut pad binnen de projectmap wordt juist herkend", () => {
  geweigerd(bewerk(`${PROJECT}/biome.json`), "biome.json");
  geweigerd(bewerk(`${PROJECT}/src/../biome.json`), "biome.json");
  assert.deepEqual(bewerk(`${PROJECT}/src/biome.json`), TOE);
});

test("tool: STACK_ALLOW_POLICY_EDIT=1 laat padbewerkingen door, maar niet de Bash-regels", () => {
  const env = { STACK_ALLOW_POLICY_EDIT: "1" };
  assert.deepEqual(bewerk(".github/workflows/ci.yml", { env }), TOE);
  assert.deepEqual(bewerk(".claude/settings.json", { env }), TOE);
  geweigerd(bash("git push --force", env), "force push");
  geweigerd(bewerk(".github/workflows/ci.yml", { env: { STACK_ALLOW_POLICY_EDIT: "0" } }), "/stagetwo-tier2:updaten");
});

test("tool: zonder manifest wordt nooit geweigerd (AE7)", () => {
  const t = (toolName, toolInput) => beoordeelTool({ projectmap: PROJECT, manifest: null, toolName, toolInput });
  assert.deepEqual(t("Edit", { file_path: ".github/workflows/ci.yml" }), TOE);
  assert.deepEqual(t("Bash", { command: "git push --force" }), TOE);
  assert.deepEqual(t("Bash", { command: "pnpm dev" }), TOE);
});

test("tool: kapotte invoer is een no-op", () => {
  const t = (toolName, toolInput) => beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST, toolName, toolInput });
  assert.deepEqual(t("Edit", {}), TOE);
  assert.deepEqual(t("Edit", null), TOE);
  assert.deepEqual(t("Edit", { file_path: 12 }), TOE);
  assert.deepEqual(t("Bash", { command: 12 }), TOE);
  assert.deepEqual(t(undefined, undefined), TOE);
  assert.deepEqual(beoordeelTool({ projectmap: "", manifest: MANIFEST, toolName: "Edit", toolInput: { file_path: "biome.json" } }), TOE);
});

// ---------------------------------------------------------------- beoordeelTool: Bash

test("bash: pnpm dev zonder STACK_ALLOW_DEV=1 geweigerd, met toegestaan", () => {
  geweigerd(bash("pnpm dev"), "Geen dev-server", "STACK_ALLOW_DEV=1");
  geweigerd(bash("npm run dev"), "Geen dev-server");
  geweigerd(bash("vite"), "Geen dev-server");
  assert.deepEqual(bash("STACK_ALLOW_DEV=1 pnpm dev"), TOE);
  assert.deepEqual(bash("pnpm dev", { STACK_ALLOW_DEV: "1" }), TOE);
  assert.deepEqual(bash("vite build"), TOE);
  assert.deepEqual(bash("pnpm test"), TOE);
});

test("bash: een gewone force push en een push naar main worden geweigerd, op het doel van de push (uitgave 50)", () => {
  geweigerd(bash("git push --force"), "force push", "--force-with-lease");
  geweigerd(bash("git push -f"), "force push");
  geweigerd(bash("git push origin +feat"), "force push");
  geweigerd(bash("git push --force-with-lease origin main"), "Rechtstreeks naar main");
  geweigerd(bash("git push origin main"), "Rechtstreeks naar main");
  geweigerd(bash("git push origin HEAD:master"), "Rechtstreeks naar main");
  geweigerd(bash("git push -u origin refs/heads/main"), "Rechtstreeks naar main");
  assert.deepEqual(bash("git push --force-with-lease origin feat"), TOE, "naar een eigen branch mag dat");
  assert.deepEqual(bash("git push --force-with-lease"), TOE);
  assert.deepEqual(bash("git push -u origin fix-main-menu"), TOE, "het woord main in een branchnaam is geen push naar main");
  assert.deepEqual(bash("git push -u origin main-menu"), TOE);
  assert.deepEqual(bash("git push origin feat:feat-main"), TOE);
  assert.deepEqual(bash("git push -u origin feat/x"), TOE);
  assert.deepEqual(bash("git push"), TOE);
  assert.deepEqual(bash("git fetch origin main"), TOE);
});

test("bash: deploy-commando's worden geweigerd", () => {
  geweigerd(bash("vercel deploy"), "Niet met de hand deployen");
  geweigerd(bash("vercel --prod"), "Niet met de hand deployen");
  geweigerd(bash("pnpm exec wrangler deploy"), "Niet met de hand deployen");
  geweigerd(bash("npx wrangler versions upload"), "Niet met de hand deployen");
  geweigerd(bash("supabase db push"), "Niet met de hand deployen");
  geweigerd(bash("wrangler deploy"), "Niet met de hand deployen");
  assert.deepEqual(bash("pnpm db:start && pnpm db:reset"), TOE);
});

// ---------------------------------------------------------------- het skillcommando door de sessiehook van claudecode

const SESSIE_REGELS = "/home/claude/stack/machines/claudecode/hooks/sessie-check-regels.mjs";

test(
  "sessie-check: het commando van /stagetwo-tier2:updaten gaat door de sessiehook van claudecode vanuit een klantmap",
  { skip: !existsSync(SESSIE_REGELS) && "Stack-checkout niet aanwezig op deze machine" },
  async () => {
    const { beoordeelTool: sessieBeoordeelTool } = await import(SESSIE_REGELS);
    const uit = sessieBeoordeelTool({
      cwd: "/home/claude/src/github.com/klantorg/app",
      home: "/home/claude",
      toolName: "Bash",
      toolInput: { command: 'node "${CLAUDE_SKILL_DIR}/scripts/bijwerken.mjs" --json --droogloop' },
    });
    assert.equal(uit.weiger, false, uit.reden ?? "");
  },
);

// ---------------------------------------------------------------- moetControleren en beoordeelStart

const NU = new Date("2026-09-19T10:00:00Z");
const uur = (n) => new Date(NU.getTime() - n * 3600 * 1000).toISOString();

test("start: zonder stempel, met een kapotte stempel of na 24 uur moet er gekeken worden", () => {
  assert.equal(moetControleren({ stempel: null, nu: NU }), true);
  assert.equal(moetControleren({ stempel: {}, nu: NU }), true);
  assert.equal(moetControleren({ stempel: { tijdstip: "gisteren" }, nu: NU }), true);
  assert.equal(moetControleren({ stempel: { tijdstip: uur(24) }, nu: NU }), true);
  assert.equal(moetControleren({ stempel: { tijdstip: uur(30) }, nu: NU }), true);
});

test("start: binnen 24 uur na de vorige controle wordt niet gekeken", () => {
  assert.equal(moetControleren({ stempel: { tijdstip: uur(1) }, nu: NU }), false);
  assert.equal(moetControleren({ stempel: { tijdstip: uur(23.9) }, nu: NU }), false);
  assert.equal(moetControleren({ stempel: { tijdstip: NU.toISOString() }, nu: NU }), false);
});

test("start: lokaal 9, op afstand 10, geen stempel: melding met beide nummers en /stagetwo-tier2:updaten, plus stempel", () => {
  const { melding, nieuweStempel } = beoordeelStart({ versieLokaal: 9, versieOpAfstand: 10, stempel: null, nu: NU });
  assert.ok(melding);
  assert.match(melding, /versie 9/);
  assert.match(melding, /versie 10/);
  assert.match(melding, /\/stagetwo-tier2:updaten/);
  assert.match(melding, /niet uit zonder dat/);
  assert.doesNotMatch(melding, /\u2014/);
  assert.deepEqual(nieuweStempel, { versieOpAfstand: 10, tijdstip: NU.toISOString() });
});

test("start: lokaal gelijk aan of hoger dan op afstand: geen melding, wel een stempel", () => {
  assert.deepEqual(beoordeelStart({ versieLokaal: 10, versieOpAfstand: 10, stempel: null, nu: NU }), {
    melding: null,
    nieuweStempel: { versieOpAfstand: 10, tijdstip: NU.toISOString() },
  });
  assert.equal(beoordeelStart({ versieLokaal: 11, versieOpAfstand: 10, stempel: null, nu: NU }).melding, null);
});

test("start: zonder lokale versie of zonder versie op afstand: geen melding, geen stempel", () => {
  const niets = { melding: null, nieuweStempel: null };
  assert.deepEqual(beoordeelStart({ versieLokaal: null, versieOpAfstand: 10, stempel: null, nu: NU }), niets);
  assert.deepEqual(beoordeelStart({ versieLokaal: 9, versieOpAfstand: null, stempel: null, nu: NU }), niets);
  assert.deepEqual(beoordeelStart({ versieLokaal: "9", versieOpAfstand: 10, stempel: null, nu: NU }), niets);
  assert.deepEqual(beoordeelStart({ versieLokaal: 9, versieOpAfstand: Number.NaN, stempel: null, nu: NU }), niets);
});

test("start: binnen 24 uur na de vorige controle: geen melding en geen nieuwe stempel", () => {
  const stempel = { versieOpAfstand: 10, tijdstip: uur(2) };
  assert.deepEqual(beoordeelStart({ versieLokaal: 9, versieOpAfstand: 10, stempel, nu: NU }), { melding: null, nieuweStempel: null });
});

// ---------------------------------------------------------------- stempelNaam

test("stempel: eigenaar en repo uit de origin-URL, https en ssh", () => {
  assert.equal(stempelNaam({ origin: "https://github.com/Klant-BV/voorraad.git", projectmap: PROJECT }), "Klant-BV_voorraad");
  assert.equal(stempelNaam({ origin: "https://github.com/Klant/app", projectmap: PROJECT }), "Klant_app");
  assert.equal(stempelNaam({ origin: "git@github.com:Klant/app.git", projectmap: PROJECT }), "Klant_app");
  assert.equal(stempelNaam({ origin: "ssh://git@github.com/Klant/app.git\n", projectmap: PROJECT }), "Klant_app");
});

test("stempel: zonder bruikbare origin een veilige naam uit de projectmap", () => {
  const naam = stempelNaam({ origin: null, projectmap: "/home/klant/mijn app" });
  assert.match(naam, /^[A-Za-z0-9._-]+$/);
  assert.notEqual(naam, stempelNaam({ origin: null, projectmap: "/home/klant/ander" }));
  assert.match(stempelNaam({ origin: "onzin", projectmap: PROJECT }), /^[A-Za-z0-9._-]+$/);
});

// ---------------------------------------------------------------- versie-op-afstand

test("afstand: de parser neemt de hoogste stack-v-tag, ook met ^{} erachter", () => {
  const uit = [
    "abc\trefs/tags/stack-v8",
    "abc\trefs/tags/stack-v8^{}",
    "def\trefs/tags/stack-v10",
    "def\trefs/tags/stack-v10^{}",
    "ghi\trefs/tags/stack-v9",
    "jkl\trefs/tags/v1.2.3",
  ].join("\n");
  assert.equal(hoogsteStackVersie(uit), 10);
  assert.equal(hoogsteStackVersie("x\trefs/tags/stack-v3^{}\n"), 3);
});

test("afstand: geen stack-tag, onleesbaar nummer of lege uitvoer geeft null", () => {
  assert.equal(hoogsteStackVersie("abc\trefs/tags/v1.0.0\n"), null);
  assert.equal(hoogsteStackVersie("abc\trefs/tags/stack-vabc\n"), null);
  assert.equal(hoogsteStackVersie("abc\trefs/tags/stack-v\n"), null);
  assert.equal(hoogsteStackVersie("abc\trefs/tags/stack-v99999999999999999999\n"), null);
  assert.equal(hoogsteStackVersie(""), null);
  assert.equal(hoogsteStackVersie(null), null);
  assert.equal(hoogsteStackVersie("abc\trefs/tags/stack-v9x\nabc\trefs/tags/stack-v7\n"), 7, "een onleesbare tag telt niet mee, de rest wel");
});

test("afstand: versieOpAfstand vraagt git ls-remote --tags zonder login en parseert het antwoord", () => {
  const aanroepen = [];
  const exec = (cmd, args, opties) => {
    aanroepen.push({ cmd, args, opties });
    return "abc\trefs/tags/stack-v10\n";
  };
  assert.equal(versieOpAfstand({ repo: "Proef/template", exec }), 10);
  assert.equal(aanroepen.length, 1);
  assert.equal(aanroepen[0].cmd, "git");
  assert.deepEqual(aanroepen[0].args, ["ls-remote", "--tags", "https://github.com/Proef/template"]);
  assert.equal(aanroepen[0].opties.timeout, 3000);
  assert.equal(aanroepen[0].opties.env.GIT_TERMINAL_PROMPT, "0");
  assert.deepEqual(aanroepen[0].opties.stdio, ["ignore", "pipe", "pipe"], "stderr apart, om de soort fout te kunnen zien");
});

test("afstand: een exec die gooit (geen netwerk, time-out) geeft null; een rare reponaam ook", () => {
  const gooit = () => {
    throw new Error("geen netwerk");
  };
  assert.equal(versieOpAfstand({ repo: "Proef/template", exec: gooit }), null);
  assert.equal(versieOpAfstand({ repo: "../../evil", exec: () => "x\trefs/tags/stack-v1\n" }), null);
});

/** Een fout zoals execFileSync hem gooit, met stderr van git. */
function gitFout(stderr, extra = {}) {
  return Object.assign(new Error("Command failed: git ls-remote"), { status: 128, stderr, ...extra });
}

test("afstand: GitHub weigert of kent de repo niet = geen-toegang; netwerk en time-out = geen-verbinding", () => {
  assert.equal(soortFout(gitFout("fatal: could not read Username for 'https://github.com': terminal prompts disabled\n")), "geen-toegang", "privé of weg");
  assert.equal(soortFout(gitFout("remote: Repository not found.\nfatal: repository 'https://github.com/x/y/' not found\n")), "geen-toegang");
  assert.equal(soortFout(gitFout("fatal: unable to access 'https://github.com/x/y/': The requested URL returned error: 403\n")), "geen-toegang");
  assert.equal(soortFout(gitFout("fatal: unable to access 'https://github.com/x/y/': Could not resolve host: github.com\n")), "geen-verbinding");
  assert.equal(soortFout(gitFout("", { code: "ETIMEDOUT", signal: "SIGTERM" })), "geen-verbinding");
  assert.equal(soortFout(new Error("iets onbekends")), "geen-verbinding", "onbekend blijft stil");
});

test("afstand: bronOpAfstand geeft versie, repo en de soort fout", () => {
  assert.deepEqual(bronOpAfstand({ repo: "Klant/app-template-tier2", exec: () => "a\trefs/tags/stack-v26\n" }), {
    repo: "Klant/app-template-tier2",
    versie: 26,
    fout: null,
  });
  const weg = () => {
    throw gitFout("fatal: could not read Username for 'https://github.com': terminal prompts disabled\n");
  };
  assert.deepEqual(bronOpAfstand({ repo: "Stage-Two-AI/app-template-tier2", exec: weg }), {
    repo: "Stage-Two-AI/app-template-tier2",
    versie: null,
    fout: "geen-toegang",
  });
  assert.equal(versieOpAfstand({ repo: "Stage-Two-AI/app-template-tier2", exec: weg }), null);
});

test("start: geen toegang tot de template geeft één melding per dag, met de naam van de repo", () => {
  const { melding, nieuweStempel } = beoordeelStart({
    versieLokaal: 24,
    versieOpAfstand: null,
    bronFout: "geen-toegang",
    bron: "Stage-Two-AI/app-template-tier2",
    stempel: null,
    nu: NU,
  });
  assert.match(melding, /Stage-Two-AI\/app-template-tier2/);
  assert.match(melding, /stagetwo-tier2:installatie/);
  assert.match(melding, /blokkeert niets/);
  assert.deepEqual(nieuweStempel, { versieOpAfstand: null, tijdstip: NU.toISOString() });
  const zelfdeDag = { versieOpAfstand: null, tijdstip: NU.toISOString() };
  assert.deepEqual(beoordeelStart({ versieLokaal: 24, versieOpAfstand: null, bronFout: "geen-toegang", stempel: zelfdeDag, nu: NU }), {
    melding: null,
    nieuweStempel: null,
  });
  assert.deepEqual(beoordeelStart({ versieLokaal: 24, versieOpAfstand: null, bronFout: "geen-verbinding", stempel: null, nu: NU }), {
    melding: null,
    nieuweStempel: null,
  }, "zonder netwerk blijft het stil");
});

test("hook: SessionStart met een template die GitHub weigert: melding en stempel", () => {
  const map = maakProject();
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  const uit = draaiHook(start(map), { projectmap: map, data, opAfstand: "geen-toegang" });
  assert.equal(uit.status, 0, uit.stderr);
  assert.match(uit.stdout, /niet opvragen/);
  assert.equal(readdirSync(data).length, 1);
  assert.deepEqual(draaiHook(start(map), { projectmap: map, data, opAfstand: "geen-toegang" }), { status: 0, stdout: "", stderr: "" }, "zelfde dag niet nog eens");
});

// ---------------------------------------------------------------- de hook als proces

const NODE = process.execPath;

function maakProject({ manifest = true, versie = "9" } = {}) {
  const map = mkdtempSync(join(tmpdir(), "stack-hook-project-"));
  mkdirSync(join(map, ".claude"), { recursive: true });
  if (manifest) writeFileSync(join(map, ".claude", "stack-manifest.json"), JSON.stringify(MANIFEST));
  if (versie !== null) writeFileSync(join(map, ".claude", "stack-version"), `${versie}\n`);
  return map;
}

function draaiHook(event, { projectmap, data, opAfstand, env = {} } = {}) {
  const omgeving = {
    PATH: process.env.PATH,
    HOME: process.env.HOME ?? tmpdir(),
    STAGETWO_UPDATES_TEST: "geen",
    STAGETWO_ANDERE_APPS_TEST: "geen",
    ...env,
  };
  if (projectmap) omgeving.CLAUDE_PROJECT_DIR = projectmap;
  if (data) omgeving.CLAUDE_PLUGIN_DATA = data;
  if (opAfstand !== undefined) omgeving.STACK_VERSIE_OP_AFSTAND_TEST = String(opAfstand);
  const uit = spawnSync(NODE, [HOOK], {
    input: typeof event === "string" ? event : JSON.stringify(event),
    env: omgeving,
    encoding: "utf8",
    timeout: 10000,
  });
  return { status: uit.status, stdout: uit.stdout ?? "", stderr: uit.stderr ?? "" };
}

const start = (cwd) => ({ hook_event_name: "SessionStart", session_id: "t", cwd, source: "startup" });
const pre = (cwd, tool_name, tool_input) => ({ hook_event_name: "PreToolUse", session_id: "t", cwd, tool_name, tool_input });

test("hook: kapotte invoer is exit 0 zonder uitvoer", () => {
  for (const invoer of ["", "dit is geen json {", "null", JSON.stringify({ tool_name: "Edit" })]) {
    const uit = draaiHook(invoer);
    assert.deepEqual(uit, { status: 0, stdout: "", stderr: "" }, `invoer: ${invoer}`);
  }
});

test("hook: een repo zonder manifest geeft exit 0 zonder uitvoer, ook bij een beschermd pad en bij sessiestart (AE7)", () => {
  const map = maakProject({ manifest: false });
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  assert.deepEqual(draaiHook(pre(map, "Edit", { file_path: ".github/workflows/ci.yml" })), { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(draaiHook(start(map), { data, opAfstand: 10 }), { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(readdirSync(data), [], "geen stempel zonder manifest");
});

test("hook: een app van het Vercel-spoor (manifest zonder variant cloudflare) laat deze plugin met rust", () => {
  const map = maakProject();
  const { variant, ...vercel } = MANIFEST;
  assert.equal(variant, "cloudflare");
  writeFileSync(join(map, ".claude", "stack-manifest.json"), JSON.stringify(vercel));
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  assert.deepEqual(draaiHook(pre(map, "Edit", { file_path: ".github/workflows/ci.yml" })), { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(draaiHook(start(map), { data, opAfstand: 10 }), { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(readdirSync(data), [], "geen versiemelding of stempel voor een Vercel-app");
});

test("hook: PreToolUse in een repo met manifest weigert een templatebestand met JSON op stdout", () => {
  const map = maakProject();
  const uit = draaiHook(pre(map, "Edit", { file_path: join(map, ".github/workflows/ci.yml") }));
  assert.equal(uit.status, 0);
  const json = JSON.parse(uit.stdout);
  assert.equal(json.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(json.hookSpecificOutput.permissionDecision, "deny");
  assert.match(json.hookSpecificOutput.permissionDecisionReason, /\/stagetwo-tier2:updaten/);
  assert.match(json.hookSpecificOutput.permissionDecisionReason, /\.github\/workflows\/ci\.yml/);
});

test("tool: schrijven in supabase/migrations/ wordt toegestaan met de databaseroute als context", () => {
  for (const toolName of ["Write", "Edit"]) {
    const r = beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST, toolName, toolInput: { file_path: `${PROJECT}/supabase/migrations/20261001_items.sql` } });
    assert.equal(r.weiger, false);
    assert.equal(r.context, MIGRATIE_CONTEXT);
    assert.match(r.context, /docs\/routes\/databasewijziging\.md/);
    // Hetzelfde formaat als de poort leest (scripts/lib/verwachting.mjs in de template).
    assert.match(r.context, /`-- verwachting: <tabel> <min>-<max>`/);
    assert.doesNotMatch(r.context, /-- verwacht:/);
  }
  const elders = beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST, toolName: "Write", toolInput: { file_path: "supabase/functions/x/index.ts" } });
  assert.deepEqual(elders, TOE, "alleen de migratiemap krijgt de herinnering");
  const zonderManifest = beoordeelTool({ projectmap: PROJECT, manifest: null, toolName: "Write", toolInput: { file_path: "supabase/migrations/a.sql" } });
  assert.deepEqual(zonderManifest, TOE, "buiten een stack-repo zegt de hook niets");
});

test("hook: PreToolUse op een migratie geeft additionalContext zonder permissionDecision", () => {
  const map = maakProject();
  const uit = draaiHook(pre(map, "Write", { file_path: join(map, "supabase/migrations/20261001_items.sql"), content: "create table x();" }));
  assert.equal(uit.status, 0);
  const json = JSON.parse(uit.stdout);
  assert.equal(json.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(json.hookSpecificOutput.permissionDecision, undefined, "de gewone toestemmingsvraag blijft staan");
  assert.match(json.hookSpecificOutput.additionalContext, /databasewijziging\.md/);
});

test("hook: PreToolUse laat src/App.tsx door en volgt cwd als CLAUDE_PROJECT_DIR ontbreekt", () => {
  const map = maakProject();
  assert.deepEqual(draaiHook(pre(map, "Edit", { file_path: "src/App.tsx" })), { status: 0, stdout: "", stderr: "" });
  const uit = draaiHook(pre(map, "Bash", { command: "pnpm dev" }));
  assert.equal(JSON.parse(uit.stdout).hookSpecificOutput.permissionDecision, "deny");
  assert.deepEqual(draaiHook(pre(map, "Bash", { command: "pnpm dev" }), { env: { STACK_ALLOW_DEV: "1" } }), { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(draaiHook(pre(map, "Edit", { file_path: "biome.json" }), { env: { STACK_ALLOW_POLICY_EDIT: "1" } }), { status: 0, stdout: "", stderr: "" });
});

test("hook: SessionStart lokaal 9, op afstand 10, geen stempel: melding en stempel; zelfde dag geen tweede melding (AE1)", () => {
  const map = maakProject();
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  const eerste = draaiHook(start(map), { projectmap: map, data, opAfstand: 10 });
  assert.equal(eerste.status, 0, eerste.stderr);
  assert.match(eerste.stdout, /versie 9/);
  assert.match(eerste.stdout, /versie 10/);
  assert.match(eerste.stdout, /\/stagetwo-tier2:updaten/);
  const stempels = readdirSync(data);
  assert.equal(stempels.length, 1);
  assert.match(stempels[0], /\.json$/);
  const stempel = JSON.parse(readFileSync(join(data, stempels[0]), "utf8"));
  assert.equal(stempel.versieOpAfstand, 10);
  assert.ok(Math.abs(Date.now() - Date.parse(stempel.tijdstip)) < 60000);

  // Tweede sessie dezelfde dag: ook als de "template" nu 11 zou melden, wordt er niet gekeken.
  const tweede = draaiHook(start(map), { projectmap: map, data, opAfstand: 11 });
  assert.deepEqual(tweede, { status: 0, stdout: "", stderr: "" });
  assert.equal(JSON.parse(readFileSync(join(data, stempels[0]), "utf8")).versieOpAfstand, 10, "stempel ongewijzigd");
});

test("hook: op afstand null (geen netwerk): geen melding, geen stempel, exit 0 (AE2)", () => {
  const map = maakProject();
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  assert.deepEqual(draaiHook(start(map), { projectmap: map, data, opAfstand: "null" }), { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(readdirSync(data), []);
});

test("hook: lokaal gelijk aan op afstand: geen melding, wel een stempel", () => {
  const map = maakProject({ versie: "10" });
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  assert.deepEqual(draaiHook(start(map), { projectmap: map, data, opAfstand: 10 }), { status: 0, stdout: "", stderr: "" });
  assert.equal(readdirSync(data).length, 1);
});

test("hook: een repo zonder versienummer krijgt geen melding en geen stempel", () => {
  const map = maakProject({ versie: null });
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  assert.deepEqual(draaiHook(start(map), { projectmap: map, data, opAfstand: 10 }), { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(readdirSync(data), []);
  const map2 = maakProject({ versie: "negen" });
  assert.deepEqual(draaiHook(start(map2), { projectmap: map2, data, opAfstand: 10 }), { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(readdirSync(data), []);
});

test("hook: twee repo's van dezelfde klant krijgen twee onafhankelijke stempels", () => {
  const a = maakProject();
  const b = maakProject();
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  assert.match(draaiHook(start(a), { projectmap: a, data, opAfstand: 10 }).stdout, /\/stagetwo-tier2:updaten/);
  assert.match(draaiHook(start(b), { projectmap: b, data, opAfstand: 10 }).stdout, /\/stagetwo-tier2:updaten/, "de stempel van a remt b niet");
  assert.equal(readdirSync(data).length, 2);
});

test(
  "hook: met een origin op GitHub heet de stempel <eigenaar>_<repo>.json",
  { skip: spawnSync("git", ["--version"]).status !== 0 && "git ontbreekt" },
  () => {
    const map = maakProject();
    const git = (...args) => spawnSync("git", ["-C", map, ...args], { encoding: "utf8" });
    git("init", "-q");
    git("remote", "add", "origin", "git@github.com:Klantorg/mooie-app.git");
    const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
    draaiHook(start(map), { projectmap: map, data, opAfstand: 10 });
    assert.deepEqual(readdirSync(data), ["Klantorg_mooie-app.json", "org_Klantorg.json"], "plus één stempel voor de andere apps");
  },
);

// ---------------------------------------------------------------- wat er nieuw is (uitgave 33)

const UITGAVE = (versie, extra = {}) => ({ versie, titel: `Titel ${versie}`, samenvatting: "", actieNodig: null, punten: [], ...extra });

test("start: met uitgaven noemt de melding de titels (nieuwste eerst, hooguit drie) en de pagina", () => {
  const uitgaven = [UITGAVE(33), UITGAVE(31), UITGAVE(30), UITGAVE(29)];
  const { melding, nieuweStempel } = beoordeelStart({ versieLokaal: 28, versieOpAfstand: 33, stempel: null, nu: NU, uitgaven });
  assert.match(melding, /versie 28/);
  assert.match(melding, /- versie 33: Titel 33\n- versie 31: Titel 31\n- versie 30: Titel 30\n- en 1 eerdere uitgave/);
  assert.doesNotMatch(melding, /Titel 29/);
  assert.match(melding, /https:\/\/stagetwo\.nl\/plugin/);
  assert.match(melding, /\/stagetwo-tier2:updaten/);
  assert.doesNotMatch(melding, /nadrukkelijk/);
  assert.doesNotMatch(melding, /\u2014/, "geen em-dashes");
  assert.deepEqual(nieuweStempel, { versieOpAfstand: 33, tijdstip: NU.toISOString() });
});

test("start: een uitgave met actieNodig: wat, vóór wanneer (als 30-11-2026) en nadrukkelijk aanbieden", () => {
  const uitgaven = [UITGAVE(33), UITGAVE(32, { actieNodig: { wat: "Werk bij voor de nieuwe database.", voor: "2026-11-30" } })];
  const { melding } = beoordeelStart({ versieLokaal: 31, versieOpAfstand: 33, stempel: null, nu: NU, uitgaven });
  assert.match(melding, /nodig vóór 30-11-2026: Werk bij voor de nieuwe database\./);
  assert.match(melding, /nadrukkelijk/);
  assert.match(melding, /\/stagetwo-tier2:updaten/);
});

test("start: zonder uitgaven (site onbereikbaar) precies de melding van vroeger", () => {
  const met = beoordeelStart({ versieLokaal: 9, versieOpAfstand: 10, stempel: null, nu: NU, uitgaven: [] });
  const zonder = beoordeelStart({ versieLokaal: 9, versieOpAfstand: 10, stempel: null, nu: NU });
  assert.deepEqual(met, zonder);
  assert.doesNotMatch(met.melding, /stagetwo\.nl/);
});

test("start: niets nieuws (lokaal is bij): geen melding, ook niet met uitgaven", () => {
  assert.equal(beoordeelStart({ versieLokaal: 33, versieOpAfstand: 33, stempel: null, nu: NU, uitgaven: [UITGAVE(33)] }).melding, null);
});

test("andere apps: één regel, met of zonder dat de open app bij is; niets zonder achterlopers", () => {
  const apps = [
    { naam: "x", versie: 28 },
    { naam: "y", versie: 29 },
  ];
  const bij = meldingAndereApps({ apps, dezeAppBij: true });
  assert.match(bij, /deze app is bij, maar 2 andere apps lopen achter: x \(versie 28\) en y \(versie 29\)\./);
  assert.match(bij, /\/stagetwo-tier2:updaten/);
  assert.match(bij, /niet op deze computer staan/);
  assert.match(meldingAndereApps({ apps: [apps[0]], dezeAppBij: false }), /ook 1 andere app loopt achter: x \(versie 28\)\./);
  const veel = Array.from({ length: 7 }, (_, i) => ({ naam: `a${i}`, versie: 20 + i }));
  assert.match(meldingAndereApps({ apps: veel, dezeAppBij: true }), /a3 \(versie 23\), a4 \(versie 24\) en nog 2 andere\./);
  assert.equal(meldingAndereApps({ apps: [], dezeAppBij: true }), null);
  assert.equal(meldingAndereApps({ apps: null, dezeAppBij: true }), null);
  assert.equal(orgStempelNaam("Klant Org"), "org_Klant_Org");
});

function antwoordMet(...repos) {
  return JSON.stringify({ data: { repositoryOwner: { repositories: { nodes: repos } } } });
}
const APP = (naam, versie) => ({
  nameWithOwner: `Klantorg/${naam}`,
  viewerPermission: "WRITE",
  isTemplate: false,
  manifest: { text: JSON.stringify(MANIFEST) },
  versie: { text: `${versie}\n` },
});
const UPDATES = JSON.stringify({
  formaat: 1,
  uitgaven: [
    { id: "b", datum: "b", titel: "Nieuw in 10", samenvatting: "", versies: { tier2: 10 }, punten: [] },
    { id: "a", datum: "a", titel: "Oud in 9", samenvatting: "", versies: { tier2: 9 }, punten: [] },
  ],
});

function projectMetOrigin(versie) {
  const map = maakProject({ versie });
  spawnSync("git", ["-C", map, "init", "-q"]);
  spawnSync("git", ["-C", map, "remote", "add", "origin", "https://github.com/Klantorg/open-app.git"]);
  return map;
}

test(
  "hook: open app bij, andere app achter: alleen de regel over de andere apps, één keer per dag per organisatie",
  { skip: spawnSync("git", ["--version"]).status !== 0 && "git ontbreekt" },
  () => {
    const map = projectMetOrigin("10");
    const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
    const env = { STAGETWO_ANDERE_APPS_TEST: antwoordMet(APP("open-app", 10), APP("oud", 8), APP("bij", 10)) };
    const uit = draaiHook(start(map), { projectmap: map, data, opAfstand: 10, env });
    assert.equal(uit.status, 0);
    assert.match(uit.stdout, /deze app is bij, maar 1 andere app loopt achter: oud \(versie 8\)\./);
    assert.doesNotMatch(uit.stdout, /open-app/, "de open app telt niet als andere app");

    // Een tweede app van dezelfde organisatie op dezelfde dag: geen tweede regel over de andere apps.
    const tweede = maakProject({ versie: "10" });
    spawnSync("git", ["-C", tweede, "init", "-q"]);
    spawnSync("git", ["-C", tweede, "remote", "add", "origin", "https://github.com/Klantorg/tweede.git"]);
    assert.equal(draaiHook(start(tweede), { projectmap: tweede, data, opAfstand: 10, env }).stdout, "");
  },
);

test(
  "hook: open app achter: wat er nieuw is uit het changelog, plus de andere apps",
  { skip: spawnSync("git", ["--version"]).status !== 0 && "git ontbreekt" },
  () => {
    const map = projectMetOrigin("9");
    const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
    const env = { STAGETWO_UPDATES_TEST: UPDATES, STAGETWO_ANDERE_APPS_TEST: antwoordMet(APP("oud", 8)) };
    const uit = draaiHook(start(map), { projectmap: map, data, opAfstand: 10, env });
    assert.match(uit.stdout, /- versie 10: Nieuw in 10/);
    assert.doesNotMatch(uit.stdout, /Oud in 9/, "versie 9 heeft de app al");
    assert.match(uit.stdout, /ook 1 andere app loopt achter: oud \(versie 8\)/);
  },
);

test(
  "hook: geen gh of geen antwoord binnen de limiet: de melding van vroeger, en morgen opnieuw",
  { skip: spawnSync("git", ["--version"]).status !== 0 && "git ontbreekt" },
  () => {
    const map = projectMetOrigin("9");
    const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
    const uit = draaiHook(start(map), { projectmap: map, data, opAfstand: 10 });
    assert.match(uit.stdout, /de template is op versie 10\.\nNoem dit alleen als de gebruiker ernaar vraagt/);
    assert.doesNotMatch(uit.stdout, /andere app/);
    assert.ok(existsSync(join(data, "org_Klantorg.json")), "de stempel staat er: vandaag niet nog eens proberen");
  },
);

test("versie 26: overgeslagen nummers; lokaal 21 of 24 ziet 26 als nieuwer, 26 is bij", () => {
  const uit = ["a\trefs/tags/stack-v9", "b\trefs/tags/stack-v21", "c\trefs/tags/stack-v24", "d\trefs/tags/stack-v26"].join("\n");
  assert.equal(hoogsteStackVersie(uit), 26, "getallen, geen tekstvolgorde; 22 tot en met 25 ontbreken");
  for (const lokaal of [21, 24]) {
    const { melding } = beoordeelStart({ versieLokaal: lokaal, versieOpAfstand: 26, stempel: null, nu: NU });
    assert.match(melding, new RegExp(`versie ${lokaal}`));
    assert.match(melding, /versie 26/);
  }
  assert.equal(beoordeelStart({ versieLokaal: 26, versieOpAfstand: 26, stempel: null, nu: NU }).melding, null);
});

// ---------------------------------------------------------------- uitgave 39: schrijven via Bash

test("lezer: woorden zonder aanhalingstekens, omleidingen apart, here-document overgeslagen", () => {
  const tokens = lexeer(`echo "a > b" 'c;d' >> uit.txt 2>&1 && cat <<'EOF' > x\nregel > biome.json\nEOF\nls`);
  assert.deepEqual(
    tokens.map((t) => `${t.soort[0]}:${t.waarde}`),
    ["w:echo", "w:a > b", "w:c;d", "o:>>", "w:uit.txt", "o:>&", "w:1", "s:&&", "w:cat", "o:<<", "o:>", "w:x", "s:\n", "w:ls"],
  );
  assert.equal(segmenten(tokens).length, 3);
});

test("lezer: schrijfdoelen per soort opdracht", () => {
  const doelen = (c) => schrijfdoelen(segmenten(lexeer(c))[0]).paden;
  assert.deepEqual(doelen("echo x > a.txt"), ["a.txt"]);
  assert.deepEqual(doelen("ls 2>/dev/null"), ["/dev/null"]);
  assert.deepEqual(doelen("ls 2>&1"), []);
  assert.deepEqual(doelen("tee -a a b"), ["a", "b"]);
  assert.deepEqual(doelen("sed -n 1p a"), [], "sed zonder -i leest alleen");
  assert.deepEqual(doelen("sed -i.bak s/a/b/ a"), ["s/a/b/", "a"]);
  assert.deepEqual(doelen("cp x y/"), ["y/", "y/x"]);
  assert.deepEqual(doelen("mv a b"), ["b", "b/a", "a"]);
  assert.deepEqual(doelen("git -C app rm a"), ["app/a"]);
  assert.deepEqual(doelen("git checkout -- a"), [], "terugzetten mag");
  assert.deepEqual(doelen("dd if=x of=y"), ["y"]);
  assert.deepEqual(schrijfdoelen(segmenten(lexeer("node -e 'x()'"))[0]).code, ["x()"]);
});

test("bash: schrijven op een templatebestand via de opdrachtregel wordt geweigerd", () => {
  for (const c of [
    "echo x > biome.json",
    "echo x >> .github/workflows/ci.yml",
    "cat <<'EOF' > .claude/settings.json\n{}\nEOF",
    "sed -i '' 's/a/b/' scripts/guard-template.mjs",
    "perl -pi -e 's/a/b/' biome.json",
    "cp /tmp/ci.yml .github/workflows/",
    "mv biome.json /tmp/",
    "rm -f CLAUDE.md",
    "git rm docs/routes/verder-werken.md",
    "touch .github/workflows/ci.yml",
    "truncate -s 0 biome.json",
    "dd if=/dev/zero of=biome.json",
    "printf x | tee biome.json",
    `node -e "require('fs').writeFileSync('biome.json', '{}')"`,
    `python3 -c "open('.github/workflows/ci.yml', 'w').write('')"`,
    "cd src && echo x > ../biome.json",
    `echo x > ${PROJECT}/biome.json`,
  ]) {
    geweigerd(bash(c), "gedeelde Stage Two-template", "opdrachtregel");
  }
});

test("bash: lezen, terugzetten, een commitbericht en eigen bestanden mogen wel", () => {
  for (const c of [
    "cat biome.json",
    "sed -n 1,10p scripts/guard-template.mjs",
    "git checkout -- biome.json",
    "git restore .github/workflows/ci.yml",
    'git commit -m "fix > biome.json"',
    "git commit -F - <<'EOF'\nregel > biome.json\nEOF\n",
    "echo x > src/a.ts",
    "cp biome.json /tmp/kopie.json",
    "pnpm test 2>&1 | tee /tmp/uit.log",
    "rm -rf .claude/worktrees/oud",
    `node -e "console.log(require('fs').readFileSync('biome.json', 'utf8'))"`,
    "cd /tmp && echo x > biome.json",
  ]) {
    assert.deepEqual(bash(c), TOE, c);
  }
});

test("bash: STACK_ALLOW_POLICY_EDIT=1 laat schrijven op templatebestanden door, ook vóór de opdracht", () => {
  assert.deepEqual(bash("sed -i s/a/b/ biome.json", { STACK_ALLOW_POLICY_EDIT: "1" }), TOE);
  assert.deepEqual(bash("STACK_ALLOW_POLICY_EDIT=1 sed -i s/a/b/ biome.json"), TOE);
  geweigerd(bash("pnpm dev", { STACK_ALLOW_POLICY_EDIT: "1" }), "Geen dev-server");
});

test("bash: relatieve paden gelden vanaf de cwd van de sessie", () => {
  const vanuit = (command, cwd) => beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST, toolName: "Bash", toolInput: { command }, cwd });
  assert.deepEqual(vanuit("echo x > biome.json", `${PROJECT}/src`), TOE, "src/biome.json is geen templatebestand");
  geweigerd(vanuit("echo x > ../biome.json", `${PROJECT}/src`), "Bestand: biome.json");
});

test("bash: gh pr create zonder --draft geeft een waarschuwing (uitgave 50), met uitleg waarom en hoe later op klaar", () => {
  gewaarschuwd(bash("gh pr create --title t --body b"), "gh pr create --draft", "GitHub-minuten", "gh pr ready", "Voor de architectuur", "migratie");
  gewaarschuwd(bash("git push -u origin x && gh pr create --fill"), "--draft");
  assert.deepEqual(bash("gh pr create --draft --title t"), TOE);
  assert.deepEqual(bash("gh pr create -d --fill"), TOE);
  assert.deepEqual(bash("gh pr create --title 'a; b' --draft"), TOE, "een ; in de titel breekt de opdracht niet");
  assert.deepEqual(bash("git commit -m 'gh pr create'"), TOE, "alleen de echte opdracht telt");
  assert.deepEqual(bash("gh pr ready 12"), TOE);
});

test("bash: een pull request via de REST-API (de weg in een cloudsessie) begint ook als concept", () => {
  const post = "gh api repos/klant/app/pulls -X POST -f title=t -f head=x -f base=main -f body=b";
  gewaarschuwd(bash(post), "draft=true", "GitHub-minuten", "GitHub-koppeling");
  gewaarschuwd(bash(`${post} -F draft=false`), "draft=true");
  // Zonder -X maar met velden maakt gh er zelf een POST van.
  gewaarschuwd(bash("gh api repos/klant/app/pulls -f title=t -f head=x -f base=main"), "draft=true");
  gewaarschuwd(bash("git push -u origin x && gh api --method POST /repos/klant/app/pulls -f title=t -f head=x -f base=main"), "draft=true");
  assert.deepEqual(bash(`${post} -F draft=true`), TOE);
  assert.deepEqual(bash("gh api repos/klant/app/pulls -XPOST -f title=t -f head=x -f base=main --field draft=true"), TOE);
  assert.deepEqual(bash("gh api repos/klant/app/pulls -X POST --input pr.json"), TOE, "de inhoud van een bestand kan de bewaker niet lezen");
  // Lezen, bijwerken en reageren zijn geen nieuwe pull request.
  assert.deepEqual(bash('gh api "repos/klant/app/pulls?state=open" --jq ".[].number"'), TOE);
  assert.deepEqual(bash("gh api --paginate repos/klant/app/pulls --jq '.[].number'"), TOE);
  assert.deepEqual(bash("gh api repos/klant/app/pulls/7 -X PATCH -f body=nieuw"), TOE);
  assert.deepEqual(bash("gh api repos/klant/app/issues/7/comments -X POST -f body=klaar"), TOE);
  assert.deepEqual(bash("git commit -m 'gh api repos/klant/app/pulls -X POST'"), TOE, "alleen de echte opdracht telt");
});

test("GitHub-koppeling: create_pull_request zonder draft: true geeft een waarschuwing", () => {
  const koppeling = (toolInput, toolName = "mcp__github__create_pull_request") => beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST, toolName, toolInput });
  gewaarschuwd(koppeling({ owner: "klant", repo: "app", title: "t", head: "x", base: "main" }), "draft: true", "GitHub-minuten");
  gewaarschuwd(koppeling({ owner: "klant", repo: "app", title: "t", head: "x", base: "main", draft: false }), "draft: true");
  assert.deepEqual(koppeling({ owner: "klant", repo: "app", title: "t", head: "x", base: "main", draft: true }), TOE);
  gewaarschuwd(koppeling({ repo: "app", title: "t" }, "mcp__een_andere_naam__create_pull_request"), "draft: true");
  assert.deepEqual(koppeling({ repo: "app", pullNumber: 7, draft: false }, "mcp__github__update_pull_request"), TOE, "op klaar zetten mag");
  assert.equal(isPrKoppeling("mcp__github__create_pull_request"), true);
  assert.equal(isPrKoppeling("create_pull_request"), false);
});

test("bash: git -C <map> push naar main of met --force wordt ook geweigerd", () => {
  geweigerd(bash("git -C app push origin main"), "Rechtstreeks naar main");
  geweigerd(bash("git -C app push --force"), "force push");
});

test("bash: een proefrun van wrangler rolt niets uit en mag (uitgave 50)", () => {
  assert.deepEqual(bash("pnpm exec wrangler deploy --dry-run"), TOE);
  assert.deepEqual(bash("npx wrangler deploy --dry-run --outdir dist"), TOE);
  assert.deepEqual(bash("wrangler deployments list"), TOE);
});

test("tool: de weigering bij een templatebestand noemt de uitweg (uitgave 50)", () => {
  geweigerd(bewerk(".github/workflows/ci.yml"), "Bevestigd: templatebestanden gewijzigd", "STACK_ALLOW_POLICY_EDIT=1");
  assert.doesNotMatch(bewerk(".github/workflows/ci.yml").reden, /Omzeil dit niet/);
});

test("bash: een waarschuwing houdt de controle op templatebestanden niet tegen", () => {
  geweigerd(bash("echo x > biome.json && gh pr create --fill"), "Bestand: biome.json");
});

// ---------------------------------------------------------------- uitgave 39: werkmap

const WERKMAP = "/home/klant";
const APPS = [
  { naam: "app", map: PROJECT, manifest: MANIFEST, versie: 37 },
  { naam: "crm", map: `${WERKMAP}/crm`, manifest: MANIFEST, versie: 39 },
];
const inWerkmap = (toolName, toolInput, { cwd = null, env = {} } = {}) =>
  beoordeelWerkmap({ werkmap: WERKMAP, apps: APPS, toolName, toolInput, cwd, env });

test("werkmap: een templatebestand in een app wordt geweigerd, een eigen bestand of iets buiten de apps niet", () => {
  geweigerd(inWerkmap("Edit", { file_path: `${PROJECT}/biome.json` }), "Bestand: biome.json");
  geweigerd(inWerkmap("Write", { file_path: "crm/.github/workflows/ci.yml" }), ".github/workflows/ci.yml");
  assert.deepEqual(inWerkmap("Edit", { file_path: "app/src/App.tsx" }), TOE);
  assert.deepEqual(inWerkmap("Edit", { file_path: "architectuur/docs/besluiten/x.md" }), TOE);
  assert.deepEqual(inWerkmap("Edit", { file_path: "CLAUDE.md" }), TOE, "de CLAUDE.md van de werkmap zelf is van de bouwer");
  const migratie = inWerkmap("Write", { file_path: "app/supabase/migrations/1_a.sql" });
  assert.equal(migratie.context, MIGRATIE_CONTEXT);
});

test("werkmap: Bash-regels alleen als de opdracht in een app draait", () => {
  geweigerd(inWerkmap("Bash", { command: "cd app && git push origin main" }), "Rechtstreeks naar main");
  geweigerd(inWerkmap("Bash", { command: "git -C crm push origin main" }), "Rechtstreeks naar main");
  gewaarschuwd(inWerkmap("Bash", { command: "gh pr create --repo Klant/crm --title x" }), "--draft");
  gewaarschuwd(inWerkmap("Bash", { command: "gh api repos/Klant/crm/pulls -X POST -f title=x -f head=y -f base=main" }), "draft=true");
  assert.deepEqual(inWerkmap("Bash", { command: "gh api repos/Klant/architectuur/pulls -X POST -f title=x -f head=y -f base=main" }), TOE, "de architectuur-repo is geen app");
  gewaarschuwd(inWerkmap("mcp__github__create_pull_request", { owner: "Klant", repo: "crm", title: "x", head: "y", base: "main" }), "draft: true");
  assert.deepEqual(inWerkmap("mcp__github__create_pull_request", { owner: "Klant", repo: "crm", title: "x", head: "y", base: "main", draft: true }), TOE);
  assert.deepEqual(inWerkmap("mcp__github__create_pull_request", { owner: "Klant", repo: "architectuur", title: "x", head: "y", base: "main" }), TOE);
  geweigerd(inWerkmap("Bash", { command: "git push origin main" }, { cwd: `${PROJECT}/src` }), "Rechtstreeks naar main");
  assert.deepEqual(inWerkmap("Bash", { command: "cd architectuur && git push origin main" }), TOE, "de architectuur-repo is geen app");
  assert.deepEqual(inWerkmap("Bash", { command: "gh pr create --title x" }, { cwd: `${WERKMAP}/architectuur` }), TOE);
  geweigerd(inWerkmap("Bash", { command: "echo x > app/biome.json" }), "Bestand: app/biome.json", "opdrachtregel");
  assert.deepEqual(inWerkmap("Bash", { command: "echo x > notities.md" }), TOE);
});

test("werkmap: appsInOpdracht vindt de app uit cwd, cd, -C, --dir en --repo", () => {
  const namen = (commando, cwd = WERKMAP) => appsInOpdracht({ commando, werkmap: WERKMAP, cwd, apps: APPS }).map((a) => a.naam);
  assert.deepEqual(namen("ls"), []);
  assert.deepEqual(namen("ls", `${PROJECT}/src`), ["app"]);
  assert.deepEqual(namen("cd crm && pnpm check"), ["crm"]);
  assert.deepEqual(namen("pnpm --dir app check"), ["app"]);
  assert.deepEqual(namen("gh pr view 3 -R Klant/crm"), ["crm"]);
  assert.deepEqual(namen('gh api "repos/Klant/crm/pulls?state=open"'), ["crm"]);
});

test("werkmap: de regel bij sessiestart noemt de apps, en alleen achterlopers met hun versie", () => {
  const regel = meldingWerkmap({ apps: APPS, eigenaren: ["Klant"], versieOpAfstand: 39 });
  assert.match(regel, /^stack: je staat boven de apps van Klant: app en crm; wijzigingen gaan via \/stagetwo-tier2:verder-werken in de map van de app\. /);
  assert.match(regel, /Achter op de nieuwste template \(versie 39\): app \(versie 37\);/);
  assert.doesNotMatch(regel, /crm \(versie/);
  assert.doesNotMatch(regel, /\n/, "één regel");
  assert.doesNotMatch(regel, /\u2014/);
  const bij = meldingWerkmap({ apps: APPS, eigenaren: [], versieOpAfstand: null });
  assert.equal(bij, "stack: je staat boven de apps: app en crm; wijzigingen gaan via /stagetwo-tier2:verder-werken in de map van de app.");
  assert.equal(meldingWerkmap({ apps: [], versieOpAfstand: 39 }), null);
  assert.match(werkmapStempelNaam("/home/klant"), /^werkmap_home_klant$/);
});

function maakWerkmap() {
  const werkmap = mkdtempSync(join(tmpdir(), "stack-hook-werkmap-"));
  for (const [naam, versie] of [["intern", "37"], ["crm", "39"]]) {
    mkdirSync(join(werkmap, naam, ".claude"), { recursive: true });
    writeFileSync(join(werkmap, naam, ".claude", "stack-manifest.json"), JSON.stringify(MANIFEST));
    writeFileSync(join(werkmap, naam, ".claude", "stack-version"), `${versie}\n`);
  }
  mkdirSync(join(werkmap, "architectuur", "docs"), { recursive: true });
  return werkmap;
}

test("hook: SessionStart in een werkmap geeft één regel; de versie op afstand hooguit één keer per dag", () => {
  const werkmap = maakWerkmap();
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  const uit = draaiHook(start(werkmap), { projectmap: werkmap, data, opAfstand: 39 });
  assert.equal(uit.status, 0, uit.stderr);
  assert.match(uit.stdout, /je staat boven de apps: crm en intern;/);
  assert.match(uit.stdout, /intern \(versie 37\)/);
  assert.equal(uit.stdout.trim().split("\n").length, 1);
  assert.deepEqual(readdirSync(data).filter((f) => f.startsWith("werkmap_")).length, 1);
  const tweede = draaiHook(start(werkmap), { projectmap: werkmap, data, opAfstand: 40 });
  assert.match(tweede.stdout, /versie 39\)/, "zelfde dag: de versie uit de stempel, geen nieuwe vraag");
  const zonderNet = draaiHook(start(werkmap), { projectmap: werkmap, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: "null" });
  assert.doesNotMatch(zonderNet.stdout, /Achter/, "zonder versie op afstand alleen de regel met de apps");
  assert.match(zonderNet.stdout, /je staat boven de apps/);
});

test("hook: PreToolUse in een werkmap weigert een templatebestand van een app, en laat de rest door", () => {
  const werkmap = maakWerkmap();
  const uit = draaiHook(pre(werkmap, "Edit", { file_path: join(werkmap, "intern", ".github/workflows/ci.yml") }), { projectmap: werkmap });
  assert.equal(JSON.parse(uit.stdout).hookSpecificOutput.permissionDecision, "deny");
  assert.deepEqual(draaiHook(pre(werkmap, "Edit", { file_path: join(werkmap, "architectuur", "docs", "a.md") }), { projectmap: werkmap }), {
    status: 0,
    stdout: "",
    stderr: "",
  });
  const push = draaiHook(pre(werkmap, "Bash", { command: "cd crm && git push origin main" }), { projectmap: werkmap });
  assert.equal(JSON.parse(push.stdout).hookSpecificOutput.permissionDecision, "deny");
});

test("hook: een map zonder manifest en zonder apps eronder blijft stil", () => {
  const leeg = mkdtempSync(join(tmpdir(), "stack-hook-leeg-"));
  mkdirSync(join(leeg, "iets"));
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  assert.deepEqual(draaiHook(start(leeg), { projectmap: leeg, data, opAfstand: 39 }), { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(readdirSync(data), []);
});

// ---------------------------------------------------------------- uitgave 43: de openbare template

// Een verkleinde kopie van het manifest van app-template-tier2-openbaar: de servercode van de
// template (workers/app.ts, src/entry.server.tsx, src/lib/server/...) staat met naam in
// `vervangen`, al valt hij onder src/** en workers/** van het project; de eigen servercode van de
// app (routes) is van het project.
const MANIFEST_OPENBAAR = {
  manifestFormaat: 1,
  stackVersion: 43,
  variant: "cloudflare-openbaar",
  template: "app-template-tier2-openbaar",
  vanDeTemplate: {
    vervangen: [
      ".claude/settings.json",
      ".claude/stack-manifest.json",
      ".claude/stack-version",
      ".github/workflows/uitrollen.yml",
      "scripts/bouwen.mjs",
      "scripts/dev.mjs",
      "scripts/lib/onderdelen.mjs",
      "scripts/lib/cloudflare-config.mjs",
      "scripts/guard-server.mjs",
      "docs/routes/verder-werken.md",
      "workers/app.ts",
      "src/entry.server.tsx",
      "src/lib/server/sessie.server.ts",
      "src/lib/server/veilig-pad.ts",
      "public/_headers",
    ],
    sleutelsSamenvoegen: { "package.json": ["scripts", "devDependencies"] },
    tussenMarkeringen: { "AGENTS.md": "stack" },
  },
  vanHetProject: ["src/**", "workers/**", "react-router.config.ts", "vite.config.ts", "wrangler.jsonc", ".github/CODEOWNERS"],
};

test("openbare template: de bestanden van de template zijn even goed bewaakt, de servercode van het project niet", () => {
  const openbaar = (file_path, toolName = "Edit") => beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST_OPENBAAR, toolName, toolInput: { file_path } });
  for (const p of ["scripts/bouwen.mjs", "scripts/guard-server.mjs", ".github/workflows/uitrollen.yml", ".claude/stack-manifest.json", ".github/CODEOWNERS", "workers/app.ts", "src/entry.server.tsx", "src/lib/server/sessie.server.ts", "src/lib/server/veilig-pad.ts", "public/_headers"]) {
    geweigerd(openbaar(p), `Bestand: ${p}`);
  }
  // Wat het manifest niet noemt, is van het project, ook onder src/ en workers/ (zoals guard:template het ook ziet).
  for (const p of ["src/routes/product.tsx", "src/routes.ts", "src/root.tsx", "react-router.config.ts", "wrangler.jsonc", "workers/eigen.ts", "src/lib/eigen.ts"]) {
    assert.deepEqual(openbaar(p), TOE, p);
  }
  // Ook via Bash, met hetzelfde manifest.
  geweigerd(beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST_OPENBAAR, toolName: "Bash", toolInput: { command: "sed -i 's/a/b/' src/lib/server/sessie.server.ts" } }), "Bestand: src/lib/server/sessie.server.ts");
  geweigerd(beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST_OPENBAAR, toolName: "Bash", toolInput: { command: "echo x > workers/app.ts" } }), "Bestand: workers/app.ts");
  assert.deepEqual(beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST_OPENBAAR, toolName: "Bash", toolInput: { command: "echo x > src/routes/product.tsx" } }), TOE);
  // Een gewone app met hetzelfde pad: daar is het van het project (de gewone template heeft geen servercode).
  assert.deepEqual(bewerk("workers/app.ts"), TOE);
});

test("openbare template: ook de dev-server van React Router zelf is geen preview, met dezelfde ontsnapping", () => {
  geweigerd(bash("pnpm exec react-router dev"), "Geen dev-server");
  geweigerd(bash("npx react-router dev --port 5173"), "Geen dev-server");
  assert.deepEqual(bash("STACK_ALLOW_DEV=1 pnpm exec react-router dev"), TOE);
  assert.deepEqual(bash("pnpm exec react-router typegen"), TOE, "andere opdrachten van react-router mogen");
  assert.deepEqual(bash("pnpm exec react-router build"), TOE);
});

test("werkmap: elke app tegen de nieuwste versie van zijn eigen template", () => {
  const apps = [
    { naam: "intern", map: "/w/intern", versie: 42, manifest: MANIFEST },
    { naam: "shop", map: "/w/shop", versie: 43, manifest: MANIFEST_OPENBAAR },
  ];
  const regel = meldingWerkmap({ apps, versies: { "app-template-tier2": 43, "app-template-tier2-openbaar": 43 } });
  assert.match(regel, /Achter op de nieuwste template \(versie 43\): intern \(versie 42\);/);
  assert.doesNotMatch(regel, /shop \(versie/);
  const anders = meldingWerkmap({ apps, versies: { "app-template-tier2": 43, "app-template-tier2-openbaar": 44 } });
  assert.match(anders, /intern \(versie 42, nieuwste 43\) en shop \(versie 43, nieuwste 44\)/);
  const zonderOpenbaar = meldingWerkmap({ apps, versies: { "app-template-tier2": 41 } });
  assert.doesNotMatch(zonderOpenbaar, /Achter/, "een openbare app wordt nooit aan de gewone template gemeten");
});

test("sessiestart: een openbare app zonder die template in de levering krijgt één keer per dag een melding, zonder netwerk", () => {
  const { melding, nieuweStempel } = beoordeelStart({ versieLokaal: 43, versieOpAfstand: null, bronFout: "niet-in-levering", stempel: null, nu: NU });
  assert.match(melding, /^stack: deze app komt uit de openbare template/);
  assert.match(melding, /niet in de levering/);
  assert.match(melding, /blokkeert niets/);
  assert.doesNotMatch(melding, /—/);
  assert.equal(nieuweStempel.versieOpAfstand, null);
  assert.deepEqual(beoordeelStart({ versieLokaal: 43, versieOpAfstand: null, bronFout: "niet-in-levering", stempel: nieuweStempel, nu: NU }), { melding: null, nieuweStempel: null });
});

test("hook: een openbare app meldt de versie van zijn eigen template, of dat die niet in de levering zit", () => {
  const map = maakProject({ versie: "42" });
  writeFileSync(join(map, ".claude", "stack-manifest.json"), JSON.stringify(MANIFEST_OPENBAAR));
  const metLevering = draaiHook(start(map), { projectmap: map, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: 43, env: { STAGETWO_LEVERING_TEST: JSON.stringify({ templateOpenbaar: "Klant/app-template-tier2-openbaar" }) } });
  assert.match(metLevering.stdout, /versie 42,\n?.*versie 43/s);
  const zonder = draaiHook(start(map), { projectmap: map, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: 99, env: { STAGETWO_LEVERING_TEST: JSON.stringify({ templateOpenbaar: null }) } });
  assert.equal(zonder.status, 0, zonder.stderr);
  assert.match(zonder.stdout, /niet in de levering/);
  assert.doesNotMatch(zonder.stdout, /99/, "geen vergelijking met een andere template");
  // Een gewone app merkt niets van de levering van de openbare template.
  const gewoon = maakProject({ versie: "42" });
  const g = draaiHook(start(gewoon), { projectmap: gewoon, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: 43, env: { STAGETWO_LEVERING_TEST: JSON.stringify({ templateOpenbaar: null }) } });
  assert.match(g.stdout, /versie 43/);
  assert.doesNotMatch(g.stdout, /levering/);
});

test("hook: zegt het manifest niet eenduidig uit welke template de app komt, dan één melding per dag en geen versievergelijking", () => {
  const gevallen = [
    [{ ...MANIFEST_OPENBAAR, template: null }, /"template": null; dat is geen template die deze plugin kent/],
    [{ ...MANIFEST, manifestFormaat: 2 }, /manifestFormaat 2 maar geen veld "template"/],
    [{ ...MANIFEST, manifestFormaat: 3, template: "app-template-tier2" }, /kent tot en met formaat 2/],
  ];
  for (const [manifest, verwacht] of gevallen) {
    const map = maakProject({ versie: "42" });
    writeFileSync(join(map, ".claude", "stack-manifest.json"), JSON.stringify(manifest));
    const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
    const uit = draaiHook(start(map), { projectmap: map, data, opAfstand: 99 });
    assert.equal(uit.status, 0, uit.stderr);
    assert.match(uit.stdout, verwacht);
    assert.match(uit.stdout, /Bouwen gaat gewoon door/);
    assert.doesNotMatch(uit.stdout, /99/, "geen vergelijking met een template");
    assert.equal(draaiHook(start(map), { projectmap: map, data, opAfstand: 99 }).stdout, "", "hooguit één keer per dag");
  }
  // react-router.config.ts zonder veld template: iemand heeft het veld weggehaald.
  const map = maakProject({ versie: "42" });
  writeFileSync(join(map, "react-router.config.ts"), "export default {};\n");
  const uit = draaiHook(start(map), { projectmap: map, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: 43 });
  assert.match(uit.stdout, /Waarschijnlijk is dat veld weggehaald/);
  // De bewaker blijft werken op het manifest, wat er ook in het veld template staat.
  writeFileSync(join(map, ".claude", "stack-manifest.json"), JSON.stringify({ ...MANIFEST, template: null }));
  assert.match(draaiHook(pre(map, "Edit", { file_path: join(map, ".github/workflows/ci.yml") }), { projectmap: map }).stdout, /"permissionDecision":"deny"/);
});

test("hook: een openbare app waarvan de template in de levering staat maar niet bereikbaar is, krijgt wat de owner doet", () => {
  const map = maakProject({ versie: "43" });
  writeFileSync(join(map, ".claude", "stack-manifest.json"), JSON.stringify(MANIFEST_OPENBAAR));
  const uit = draaiHook(start(map), { projectmap: map, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: "geen-toegang", env: { STAGETWO_LEVERING_TEST: JSON.stringify({ templateOpenbaar: "Klant/app-template-tier2-openbaar" }) } });
  assert.equal(uit.status, 0, uit.stderr);
  assert.match(uit.stdout, /^stack: de openbare template staat in de levering van jullie organisatie/);
  assert.match(uit.stdout, /stagetwo-levering/);
  assert.doesNotMatch(uit.stdout, /installatie/);
  // Een gewone app houdt precies de melding van altijd.
  const gewoon = maakProject({ versie: "43" });
  const g = draaiHook(start(gewoon), { projectmap: gewoon, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: "geen-toegang" });
  assert.match(g.stdout, /^stack: de plugin kan de nieuwste versie van de Stage Two-template niet opvragen bij Test\/template/);
});

// ---------------------------------------------------------------- uitgave 43: variant cloudflare-openbaar

/** Het manifest van de openbare template na deze uitgave: een eigen variant, zodat plugin 42 stopt. */
const MANIFEST_NIEUWE_VARIANT = { ...MANIFEST_OPENBAAR, manifestFormaat: 2, variant: "cloudflare-openbaar" };

test("hook: een app met variant cloudflare-openbaar wordt bewaakt en meldt de versie van zijn eigen template", () => {
  const map = maakProject({ versie: "42" });
  writeFileSync(join(map, ".claude", "stack-manifest.json"), JSON.stringify(MANIFEST_NIEUWE_VARIANT));
  const levering = { STAGETWO_LEVERING_TEST: JSON.stringify({ templateOpenbaar: "Klant/app-template-tier2-openbaar" }) };
  const uit = draaiHook(start(map), { projectmap: map, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: 43, env: levering });
  assert.equal(uit.status, 0, uit.stderr);
  assert.match(uit.stdout, /versie 42,\n?.*versie 43/s);
  const zonder = draaiHook(start(map), { projectmap: map, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: 99, env: { STAGETWO_LEVERING_TEST: JSON.stringify({ templateOpenbaar: null }) } });
  assert.match(zonder.stdout, /niet in de levering/);
  assert.doesNotMatch(zonder.stdout, /99/);
  const deny = JSON.parse(draaiHook(pre(map, "Edit", { file_path: join(map, "workers/app.ts") }), { projectmap: map }).stdout).hookSpecificOutput;
  assert.equal(deny.permissionDecision, "deny");
  assert.match(deny.permissionDecisionReason, /Bestand: workers\/app\.ts/);
  assert.equal(draaiHook(pre(map, "Edit", { file_path: join(map, "src/routes/product.tsx") }), { projectmap: map }).stdout, "", "de eigen code blijft vrij");
});

test("hook: variant cloudflare-openbaar met de gewone template is een tegenspraak: één melding per dag, geen versievergelijking", () => {
  const map = maakProject({ versie: "42" });
  writeFileSync(join(map, ".claude", "stack-manifest.json"), JSON.stringify({ ...MANIFEST_NIEUWE_VARIANT, template: "app-template-tier2" }));
  const data = mkdtempSync(join(tmpdir(), "stack-hook-data-"));
  const uit = draaiHook(start(map), { projectmap: map, data, opAfstand: 99 });
  assert.equal(uit.status, 0, uit.stderr);
  assert.match(uit.stdout, /spreken elkaar tegen/);
  assert.doesNotMatch(uit.stdout, /99/);
  assert.equal(draaiHook(start(map), { projectmap: map, data, opAfstand: 99 }).stdout, "", "hooguit één keer per dag");
});

test("hook: een werkmap met een app met variant cloudflare-openbaar telt die app mee en bewaakt hem", () => {
  const werkmap = maakWerkmap();
  mkdirSync(join(werkmap, "shop", ".claude"), { recursive: true });
  writeFileSync(join(werkmap, "shop", ".claude", "stack-manifest.json"), JSON.stringify(MANIFEST_NIEUWE_VARIANT));
  writeFileSync(join(werkmap, "shop", ".claude", "stack-version"), "38\n");
  const uit = draaiHook(start(werkmap), { projectmap: werkmap, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: 39 });
  assert.equal(uit.status, 0, uit.stderr);
  assert.match(uit.stdout, /je staat boven de apps: crm, intern en shop;/);
  const deny = draaiHook(pre(werkmap, "Edit", { file_path: join(werkmap, "shop", "workers/app.ts") }), { projectmap: werkmap });
  assert.equal(JSON.parse(deny.stdout).hookSpecificOutput.permissionDecision, "deny");
});

// ---------------------------------------------------------------- uitgave 49: alleen wat wordt uitgevoerd

test("uitgave 49: een opdracht die alleen in een tekst staat, wordt niet geweigerd (#85)", () => {
  for (const c of [
    "cat > notitie.md <<'EOF'\nDraai nooit zelf `supabase functions deploy`.\nEOF\n",
    'gh api repos/klant/app/pulls/3 -X PATCH -f body="Niet zelf wrangler deploy draaien, en geen pnpm dev."',
    "gh api repos/klant/app/pulls/3 -X PATCH -f body='Draai nooit `wrangler deploy` of `git push origin main`.'",
    'git commit -m "uitleg: wrangler deploy gaat via Actions"',
    'echo "pnpm dev weigert, dat is geen storing"',
    "grep -rn 'wrangler deploy' docs/",
    "# wrangler deploy\nls",
    'gh issue comment 4 --body "De preview start met vite"',
  ]) {
    assert.deepEqual(bash(c), TOE, c);
  }
});

test("uitgave 49: wat een shell in een tekst toch uitvoert, telt wel mee", () => {
  for (const c of [
    'bash -c "wrangler deploy"',
    "sh -lc 'cd app && wrangler deploy'",
    "eval 'wrangler deploy --minify'",
    "bash <<'EOF'\nwrangler deploy\nEOF\n",
    'echo "klaar: $(wrangler deploy)"',
    'echo "klaar: `wrangler deploy`"',
    "echo klaar && wrangler deploy",
    "(cd app; wrangler deploy)",
    "X=1 npx wrangler deploy",
  ]) {
    geweigerd(bash(c), "Niet met de hand deployen");
  }
  // Een backslash ervoor: de shell voert het niet uit, dus de bewaker ook niet.
  assert.deepEqual(bash('echo "in de tekst: \\`wrangler deploy\\` en \\$(wrangler deploy)"'), TOE);
});

test("uitgave 49: wrangler deployments leest alleen en mag (#118)", () => {
  for (const c of ["npx wrangler deployments list", "wrangler deployments status", "pnpm exec wrangler deployments list --json"]) {
    assert.deepEqual(bash(c), TOE, c);
  }
  geweigerd(bash("wrangler deploy"), "Niet met de hand deployen");
  geweigerd(bash("wrangler deploy --minify"), "Niet met de hand deployen");
});

test("uitgave 49: uitgevoerd geeft per opdracht de woorden, met tekst als lege aanhaling", () => {
  assert.deepEqual(uitgevoerd('git commit -m "een bericht" && git push'), ['git commit -m ""', "git push"]);
  assert.deepEqual(uitgevoerd("cat <<'EOF' > a.md\npnpm dev\nEOF\nls"), ["cat", "ls"]);
  assert.deepEqual(uitgevoerd('bash -c "pnpm dev"'), ["pnpm dev", 'bash -c ""']);
  assert.deepEqual(uitgevoerd(null), []);
});

// ---------------------------------------------------------------- uitgave 49: worktree van de Claude-app

test("uitgave 49: een pad in een worktree van de Claude-app telt als het pad in de app (#133)", () => {
  assert.equal(binnenWorktree("src/a.tsx"), "src/a.tsx");
  assert.equal(binnenWorktree(".claude/worktrees/tekst-ee1c0b/src/a.tsx"), "src/a.tsx");
  assert.equal(binnenWorktree(".claude/worktrees/tekst-ee1c0b"), null);
  assert.equal(binnenWorktree(".claude/worktrees"), null);
  assert.equal(binnenWorktree(".claude/settings.json"), ".claude/settings.json");
  assert.equal(binnenWorktree(null), null);

  const wt = `${PROJECT}/.claude/worktrees/tekst-ee1c0b`;
  // Een nieuw bestand van het project in de worktree mag, ook met een relatief pad.
  assert.deepEqual(bewerk(`${wt}/src/features/x/x.tsx`), TOE);
  assert.deepEqual(bewerk(".claude/worktrees/tekst-ee1c0b/README.md"), TOE);
  // Een templatebestand in de worktree blijft beschermd, en de reden noemt het hele pad.
  geweigerd(bewerk(`${wt}/scripts/dev.mjs`), ".claude/worktrees/tekst-ee1c0b/scripts/dev.mjs");
  geweigerd(bewerk(`${wt}/.github/workflows/ci.yml`), "gedeelde Stage Two-template");
  geweigerd(bewerk(`${wt}/.claude/settings.json`), "gedeelde Stage Two-template");
  // Via Bash net zo, met de worktree als map waar de opdracht draait.
  const inWt = (command) => beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST, toolName: "Bash", toolInput: { command }, cwd: wt });
  assert.deepEqual(inWt("echo x > src/a.ts"), TOE);
  geweigerd(inWt("echo x > biome.json"), "biome.json");
  assert.deepEqual(bash("rm -rf .claude/worktrees/oud"), TOE);
});

// ---------------------------------------------------------------- uitgave 49: de kopie van de template

test("uitgave 49: in de kopie van de template wordt elke wijziging geweigerd (#134)", () => {
  const inKopie = (toolName, toolInput, extra = {}) =>
    beoordeelTool({ projectmap: PROJECT, manifest: MANIFEST, toolName, toolInput, sjabloon: true, ...extra });
  geweigerd(inKopie("Write", { file_path: `${PROJECT}/src/features/nieuw/scherm.tsx` }), "geen app", "verder-werken");
  geweigerd(inKopie("Edit", { file_path: "README.md" }), "geen app");
  geweigerd(inKopie("Bash", { command: "echo x > src/a.ts" }), "geen app");
  geweigerd(inKopie("Bash", { command: "git commit -m 'nieuw scherm'" }), "geen app");
  geweigerd(inKopie("Bash", { command: `git -C ${PROJECT} commit -m x` }, { cwd: "/tmp" }), "geen app");
  // Lezen, ophalen en buiten de repo schrijven mag gewoon.
  for (const command of ["cat AGENTS.md", "git pull", "git log --oneline -5", "pnpm install", "echo x > /tmp/a.txt", "git -C /home/klant/intern commit -m x"]) {
    assert.deepEqual(inKopie("Bash", { command }), TOE, command);
  }
  assert.deepEqual(inKopie("Write", { file_path: "/tmp/notitie.md" }), TOE);
  // Bewust openlaten kan, zoals bij de templatebestanden.
  assert.deepEqual(inKopie("Write", { file_path: "README.md" }, { env: { STACK_ALLOW_POLICY_EDIT: "1" } }), TOE);
  assert.deepEqual(inKopie("Bash", { command: "STACK_ALLOW_POLICY_EDIT=1 sed -i s/a/b/ README.md" }), TOE);
  // Zonder `sjabloon` (een gewone app) verandert er niets.
  assert.deepEqual(bewerk("README.md"), TOE);
  for (const tekst of [SJABLOON_REDEN, MELDING_SJABLOON]) {
    assert.doesNotMatch(tekst, /\u2014/);
    assert.doesNotMatch(tekst, /wacht|vraag Stage Two/i, "de klant hoeft op niemand te wachten");
  }
});

function maakKopie(origin) {
  const map = mkdtempSync(join(tmpdir(), "stack-hook-kopie-"));
  mkdirSync(join(map, ".claude"), { recursive: true });
  writeFileSync(join(map, ".claude", "stack-manifest.json"), JSON.stringify(MANIFEST));
  writeFileSync(join(map, ".claude", "stack-version"), "9\n");
  writeFileSync(join(map, "AGENTS.md"), "# <projectnaam>\n\nDit bestand geldt voor elke agent.\n");
  spawnSync("git", ["init", "-q", map]);
  if (origin) spawnSync("git", ["-C", map, "remote", "add", "origin", origin]);
  return map;
}

test("uitgave 49: de hook herkent de kopie van de template bij een klant, en laat de bron van Stage Two met rust", () => {
  const kopie = maakKopie("https://github.com/Klant-BV/app-template-tier2.git");
  const start1 = draaiHook(start(kopie), { projectmap: kopie, data: mkdtempSync(join(tmpdir(), "stack-hook-data-")), opAfstand: 12 });
  assert.match(start1.stdout, /kopie van de Stage Two-template/);
  assert.doesNotMatch(start1.stdout, /nieuwere versie/, "de template wordt niet met zichzelf vergeleken");
  const uit = JSON.parse(draaiHook(pre(kopie, "Write", { file_path: join(kopie, "src", "a.tsx") }), { projectmap: kopie }).stdout);
  assert.equal(uit.hookSpecificOutput.permissionDecision, "deny");
  assert.match(uit.hookSpecificOutput.permissionDecisionReason, /geen app/);

  // De bron bij Stage Two zelf, een repo zonder origin en een gewone app: geen weigering.
  const bron = maakKopie("https://github.com/Stage-Two-AI/app-template-tier2");
  const los = maakKopie(null);
  const app = maakKopie("git@github.com:Klant-BV/intern.git");
  writeFileSync(join(app, "AGENTS.md"), "# intern\n\nDe app voor kantoor.\n");
  for (const map of [bron, los, app]) {
    assert.equal(draaiHook(pre(map, "Write", { file_path: join(map, "src", "a.tsx") }), { projectmap: map }).stdout, "", map);
  }
});

test("uitgave 49: in een werkmap wordt de kopie van de template apart genoemd en bewaakt", () => {
  const apps = [
    { naam: "app-template-tier2", map: "/home/klant/app-template-tier2", versie: 9, manifest: MANIFEST, sjabloon: true },
    { naam: "intern", map: "/home/klant/intern", versie: 8, manifest: MANIFEST, sjabloon: false },
  ];
  const regel = meldingWerkmap({ apps, eigenaren: ["Klant-BV"], versieOpAfstand: 9 });
  assert.match(regel, /boven de apps van Klant-BV: intern;/);
  assert.match(regel, /De kopie van de template \(app-template-tier2\) staat hier alleen om apps bij te werken/);
  assert.match(regel, /Achter op de nieuwste template \(versie 9\): intern \(versie 8\)/);
  assert.match(meldingWerkmap({ apps: [apps[0]] }), /^stack: De kopie van de template/);
  const in_ = (toolName, toolInput) => beoordeelWerkmap({ werkmap: "/home/klant", apps, toolName, toolInput, cwd: "/home/klant" });
  geweigerd(in_("Write", { file_path: "app-template-tier2/src/a.tsx" }), "geen app");
  geweigerd(in_("Bash", { command: "cd app-template-tier2 && echo x > src/a.ts" }), "geen app");
  assert.deepEqual(in_("Write", { file_path: "intern/src/a.tsx" }), TOE);
  assert.deepEqual(in_("Bash", { command: "cd intern && echo x > src/a.ts" }), TOE);
});
