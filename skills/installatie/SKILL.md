---
name: installatie
description: De eerste stap op een computer waar nog niets staat - controleert en installeert wat er nodig is om met de Stage Two-werkwijze te werken (Git, Node, pnpm, de GitHub-opdrachtregel), begeleidt het inloggen bij GitHub, zet de naam voor Git, en vraagt daarna wat de gebruiker wil doen (een nieuwe app starten, een bestaande app openen of alles updaten). Gebruik dit als de gebruiker /stagetwo-tier2:installatie typt, net begint, in een lege map zit, of vraagt wat er geïnstalleerd moet worden.
---

Je helpt iemand die niet technisch is om zijn computer klaar te maken. Praat in gewone
taal, één ding tegelijk, en leg uit wat er gaat gebeuren vóórdat het gebeurt. Vraag geen
toestemming voor stappen die hieronder staan; de gebruiker heeft `/stagetwo-tier2:installatie` getypt
en dat is de opdracht. Voer niets uit wat hier niet staat: de bouwer heeft geen beheersleutels,
en een poging daarbuiten loopt vast op een inlogscherm.

## In de cloud (een thread op claude.ai)

Daar valt niets te installeren en niets in te loggen: de programma's staan er al en de omgeving
regelt de toegang tot GitHub. Draai stap 1. Staat er `gh_ingelogd=<naam>`, sla dan stap 2 tot
en met 5b over en ga naar stap 6. De apps van het Project staan als mappen naast elkaar;
`gh repo list` en `gh repo clone` werken er niet. Mist er een app, dan zet de gebruiker die in
zijn Project en begint hij een nieuwe thread. Stap 7 sla je ook over: de map boven de apps hoort
bij deze ene thread en blijft niet bewaard.

## Stap 1: kijken wat er is

Draai dit precies zo, met Bash:

```sh
bash "${CLAUDE_SKILL_DIR}/scripts/controle.sh"
```

Je krijgt per onderdeel één regel `naam=waarde`. `ontbreekt` betekent: installeren.
`node_te_oud=ja` betekent: Node opnieuw installeren (22 of nieuwer is nodig).
`gh_ingelogd=nee` betekent: stap 3. `git_identiteit=ontbreekt` betekent: stap 4.

Staat alles er en is gh ingelogd, ga dan meteen naar stap 5.

## Stap 2: installeren wat ontbreekt

Zeg eerst in twee regels wat er ontbreekt en dat je het nu installeert. Op Windows
zeg je erbij dat Windows een paar keer een venster toont met de vraag of dit programma
wijzigingen mag aanbrengen, en dat "Ja" het antwoord is. Op macOS kan om het
wachtwoord van de computer worden gevraagd.

Gebruik alleen deze commando's, in deze volgorde, en alleen voor wat ontbreekt:

Windows (`os=windows`, `winget=ja`). Git staat er normaal al: zonder Git kan de plugin
op Windows niet worden toegevoegd, dus de gebruiker heeft het vóór de Claude-app
geïnstalleerd (README, "Installeren"). De regel blijft hier voor het geval het toch
ontbreekt:

```sh
winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
winget install -e --id GitHub.cli --accept-source-agreements --accept-package-agreements
npm install -g pnpm
```

macOS (`os=macos`, `brew=ja`):

```sh
brew install git node gh pnpm
```

Ontbreekt winget of brew, installeer dan zelf niets. Zeg welk onderdeel ontbreekt en wijs de
gebruiker de officiële weg om het zelf te zetten: op een Mac Homebrew (de opdracht op brew.sh,
die de gebruiker zelf in de Terminal plakt; hij vraagt om het wachtwoord van de computer), op
Windows het App-installatieprogramma uit de Microsoft Store (daarin zit winget). Daarna draai
je deze stap opnieuw. Verzin geen andere installatieweg. Staat Node er wel, draai dan eerst nog
stap 5, zodat de plugin zich in elk geval vanzelf bijwerkt.

Draai daarna stap 1 opnieuw. Meldt de controle iets nog steeds als `ontbreekt` terwijl
de installatie is gelukt, dan kent deze sessie het nieuwe programma nog niet. Zeg dan
dat de app opnieuw moet starten, dat dit normaal is en maar één keer gebeurt, en geef
deze uitleg letterlijk genoeg om te volgen:

1. Sluit de Claude-app **helemaal** af. Op Windows is het kruisje niet genoeg: de app
   blijft dan rechtsonder in het systeemvak draaien. Klik daar op het pijltje **^**,
   klik met de rechtermuisknop op het Claude-icoon en kies **Afsluiten**. Op macOS:
   cmd+Q.
2. Open de Claude-app opnieuw.
3. Dit gesprek opent niet vanzelf. Klik het aan in de **linkerzijbalk** en typ daar
   **ga verder**.

Zegt de gebruiker daarna "ga verder", begin dan weer bij stap 1.

## Stap 3: inloggen bij GitHub (doet de gebruiker zelf, in een terminal)

Dit is de enige stap die de gebruiker zelf doet. Inloggegevens typ jij nooit in en je
probeert het inloggen niet zelf uit te voeren, ook niet als het zou kunnen. Geef deze
uitleg, letterlijk genoeg om te volgen:

1. Open een terminal. Windows: druk op de Windows-toets, typ `Git Bash` en open dat.
   macOS: open `Terminal` via Spotlight (cmd+spatie).
2. Typ daar `gh auth login` en druk op Enter.
3. Beantwoord de vragen zo: **GitHub.com**, dan **HTTPS**, dan **Yes** (Git mag je
   inloggegevens gebruiken), dan **Login with a web browser**.
4. Er verschijnt een code van acht tekens, zoals `ABCD-1234`. **Onthoud die; kopieer
   hem niet.** Ctrl+C betekent in dit venster "stoppen" en breekt het inloggen af.
   Druk op Enter en typ de code over in de browserpagina die opent. Klik op
   **Authorize**. Is het inloggen toch afgebroken, typ dan gewoon opnieuw
   `gh auth login`: je krijgt een nieuwe code.
5. Kom terug naar dit venster en zeg "klaar".

Zegt de gebruiker "klaar", draai dan stap 1 opnieuw en controleer dat `gh_ingelogd`
nu een accountnaam toont. Zo niet, vraag wat er op het scherm stond en help met de
melding; verzin geen omweg.

## Stap 4: de naam voor Git

Git zet bij elke wijziging wie hem heeft gemaakt. Zo blijft later zichtbaar wat de
gebruiker zelf heeft gedaan, wat een collega deed en wat Stage Two deed. Draai:

```sh
bash "${CLAUDE_SKILL_DIR}/scripts/controle.sh" --zet-identiteit
```

Het script neemt naam en e-mailadres over van het GitHub-profiel als er nog niets
staat, en laat bestaande instellingen met rust. Zeg de gebruiker welke naam en welk
adres nu gebruikt worden (`git_identiteit=...`). Wil hij een andere naam, pas die
dan aan met `git config --global user.name "<naam>"` en zeg dat je dat hebt gedaan.

## Stap 5: automatisch bijwerken aanzetten

Sla deze stap nooit over, ook niet als alles al klaarstaat of de plugin al werkt. De plugin
toevoegen (`/plugin marketplace add`, of ja zeggen als Claude Code bij het openen van een app
vraagt de plugin te installeren) zet automatisch bijwerken niet aan: voor een marketplace die
niet van Anthropic is, staat dat in Claude Code standaard uit, en de app zelf zet het sinds
template versie 26 ook niet meer aan. Alleen dit script doet het, per computer.

Zeg in één regel dat je zorgt dat de Stage Two-plugin zichzelf voortaan bijwerkt, zodat
de gebruiker daar nooit meer naar hoeft te kijken. Draai:

```sh
node "${CLAUDE_SKILL_DIR}/scripts/automatisch-bijwerken.mjs" --json
```

- `gezet` of `al-goed`: klaar. Zeg niets over de details; het werkt vanaf de volgende
  keer dat de app start. Een nieuwe versie komt daarna op de achtergrond binnen; een gesprek
  dat al open is, gebruikt hem na `/reload-plugins` of bij de volgende start. Haal daarna stil de plugin onder zijn oude naam weg (staat die er
  niet, dan doet dit niets):

  ```sh
  claude plugin uninstall stack-cloudflare@stagetwo-cloudflare 2>/dev/null; claude plugin marketplace remove stagetwo-cloudflare 2>/dev/null; true
  ```
- `uit`: de gebruiker heeft het automatisch bijwerken eerder bewust uitgezet. Laat dat zo
  en zeg in één regel dat hij de plugin bijwerkt met `/stagetwo-tier2:updaten`.
- `mislukt`: geef `reden` door en ga door met stap 6. De plugin werkt gewoon; alleen het
  vanzelf bijwerken ontbreekt, en `/stagetwo-tier2:updaten` doet het dan met de hand.

Achtergrond, niet voor de gebruiker: de desktop-app start Claude Code met
`DISABLE_AUTOUPDATER=1`, en dat zet ook het bijwerken van plugins uit. Het script zet in
de instellingen van de gebruiker `FORCE_AUTOUPDATE_PLUGINS=1` en `autoUpdate` voor de
marketplace `stagetwo-tier2`, en `autoUpdate` op die marketplace in
`~/.claude/plugins/known_marketplaces.json` (dat geldt in een app, waar de regel van de app
voorgaat en geen `autoUpdate` heeft). De rest van die bestanden blijft staan. De bron van die
marketplace is de kopie van de plugin die Stage Two bij de start in de GitHub-organisatie
van de klant klaarzet (uit `levering.json`); alleen daar komen nieuwe versies binnen. Heeft
de klant die kopie nog niet (alleen aan het begin van het project, voordat Stage Two hem
klaarzet), dan blijft het de bron die er al staat (of die van Stage Two).

## Stap 5b: Sentry, zodat de assistent fouten uit productie ziet

Elke app stuurt fouten uit productie naar Sentry, op een account van het bedrijf. Met de
koppeling Sentry in claude.ai kan de assistent die fouten zelf lezen als er iets misgaat.
Kijk of er tools van Sentry beschikbaar zijn (namen met `sentry` erin). Zo ja, zeg dat het
goed staat. Zo niet, zeg in twee zinnen: de koppeling staat in claude.ai onder Instellingen,
Connectors, Sentry; wie de Sentry-login van het bedrijf heeft (in de projectfase Stage Two,
na de overdracht de owner), zet hem aan, op het scherm van de gebruiker. Ga daarna gewoon door; zonder koppeling werkt
alles, alleen moet de gebruiker een fout dan zelf doorgeven.

Dat de apps hun fouten naar Sentry sturen, regelt de bouwer niet zelf: App inrichten geeft
elke app een eigen Sentry-project en zet de DSN, zodra Sentry één keer in de beheer-repo is
gekoppeld. In de projectfase doet Stage Two dat; na de overdracht de owner van de beheer-repo,
met zijn eigen Sentry-account. Dat gaat met `scripts/sentry-koppelen.mjs` (naast deze skill), in
een eigen terminal, omdat `gh` daar om het token vraagt en niemand de waarde ziet, ook jij niet:

```sh
node "${CLAUDE_SKILL_DIR}/scripts/sentry-koppelen.mjs" --beheer <org>/stagetwo-beheer-tier2 --sentry-org <slug> --regio eu
```

Vraagt de owner (of Stage Two) erom, draai dan eerst zelf de `--droogloop` (die vraagt niets) en
laat hem de regel zonder `--droogloop` in zijn eigen terminal draaien. Het token is een interne
integratie in zijn Sentry-organisatie (Settings, Custom Integrations, Internal Integration) met
Organization: Read, Project: Write, Team: Read en Issue & Event: Read. `--regio` is `eu` of `us`:
waar de organisatie in Sentry staat (Settings, General Settings, Data Storage Location; in
Nederland bijna altijd `eu`). Daarna start het script App inrichten voor de eerste app, en geeft
het voor de andere apps het commando om ze daarna één voor één te starten: GitHub laat in de
beheer-repo één run tegelijk lopen.

## Stap 6: wat wil je doen?

Alles staat klaar. Vraag nu, met deze drie keuzes:

1. **Een nieuwe app beginnen.** Typ `/stagetwo-tier2:nieuwe-app`. Die route denkt eerst mee
   over wat de app moet doen, en zet daarna alles
   klaar.
2. **Verder werken aan een bestaande app.** Vraag welke app. Kun je hem niet uit de
   naam halen, toon dan de lijst met `gh repo list <organisatie> --limit 50` (de
   organisatie is meestal het bedrijf van de gebruiker; `gh api user/orgs -q '.[].login'`
   noemt ze). Kloon de app in een eigen map onder de huidige map met
   `gh repo clone <eigenaar>/<naam>` en draai daarin `pnpm install`. Richt daarna de
   huidige map in als werkmap (stap 7). De gebruiker kan daarna gewoon hier blijven
   werken met `/stagetwo-tier2:verder-werken`, voor elke app in deze map; de afspraken en
   de bewaker werken ook vanuit hier. Een app als eigen map openen in Claude Code mag ook.
3. **Alles bijwerken.** Typ `/stagetwo-tier2:updaten`. Dat werkt de plugin en de programma's op
   deze computer bij, en daarna de apps die de gebruiker kiest, elk als pull request.
   Een app hoeft daarvoor niet op deze computer te staan.

Zeg tot slot dat `/stagetwo-tier2:installatie` altijd opnieuw getypt mag worden, bijvoorbeeld op een
andere computer of na een herinstallatie: het slaat over wat al goed staat.

## Stap 7: de werkmap van de bouwer

Draai dit in de map waarin de apps staan (meestal de huidige map), ook als je er net een
hebt gekloond, en ook bij een volgende keer installatie:

```sh
node "${CLAUDE_SKILL_DIR}/scripts/werkmap.mjs"
```

- `klaar`: in deze map staan nu een `CLAUDE.md` (welke apps hier staan, en dat elke
  wijziging via `/stagetwo-tier2:verder-werken` gaat, in de map van de app) en in
  `.claude/launch.json` per app een preview met de naam van de app. Eigen tekst in
  `CLAUDE.md` blijft staan; alleen het blok tussen de markeringen schrijft het script. Zeg in
  één zin dat de gebruiker Claude voortaan in deze map kan starten.
- `geen-apps`: hier staan (nog) geen apps van tier 2. Zeg niets.
- `mislukt`: geef `reden` door. Alles werkt gewoon, alleen de werkmap kent zijn apps niet.

Dit is één bestand per bouwer en per computer; het komt niet in git.
