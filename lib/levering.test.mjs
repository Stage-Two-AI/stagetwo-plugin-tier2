import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { NIET_IN_LEVERING, STAGE_TWO, STAGE_TWO_OPENBAAR, TEMPLATE_GEWOON, TEMPLATE_OPENBAAR, instellingenPad, leesLevering, leveringUitGebruiker, manifestTemplate, openbaarNietBereikbaar, templateBron, templateVan, variantVan } from "./levering.mjs";

const ALLES_VAN_STAGE_TWO = { ...STAGE_TWO, templateOpenbaar: STAGE_TWO_OPENBAAR };

/** Een pad zonder bestand: geen instellingen van de gebruiker. */
const GEEN = join(tmpdir(), "bestaat-niet-levering", "settings.json");

function metMap(fn) {
  const map = mkdtempSync(join(tmpdir(), "levering-"));
  try {
    return fn(map);
  } finally {
    rmSync(map, { recursive: true, force: true });
  }
}

test("zonder levering.json: alles van Stage Two", () => {
  metMap((map) => assert.deepEqual(leesLevering(map, GEEN), ALLES_VAN_STAGE_TWO));
});

test("met levering.json: de repo's van de klant", () => {
  metMap((map) => {
    writeFileSync(
      join(map, "levering.json"),
      JSON.stringify({ plugin: "Klant-BV/stagetwo-plugin-tier2", template: "Klant-BV/app-template-tier2" }),
    );
    assert.deepEqual(leesLevering(map, GEEN), {
      plugin: "Klant-BV/stagetwo-plugin-tier2",
      template: "Klant-BV/app-template-tier2",
      templateOpenbaar: null,
    }, "zonder veld templateOpenbaar zit de openbare template niet in de levering");
  });
});

test("met levering.json en templateOpenbaar: de openbare template van de klant", () => {
  metMap((map) => {
    writeFileSync(
      join(map, "levering.json"),
      JSON.stringify({ plugin: "Klant-BV/stagetwo-plugin-tier2", template: "Klant-BV/app-template-tier2", templateOpenbaar: "Klant-BV/app-template-tier2-openbaar" }),
    );
    assert.equal(leesLevering(map, GEEN).templateOpenbaar, "Klant-BV/app-template-tier2-openbaar");
    writeFileSync(join(map, "levering.json"), JSON.stringify({ plugin: "Klant/p", template: "Klant/t", templateOpenbaar: "geen repo" }));
    assert.equal(leesLevering(map, GEEN).templateOpenbaar, null, "een ongeldige waarde is geen levering, en zeker niet die van Stage Two");
  });
});

test("per veld terug op Stage Two als de waarde ontbreekt of geen eigenaar/repo is", () => {
  metMap((map) => {
    writeFileSync(join(map, "levering.json"), JSON.stringify({ template: "https://evil.example/x y", plugin: "Klant/plugin" }));
    assert.deepEqual(leesLevering(map, GEEN), { plugin: "Klant/plugin", template: STAGE_TWO.template, templateOpenbaar: null });
  });
});

test("geen geldige JSON: alles van Stage Two", () => {
  metMap((map) => {
    writeFileSync(join(map, "levering.json"), "{ kapot");
    assert.deepEqual(leesLevering(map, GEEN), ALLES_VAN_STAGE_TWO);
  });
});

// ---------------------------------------------------------------- instellingen van de gebruiker

/** settings.json zoals /stagetwo-tier2:installatie hem zet, met de marketplace op `repo`. */
function gebruiker(repo, soort = "github") {
  const source = soort === "github" ? { source: "github", repo } : { source: "git", url: `https://github.com/${repo}.git` };
  return JSON.stringify({ env: { FORCE_AUTOUPDATE_PLUGINS: "1" }, extraKnownMarketplaces: { "stagetwo-tier2": { source, autoUpdate: true } } });
}

test("leveringUitGebruiker: een leveringsrepo van een klant geeft plugin en template van die org", () => {
  assert.deepEqual(leveringUitGebruiker(gebruiker("Klant-BV/stagetwo-plugin-tier2")), {
    plugin: "Klant-BV/stagetwo-plugin-tier2",
    template: "Klant-BV/app-template-tier2",
  });
});

test("leveringUitGebruiker: Stage Two zelf, een andere repo, een git-bron of kapotte JSON tellen niet", () => {
  assert.equal(leveringUitGebruiker(gebruiker(STAGE_TWO.plugin)), null);
  assert.equal(leveringUitGebruiker(gebruiker("stage-two-ai/stagetwo-plugin-tier2")), null, "ook niet in andere hoofdletters");
  assert.equal(leveringUitGebruiker(gebruiker("Klant-BV/iets-anders")), null);
  assert.equal(leveringUitGebruiker(gebruiker("Klant-BV/stagetwo-plugin-tier2", "git")), null);
  assert.equal(leveringUitGebruiker("{ kapot"), null);
  assert.equal(leveringUitGebruiker("{}"), null);
});

test("zonder levering.json: de leveringsrepo uit de instellingen van de gebruiker", () => {
  metMap((map) => {
    const pad = join(map, "settings.json");
    writeFileSync(pad, gebruiker("Klant-BV/stagetwo-plugin-tier2"));
    assert.deepEqual(leesLevering(map, pad), {
      plugin: "Klant-BV/stagetwo-plugin-tier2",
      template: "Klant-BV/app-template-tier2",
      templateOpenbaar: null,
    }, "of de klant de openbare template heeft, staat niet in de instellingen; dus niet raden");
    writeFileSync(pad, gebruiker(STAGE_TWO.plugin));
    assert.deepEqual(leesLevering(map, pad), ALLES_VAN_STAGE_TWO, "de eigen computers van Stage Two");
  });
});

test("levering.json gaat voor de instellingen van de gebruiker", () => {
  metMap((map) => {
    const pad = join(map, "settings.json");
    writeFileSync(pad, gebruiker("Ander-BV/stagetwo-plugin-tier2"));
    writeFileSync(join(map, "levering.json"), JSON.stringify({ plugin: "Klant/stagetwo-plugin-tier2", template: "Klant/app-template-tier2" }));
    assert.equal(leesLevering(map, pad).plugin, "Klant/stagetwo-plugin-tier2");
  });
});

test("instellingenPad: CLAUDE_CONFIG_DIR gaat voor de thuismap", () => {
  assert.equal(instellingenPad({ CLAUDE_CONFIG_DIR: "/x" }), join("/x", "settings.json"));
  assert.match(instellingenPad({}), /\.claude[\\/]settings\.json$/);
});

// ---------------------------------------------------------------- welke template (sinds versie 43)

test("templateVan: alleen een ontbrekend veld is de gewone template, een bekende naam is die template, de rest null", () => {
  assert.equal(templateVan({ variant: "cloudflare" }), TEMPLATE_GEWOON, "elke app van vóór versie 43");
  assert.equal(templateVan({ variant: "cloudflare", template: "app-template-tier2" }), TEMPLATE_GEWOON);
  assert.equal(templateVan({ variant: "cloudflare-openbaar", template: "app-template-tier2-openbaar" }), TEMPLATE_OPENBAAR);
  for (const vreemd of [null, "", 2, ["app-template-tier2"], {}, "App-Template-Tier2-Openbaar", "app-template-tier3"]) {
    assert.equal(templateVan({ variant: "cloudflare", template: vreemd }), null, JSON.stringify(vreemd));
  }
  assert.equal(templateVan(null), null, "geen manifest");
});

test("manifestTemplate formaat 2: het veld template is verplicht en een bekende naam", () => {
  assert.deepEqual(manifestTemplate({ variant: "cloudflare-openbaar", manifestFormaat: 2, template: TEMPLATE_OPENBAAR }), { template: TEMPLATE_OPENBAAR });
  assert.deepEqual(manifestTemplate({ variant: "cloudflare", manifestFormaat: 2, template: TEMPLATE_GEWOON }), { template: TEMPLATE_GEWOON });
  const zonder = manifestTemplate({ variant: "cloudflare", manifestFormaat: 2 });
  assert.equal(zonder.template, undefined, "nooit de gewone template als terugval");
  assert.match(zonder.fout, /manifestFormaat 2 maar geen veld "template", en dat is bij dat formaat verplicht/);
  for (const vreemd of [null, "", 7, [TEMPLATE_OPENBAAR]]) {
    assert.match(manifestTemplate({ variant: "cloudflare", manifestFormaat: 2, template: vreemd }).fout, /geen template die deze plugin kent/, JSON.stringify(vreemd));
  }
});

test("manifestTemplate formaat 1: zonder veld de gewone, met een bekende naam die, een vreemde waarde is een fout", () => {
  assert.deepEqual(manifestTemplate({ variant: "cloudflare" }), { template: TEMPLATE_GEWOON });
  assert.deepEqual(manifestTemplate({ variant: "cloudflare", manifestFormaat: 1 }), { template: TEMPLATE_GEWOON });
  assert.deepEqual(manifestTemplate({ variant: "cloudflare-openbaar", manifestFormaat: 1, template: TEMPLATE_OPENBAAR }), { template: TEMPLATE_OPENBAAR });
  for (const vreemd of [null, "", 2, ["app-template-tier2"], "app-template-tier3"]) {
    const uit = manifestTemplate({ variant: "cloudflare", template: vreemd });
    assert.equal(uit.template, undefined, JSON.stringify(vreemd));
    assert.match(uit.fout, new RegExp(`"template": ${JSON.stringify(JSON.stringify(vreemd)).slice(1, -1).replace(/[[\]]/g, "\\$&")}; dat is geen template die deze plugin kent`));
    assert.match(uit.fout, /er wordt niets bijgewerkt/);
  }
});

test("manifestTemplate: een formaat dat de plugin niet kent stopt met 'werk de plugin bij'", () => {
  for (const formaat of [3, 0, "2", 1.5]) {
    const uit = manifestTemplate({ variant: "cloudflare", manifestFormaat: formaat, template: TEMPLATE_OPENBAAR });
    assert.match(uit.fout, /deze plugin kent tot en met formaat 2\. Werk eerst de plugin bij/, JSON.stringify(formaat));
  }
});

test("manifestTemplate: react-router.config.ts (de openbare template) zonder veld template stopt met uitleg", () => {
  const uit = manifestTemplate({ variant: "cloudflare" }, { heeftServercode: true });
  assert.equal(uit.template, undefined);
  assert.match(uit.fout, /react-router\.config\.ts, het kenmerk van de openbare template/);
  assert.match(uit.fout, /Waarschijnlijk is dat veld weggehaald/);
  assert.match(uit.fout, /"template": "app-template-tier2-openbaar" terug/);
  assert.deepEqual(manifestTemplate({ variant: "cloudflare-openbaar", template: TEMPLATE_OPENBAAR }, { heeftServercode: true }), { template: TEMPLATE_OPENBAAR });
});

test("variant cloudflare-openbaar hoort bij de openbare template en andersom; tegenspraak is een fout", () => {
  const NIEUW = { variant: "cloudflare-openbaar", manifestFormaat: 2, template: TEMPLATE_OPENBAAR };
  assert.deepEqual(manifestTemplate(NIEUW), { template: TEMPLATE_OPENBAAR }, "zo staat de openbare template na deze uitgave");
  assert.deepEqual(manifestTemplate({ ...NIEUW, manifestFormaat: 1 }), { template: TEMPLATE_OPENBAAR });
  assert.deepEqual(manifestTemplate({ variant: "cloudflare-openbaar" }), { template: TEMPLATE_OPENBAAR }, "formaat 1 zonder veld: de variant zegt het");
  assert.deepEqual(manifestTemplate({ variant: "cloudflare-openbaar" }, { heeftServercode: true }), { template: TEMPLATE_OPENBAAR });
  assert.match(manifestTemplate({ variant: "cloudflare-openbaar", manifestFormaat: 2 }).fout, /geen veld "template", en dat is bij dat formaat verplicht/);
  for (const formaat of [1, 2]) {
    const uit = manifestTemplate({ variant: "cloudflare-openbaar", manifestFormaat: formaat, template: TEMPLATE_GEWOON });
    assert.equal(uit.template, undefined, "nooit bijwerken als variant en template elkaar tegenspreken");
    assert.match(uit.fout, /"variant": "cloudflare-openbaar" maar "template": "app-template-tier2", en die twee spreken elkaar tegen/);
    assert.match(uit.fout, /er wordt niets bijgewerkt/);
  }
  assert.match(manifestTemplate({ variant: "cloudflare-openbaar", template: "app-template-tier3" }).fout, /geen template die deze plugin kent/);
  assert.equal(templateVan({ variant: "cloudflare-openbaar", template: TEMPLATE_GEWOON }), null);
  // De tussenstand uit uitgave 43 (variant cloudflare met de openbare template) is sinds 52 een
  // tegenspraak, net als de omgekeerde combinatie.
  for (const formaat of [1, 2]) {
    const uit = manifestTemplate({ variant: "cloudflare", manifestFormaat: formaat, template: TEMPLATE_OPENBAAR });
    assert.equal(uit.template, undefined);
    assert.match(uit.fout, /"variant": "cloudflare" maar "template": "app-template-tier2-openbaar", en die twee spreken elkaar tegen/);
  }
  assert.equal(variantVan(TEMPLATE_GEWOON), "cloudflare");
  assert.equal(variantVan(TEMPLATE_OPENBAAR), "cloudflare-openbaar");
});

test("templateBron: elke template uit zijn eigen levering, nooit de gewone als vervanger van de openbare", () => {
  const klant = { plugin: "K/stagetwo-plugin-tier2", template: "K/app-template-tier2", templateOpenbaar: "K/app-template-tier2-openbaar" };
  const zonder = { ...klant, templateOpenbaar: null };
  assert.deepEqual(templateBron({ template: TEMPLATE_GEWOON, env: {}, levering: klant }), { repo: "K/app-template-tier2" });
  assert.deepEqual(templateBron({ template: TEMPLATE_OPENBAAR, env: {}, levering: klant }), { repo: "K/app-template-tier2-openbaar" });
  assert.deepEqual(templateBron({ template: TEMPLATE_GEWOON, env: {}, levering: zonder }), { repo: "K/app-template-tier2" }, "tier 2 zoals altijd");
  const geen = templateBron({ template: TEMPLATE_OPENBAAR, env: {}, levering: zonder });
  assert.equal(geen.repo, undefined, "geen terugval op de gewone template");
  assert.equal(geen.fout, NIET_IN_LEVERING);
  assert.match(geen.fout, /niet in de levering/);
  assert.match(geen.fout, /owner van de organisatie op GitHub drie dingen/);
  assert.match(geen.fout, /Template repository/);
  assert.match(geen.fout, /stagetwo-levering toegang/);
  assert.match(geen.fout, /Stage Two zet de openbare template dan in de levering/);
  assert.match(geen.fout, /je kunt verder bouwen/);
  assert.doesNotMatch(geen.fout, /wacht|<organisatie>/);
  assert.match(templateBron({ template: "app-template-tier9", env: {}, levering: klant }).fout, /niet kent/);
  // De weekupdate wijst de template zelf aan; updaten controleert na het klonen of het de goede is.
  assert.deepEqual(templateBron({ template: TEMPLATE_OPENBAAR, env: { STACK_TEMPLATE_REPO: "/tmp/x" }, levering: zonder }), { repo: "/tmp/x" });
});

test("openbaarNietBereikbaar: wat er aan de hand is en wat de owner doet, zonder dat de bouwer hoeft te wachten", () => {
  const tekst = openbaarNietBereikbaar("Klant-BV/app-template-tier2-openbaar");
  assert.match(tekst, /staat in de levering van jullie organisatie \(Klant-BV\/app-template-tier2-openbaar\), maar is niet bereikbaar/);
  assert.match(tekst, /Je kunt gewoon verder bouwen/);
  assert.match(tekst, /Template repository/);
  assert.match(tekst, /stagetwo-levering/);
  assert.doesNotMatch(tekst, /installatie|\u2014/);
});
