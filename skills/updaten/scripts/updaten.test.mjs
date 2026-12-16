/**
 * Tests voor de twee nieuwe scripts van /stagetwo-tier2:updaten: het overzicht van alle apps van
 * de klant (overzicht.mjs) en de PR met afhankelijkheden (afhankelijkheden.mjs). Met een
 * nep-gh en een nep-pnpm op het PATH, dus zonder GitHub en zonder register.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { git, insteadOfEnv, maakKlantRepo, maakTemplateRepo, nepGh, opruimen, prAanmaken, tijdelijkeMap } from "../../../lib/test-hulp.mjs";
import { BRANCH, WERKMAP_PREFIX, hoofd as afhHoofd, hoofdversiesUit, prTekst, vreemdeImporters } from "./afhankelijkheden.mjs";
import { hoofd as overzichtHoofd, leesArgumenten } from "./overzicht.mjs";

const GH_BASIS = {
  "--version": { stdout: "gh version 2.95.0\n" },
  "GET user": { stdout: "bart\n" },
};

function metOmgeving(env, fn) {
  const oud = { ...process.env };
  Object.assign(process.env, env);
  try {
    return fn();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in oud)) delete process.env[k];
    Object.assign(process.env, oud);
  }
}

// ---------------------------------------------------------------- overzicht

function overzichtWereld(gh, { levering = null } = {}) {
  const wortel = tijdelijkeMap("overzicht-");
  const template = maakTemplateRepo(wortel); // tags stack-v8 en stack-v9: doel is 9
  const nep = nepGh(wortel, { ...GH_BASIS, ...gh });
  const leeg = join(wortel, "leeg");
  mkdirSync(leeg);
  // Met een levering (versie 43, twee templates) zonder STACK_TEMPLATE_REPO: elke template uit de levering.
  const env = { PATH: `${nep.pad}:${process.env.PATH}`, STACK_TEMPLATE_REPO: levering ? "" : template };
  const opties = levering ? { levering: levering({ wortel, template }) } : {};
  return {
    nep,
    leeg,
    draai: (argv, cwd = leeg) => metOmgeving(env, () => overzichtHoofd(argv, { cwd, env: process.env, ...opties })),
    opruimen: () => opruimen(wortel),
  };
}

const raw = (v) => ({ stdout: `${v}\n` });

test("overzicht: argumenten", () => {
  assert.deepEqual(leesArgumenten(["--json", "--eigenaar", "a", "--eigenaar", "b"]), { json: true, eigenaren: ["a", "b"] });
  assert.throws(() => leesArgumenten(["--eigenaar"]), /zonder naam/);
});

const CLOUDFLARE_MANIFEST = { variant: "cloudflare", stackVersion: 9 };

test("overzicht: alleen Cloudflare-template-apps met schrijfrecht (geen Vercel-apps), achterlopers eerst, open PR genoemd", () => {
  const w = overzichtWereld({
    "repo list": {
      stdout: [
        { nameWithOwner: "klant/voorraad", viewerPermission: "WRITE" },
        { nameWithOwner: "klant/portaal", viewerPermission: "ADMIN" },
        { nameWithOwner: "klant/website", viewerPermission: "WRITE" },
        { nameWithOwner: "klant/alleen-lezen", viewerPermission: "READ" },
        { nameWithOwner: "klant/nieuw", viewerPermission: "MAINTAIN" },
        { nameWithOwner: "klant/vercel-app", viewerPermission: "WRITE" },
      ],
    },
    "api repos/klant/voorraad/contents/.claude/stack-version": raw(9),
    "api repos/klant/portaal/contents/.claude/stack-version": raw(8),
    "api repos/klant/website/contents/.claude/stack-version": { exit: 1, stderr: "HTTP 404" },
    "api repos/klant/nieuw/contents/.claude/stack-version": raw(7),
    "api repos/klant/voorraad/contents/.claude/stack-manifest.json": { stdout: CLOUDFLARE_MANIFEST },
    "api repos/klant/portaal/contents/.claude/stack-manifest.json": { stdout: CLOUDFLARE_MANIFEST },
    "api repos/klant/website/contents/.claude/stack-manifest.json": { exit: 1, stderr: "HTTP 404" },
    "api repos/klant/nieuw/contents/.claude/stack-manifest.json": { stdout: CLOUDFLARE_MANIFEST },
    "api repos/klant/vercel-app/contents/.claude/stack-manifest.json": { stdout: { stackVersion: 6 } },
    "api repos/klant/vercel-app/contents/.claude/stack-version": raw(6),
    "GET pulls": { stdout: [{ number: 3, headRefName: "stack-bijwerken/v9", url: "https://github.com/klant/portaal/pull/3" }] },
  });
  try {
    const r = w.draai(["--json", "--eigenaar", "klant"]);
    assert.equal(r.status, "ok", r.reden);
    assert.equal(r.doel, 9);
    assert.deepEqual(
      r.apps.map((a) => [a.repo, a.versie, a.achter]),
      [
        ["klant/nieuw", 7, true],
        ["klant/portaal", 8, true],
        ["klant/voorraad", 9, false],
      ],
    );
    assert.equal(r.apps.find((a) => a.repo === "klant/portaal").openPR, "https://github.com/klant/portaal/pull/3");
    assert.ok(!w.nep.aanroepen().some((a) => a[1]?.includes("alleen-lezen")), "een repo zonder schrijfrecht wordt niet eens bekeken");
  } finally {
    w.opruimen();
  }
});

test("overzicht: een app met variant cloudflare-openbaar telt mee bij zijn eigen template; tegenspraak geeft een reden", () => {
  const NIEUW = { ...CLOUDFLARE_MANIFEST, variant: "cloudflare-openbaar", manifestFormaat: 2, template: "app-template-tier2-openbaar" };
  const gh = {
    "repo list": {
      stdout: [
        { nameWithOwner: "klant/shop", viewerPermission: "WRITE" },
        { nameWithOwner: "klant/raar", viewerPermission: "WRITE" },
      ],
    },
    "api repos/klant/shop/contents/.claude/stack-version": raw(8),
    "api repos/klant/raar/contents/.claude/stack-version": raw(8),
    "api repos/klant/shop/contents/.claude/stack-manifest.json": { stdout: NIEUW },
    "api repos/klant/raar/contents/.claude/stack-manifest.json": { stdout: { ...NIEUW, template: "app-template-tier2" } },
    "GET pulls": { stdout: [] },
  };
  const w = overzichtWereld(gh, {
    levering: ({ wortel, template }) => ({ plugin: "klant/p", template, templateOpenbaar: maakTemplateRepo(wortel, { extraManifest: NIEUW, naam: "openbaar" }) }),
  });
  try {
    const r = w.draai(["--json", "--eigenaar", "klant"]);
    assert.equal(r.status, "ok", r.reden);
    assert.deepEqual(r.apps.find((a) => a.repo === "klant/shop"), { repo: "klant/shop", versie: 8, achter: true, openPR: null, huidige: false, template: "app-template-tier2-openbaar", doel: 9 });
    const raar = r.apps.find((a) => a.repo === "klant/raar");
    assert.equal(raar.achter, false);
    assert.match(raar.reden, /spreken elkaar tegen/);
  } finally {
    w.opruimen();
  }
});

test("overzicht: een app van de openbare template meet zich aan die template; zonder die template in de levering niet achter, met een reden", () => {
  const OPENBAAR_MANIFEST = { ...CLOUDFLARE_MANIFEST, variant: "cloudflare-openbaar", template: "app-template-tier2-openbaar" };
  const gh = {
    "repo list": {
      stdout: [
        { nameWithOwner: "klant/intern", viewerPermission: "WRITE" },
        { nameWithOwner: "klant/shop", viewerPermission: "WRITE" },
      ],
    },
    "api repos/klant/intern/contents/.claude/stack-version": raw(8),
    "api repos/klant/shop/contents/.claude/stack-version": raw(8),
    "api repos/klant/intern/contents/.claude/stack-manifest.json": { stdout: CLOUDFLARE_MANIFEST },
    "api repos/klant/shop/contents/.claude/stack-manifest.json": { stdout: OPENBAAR_MANIFEST },
    "GET pulls": { stdout: [] },
  };
  const met = overzichtWereld(gh, {
    levering: ({ wortel, template }) => ({ plugin: "klant/p", template, templateOpenbaar: maakTemplateRepo(wortel, { tagV9: false, extraManifest: { variant: "cloudflare-openbaar", template: "app-template-tier2-openbaar" }, naam: "openbaar" }) }),
  });
  try {
    const r = met.draai(["--json", "--eigenaar", "klant"]);
    assert.equal(r.status, "ok", r.reden);
    assert.equal(r.doel, 9, "doel blijft de gewone template");
    assert.deepEqual(r.apps.find((a) => a.repo === "klant/intern"), { repo: "klant/intern", versie: 8, achter: true, openPR: null, huidige: false }, "een gewone app: precies zoals vóór versie 43");
    assert.deepEqual(r.apps.find((a) => a.repo === "klant/shop"), { repo: "klant/shop", versie: 8, achter: false, openPR: null, huidige: false, template: "app-template-tier2-openbaar", doel: 8 }, "de openbare template staat op 8: niet achter, ook al is de gewone op 9");
  } finally {
    met.opruimen();
  }
  const zonder = overzichtWereld(gh, { levering: ({ template }) => ({ plugin: "klant/p", template, templateOpenbaar: null }) });
  try {
    const r = zonder.draai(["--json", "--eigenaar", "klant"]);
    const shop = r.apps.find((a) => a.repo === "klant/shop");
    assert.equal(shop.achter, false, "niet bij te werken, en zeker niet met de gewone template");
    assert.match(shop.reden, /niet in de levering/);
    assert.equal(r.apps.find((a) => a.repo === "klant/intern").achter, true);
  } finally {
    zonder.opruimen();
  }
});

test("overzicht: zonder open app en zonder --eigenaar kijkt hij naar het eigen account en de organisaties", () => {
  const w = overzichtWereld({
    "api user": { stdout: "bart\n" },
    "api user/orgs": { stdout: "klant\n" },
    "repo list": { stdout: [] },
  });
  try {
    const r = w.draai(["--json"]);
    assert.equal(r.status, "ok", r.reden);
    assert.deepEqual(r.eigenaren, ["klant", "bart"]);
    assert.equal(r.huidige, null);
  } finally {
    w.opruimen();
  }
});

/** Een app als map met een origin op GitHub, zoals de repo's van een Project in de cloud naast elkaar staan. */
function appMap(werkmap, naam, { versie, manifest = CLOUDFLARE_MANIFEST }) {
  const map = join(werkmap, naam);
  mkdirSync(join(map, ".claude"), { recursive: true });
  writeFileSync(join(map, ".claude", "stack-manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(map, ".claude", "stack-version"), `${versie}\n`);
  git(map, "init", "-q");
  git(map, "remote", "add", "origin", `https://github.com/klant/${naam}`);
  return map;
}

const GEEN_GRAPHQL = { exit: 1, stderr: "HTTP 403: GitHub GraphQL is not available from Claude Code sessions; use the REST API (gh api repos/{owner}/{repo}/...)." };
const ALLEEN_REPOS = { exit: 1, stderr: "gh: This GitHub API path is not available: sessions are bound to their configured repositories. Use repository-scoped endpoints (repos/{owner}/{repo}/...). (HTTP 403)" };

test("overzicht in de cloud: GitHub weigert de lijst van de organisatie, dan komen de apps uit de mappen van het Project", () => {
  const w = overzichtWereld({
    "repo list": GEEN_GRAPHQL,
    "GET user/orgs": ALLEEN_REPOS,
    "api repos/klant/voorraad/contents/.claude/stack-version": raw(9),
    "api repos/klant/voorraad/contents/.claude/stack-manifest.json": { stdout: CLOUDFLARE_MANIFEST },
    "api repos/klant/portaal/contents/.claude/stack-version": raw(8),
    "api repos/klant/portaal/contents/.claude/stack-manifest.json": { stdout: CLOUDFLARE_MANIFEST },
    "GET pulls": { stdout: [] },
  });
  try {
    const project = join(w.leeg, "project");
    const voorraad = appMap(project, "voorraad", { versie: 9 });
    appMap(project, "portaal", { versie: 8 });
    appMap(project, "ander-spoor", { versie: 7, manifest: { variant: "light", stackVersion: 7 } });

    // Vanuit de map van één app: de eigenaar komt uit de origin, de lijst uit de mappen ernaast.
    const r = w.draai(["--json"], voorraad);
    assert.equal(r.status, "ok", r.reden);
    assert.equal(r.bron, "mappen");
    assert.match(r.letOp, /alleen de apps te zien die in dit Project staan/);
    assert.deepEqual(r.apps.map((a) => [a.repo, a.versie, a.achter, a.huidige]), [
      ["klant/portaal", 8, true, false],
      ["klant/voorraad", 9, false, true],
    ]);

    // Vanuit de map boven de apps (zo start een thread van een Project): ook de organisaties
    // zijn niet op te vragen, dus de eigenaren komen uit de mappen.
    const boven = w.draai(["--json"], project);
    assert.equal(boven.status, "ok", boven.reden);
    assert.deepEqual(boven.eigenaren, ["klant"]);
    assert.deepEqual(boven.apps.map((a) => a.repo), ["klant/portaal", "klant/voorraad"]);

    // Geen enkele app in de buurt: één zin met wat de gebruiker kan doen.
    const niets = w.draai(["--json"]);
    assert.equal(niets.status, "mislukt");
    assert.match(niets.reden, /zet de apps in het Project/);
  } finally {
    w.opruimen();
  }
});

test("overzicht: een andere fout van GitHub blijft een fout, ook als er apps naast staan", () => {
  const w = overzichtWereld({ "repo list": { exit: 1, stderr: "HTTP 502: Bad Gateway" } });
  try {
    const project = join(w.leeg, "project");
    const r = w.draai(["--json"], appMap(project, "voorraad", { versie: 9 }));
    assert.equal(r.status, "mislukt");
    assert.match(r.reden, /de repo's van klant zijn niet op te vragen: HTTP 502/);
  } finally {
    w.opruimen();
  }
});

test("overzicht: niet ingelogd bij gh is mislukt met de route naar installatie", () => {
  const w = overzichtWereld({ "GET user": { exit: 1, stderr: "not logged in" } });
  try {
    const r = w.draai(["--json"]);
    assert.equal(r.status, "mislukt");
    assert.match(r.reden, /gh auth login/);
  } finally {
    w.opruimen();
  }
});

// ---------------------------------------------------------------- afhankelijkheden

/** Een nep-pnpm: `update` herschrijft het lockfile (of niet), `outdated` geeft JSON en code 1. */
function nepPnpm(binMap, { verandert = true, outdated = {}, alsoPackageJson = false, vreemdeImporter = false } = {}) {
  writeFileSync(
    join(binMap, "pnpm"),
    `#!/usr/bin/env node
const { writeFileSync, readFileSync } = require("node:fs");
const [cmd] = process.argv.slice(2);
if (cmd === "update") {
  if (${verandert}) writeFileSync("pnpm-lock.yaml", readFileSync("pnpm-lock.yaml", "utf8") + "# bijgewerkt\\n");
  if (${alsoPackageJson}) writeFileSync("package.json", "{}\\n");
  if (${vreemdeImporter}) writeFileSync("pnpm-lock.yaml", readFileSync("pnpm-lock.yaml", "utf8") + "importers:\\n  .:\\n    dependencies: {}\\n  ../../BART-W~1/AppData/Local/Temp/stack-afhankelijkheden-x/app:\\n    dependencies: {}\\n");
  process.exit(0);
}
if (cmd === "outdated") { process.stdout.write(${JSON.stringify(JSON.stringify(outdated))}); process.exit(1); }
`,
  );
  execFileSync("chmod", ["+x", join(binMap, "pnpm")]);
}

function afhWereld({ gh = {}, pnpm = {} } = {}) {
  const wortel = tijdelijkeMap("afh-");
  const tmp = join(wortel, "tmp");
  mkdirSync(tmp);
  const githubUrl = "https://github.com/klant/app.git";
  const klant = maakKlantRepo(wortel, { githubUrl });
  const nep = nepGh(wortel, {
    ...GH_BASIS,
    "GET pulls": { stdout: [] },
    "GET repo": { stdout: "main\n" },
  "POST pulls": { stdout: { number: 5, url: "https://github.com/klant/app/pull/5" } },
    ...gh,
  });
  nepPnpm(nep.pad, pnpm);
  const env = { ...insteadOfEnv(githubUrl, klant.origin), PATH: `${nep.pad}:${process.env.PATH}`, TMPDIR: tmp };
  return {
    klant,
    nep,
    werkmappen: () => readdirSync(tmp).filter((n) => n.startsWith(WERKMAP_PREFIX)),
    draai: (argv) => metOmgeving(env, () => afhHoofd(argv, { cwd: klant.checkout })),
    opruimen: () => opruimen(wortel),
  };
}

test("afhankelijkheden: hoofdversies uit pnpm outdated, alleen echte sprongen", () => {
  const uit = hoofdversiesUit(
    JSON.stringify({
      vite: { current: "6.3.1", latest: "7.0.2", wanted: "6.3.5" },
      zod: { current: "3.24.0", latest: "3.25.1", wanted: "3.25.1" },
      "@playwright/test": { current: "1.50.0", latest: "2.0.0" },
    }),
  );
  assert.deepEqual(uit, [
    { naam: "@playwright/test", huidig: "1.50.0", nieuwste: "2.0.0" },
    { naam: "vite", huidig: "6.3.1", nieuwste: "7.0.2" },
  ]);
  assert.deepEqual(hoofdversiesUit("geen json"), []);
  const tekst = prTekst({ hoofdversies: uit, dependabot: [{ number: 26, title: "Bump de kleine updates", url: "u" }] });
  assert.match(tekst, /vite`: 6\.3\.1 → 7\.0\.2/);
  assert.match(tekst, /#26 Bump de kleine updates/);
  assert.match(tekst, /\/stagetwo-tier2:updaten/);
});

test("afhankelijkheden: lockfile veranderd geeft een eigen PR met de naam van de gebruiker, main onaangeroerd", () => {
  const w = afhWereld({ pnpm: { outdated: { vite: { current: "6.0.0", latest: "7.0.0" } } } });
  try {
    const mainVoor = git(w.klant.origin, "rev-parse", "main");
    const r = w.draai(["--json"]);
    assert.equal(r.status, "gepusht", r.reden);
    assert.deepEqual(r.pr, { url: "https://github.com/klant/app/pull/5", number: 5, nieuw: true });
    assert.deepEqual(r.hoofdversies, [{ naam: "vite", huidig: "6.0.0", nieuwste: "7.0.0" }]);
    assert.equal(git(w.klant.origin, "rev-parse", "main"), mainVoor);
    assert.equal(git(w.klant.origin, "log", "-1", "--format=%an <%ae>", BRANCH), "Bart Klant <bart@example.com>");
    assert.deepEqual(git(w.klant.origin, "diff", "--name-only", `main..${BRANCH}`).split("\n"), ["pnpm-lock.yaml"]);
    assert.deepEqual(w.werkmappen(), [], "de tijdelijke kopie is opgeruimd");
  } finally {
    w.opruimen();
  }
});

test("afhankelijkheden: staat de template-PR open, dan bouwt deze PR daarop voort (niet op main)", () => {
  const w = afhWereld({
    gh: { "GET pulls": { stdout: [{ number: 3, headRefName: "stack-bijwerken/v9", url: "https://github.com/klant/app/pull/3" }] } },
  });
  try {
    // De template-PR: een eigen commit op stack-bijwerken/v9 (zoals bijwerken.mjs hem pusht).
    const kopie = join(w.klant.checkout, "..", "template-pr");
    git(w.klant.origin, "branch", "stack-bijwerken/v9", "main");
    execFileSync("git", ["clone", "-q", "-b", "stack-bijwerken/v9", w.klant.origin, kopie]);
    writeFileSync(join(kopie, "biome.json"), "{ \"nieuw\": true }\n");
    git(kopie, "add", "biome.json");
    git(kopie, "-c", "user.name=Bart Klant", "-c", "user.email=bart@example.com", "commit", "-q", "-m", "chore: template naar versie 9");
    git(kopie, "push", "-q", "origin", "stack-bijwerken/v9");

    const r = w.draai(["--json"]);
    assert.equal(r.status, "gepusht", r.reden);
    assert.equal(r.opTemplate, "https://github.com/klant/app/pull/3");
    assert.deepEqual(git(w.klant.origin, "diff", "--name-only", `stack-bijwerken/v9..${BRANCH}`).split("\n"), ["pnpm-lock.yaml"]);
    assert.equal(git(w.klant.origin, "merge-base", "--is-ancestor", "stack-bijwerken/v9", BRANCH), "");
    const create = prAanmaken(w.nep.aanroepen())[0];
    const body = create.body;
    assert.match(body, /Merge eerst de pull request van de template\*\* \(https:\/\/github\.com\/klant\/app\/pull\/3\)/);
    // Tot de template-PR gemerged is, raakt deze PR templatebestanden: zonder deze regels is
    // guard:template rood (gevonden bij de test van uitgave 40, business#127 en stagetwo-site#64).
    assert.match(body, /^Bevestigd: templatebestanden gewijzigd$/m);
    assert.match(body, /^Geen tests nodig: \S/m);
  } finally {
    w.opruimen();
  }
});

test("afhankelijkheden: niets veranderd is bij, en een open voorstel stopt zonder te klonen", () => {
  const w = afhWereld({ pnpm: { verandert: false } });
  try {
    const r = w.draai(["--json"]);
    assert.equal(r.status, "bij", r.reden);
    assert.equal(git(w.klant.origin, "branch", "--list", BRANCH), "");
  } finally {
    w.opruimen();
  }

  const o = afhWereld({ gh: { "GET pulls": { stdout: [{ number: 4, headRefName: BRANCH, url: "https://github.com/klant/app/pull/4" }] } } });
  try {
    const r = o.draai(["--json"]);
    assert.equal(r.status, "gestopt");
    assert.match(r.reden, /pull\/4/);
    assert.deepEqual(o.werkmappen(), []);
  } finally {
    o.opruimen();
  }
});

test("afhankelijkheden: wijzigt er meer dan het lockfile, dan stopt hij en pusht niets", () => {
  const w = afhWereld({ pnpm: { alsoPackageJson: true } });
  try {
    const r = w.draai(["--json"]);
    assert.equal(r.status, "gestopt");
    assert.deepEqual(r.buiten, ["package.json"]);
    assert.equal(git(w.klant.origin, "branch", "--list", BRANCH), "");
  } finally {
    w.opruimen();
  }
});

test("afhankelijkheden: een importer buiten de repo in het lockfile stopt hem, en er wordt niets gepusht", () => {
  assert.deepEqual(
    vreemdeImporters(
      "lockfileVersion: '9.0'\nimporters:\n\n  .:\n    dependencies: {}\n  packages/web:\n    dependencies: {}\n  ../../../BART-W~1/AppData/Local/Temp/x/app:\n    dependencies: {}\n  'C:/elders':\n    dependencies: {}\npackages:\n  ../nep@1.0.0:\n",
    ),
    ["../../../BART-W~1/AppData/Local/Temp/x/app", "C:/elders"],
  );
  assert.deepEqual(vreemdeImporters("importers:\r\n  .:\r\n    dependencies: {}\r\n"), []);

  const w = afhWereld({ pnpm: { vreemdeImporter: true } });
  try {
    const r = w.draai(["--json"]);
    assert.equal(r.status, "gestopt");
    assert.deepEqual(r.vreemd, ["../../BART-W~1/AppData/Local/Temp/stack-afhankelijkheden-x/app"]);
    assert.equal(git(w.klant.origin, "branch", "--list", BRANCH), "");
    assert.deepEqual(w.werkmappen(), []);
  } finally {
    w.opruimen();
  }
});

test("afhankelijkheden: zonder template-PR geen ontsnappingsregels in de PR-tekst", () => {
  const tekst = prTekst({ hoofdversies: [], dependabot: [] });
  assert.doesNotMatch(tekst, /Bevestigd:/);
  assert.doesNotMatch(tekst, /Geen tests nodig:/);
});

test("overzicht: een app met een vreemde waarde in het veld template telt niet als gewone app, maar krijgt de reden", () => {
  const gh = {
    "repo list": { stdout: [{ nameWithOwner: "klant/raar", viewerPermission: "WRITE" }] },
    "api repos/klant/raar/contents/.claude/stack-version": raw(8),
    "api repos/klant/raar/contents/.claude/stack-manifest.json": { stdout: { ...CLOUDFLARE_MANIFEST, template: null } },
    "GET pulls": { stdout: [] },
  };
  const w = overzichtWereld(gh);
  try {
    const r = w.draai(["--json", "--eigenaar", "klant"]);
    assert.equal(r.status, "ok", r.reden);
    const raar = r.apps.find((a) => a.repo === "klant/raar");
    assert.equal(raar.achter, false, "niet bijwerken met de gewone template");
    assert.equal(raar.template, null);
    assert.match(raar.reden, /"template": null; dat is geen template die deze plugin kent/);
  } finally {
    w.opruimen();
  }
});
