# SPFx News

Nachbau des SharePoint-Webparts «News» mit **Veröffentlichung von/bis**, hub- und tenantweit und inklusive Unternehmensnews.
SPFx 1.24.2, React 18, Node 22, Build mit Heft.

![Layout «Wichtigste Meldung» mit einer als wichtig markierten Störung, Kategorien und Zahlen](docs/screenshots/wichtigste-meldung.webp)

<sub>Alle Screenshots zeigen den echten Code mit erfundenen Beispieldaten. Schrift und Symbole können in SharePoint leicht abweichen.</sub>

## Von/Bis

| | Spalte (Standard) | Verhalten |
|---|---|---|
| Von | `PublishStartDate` (eingebaute SharePoint-Planung) | sichtbar ab diesem Zeitpunkt |
| Bis | `NewsBis` (eigene Datumsspalte) | ausgeblendet ab diesem Zeitpunkt; bei Spalten ohne Uhrzeit nach Ablauf des Tages |

- Leer heisst sofort bzw. unbegrenzt. Beide Spalten sind im Eigenschaftenbereich wählbar.
- Bearbeitende setzen das Bis in den Seitendetails und veröffentlichen die Seite erneut. Massgebend ist die veröffentlichte Version.
- Offene Seiten aktualisieren sich zum nächsten Von/Bis-Zeitpunkt selbst.
- Das Bis blendet nur in diesem Webpart aus. Seite, Suche, Original-Webpart und SharePoint-Startseite bleiben unverändert.
- Bei mehrsprachigen Websites gilt das frühere Bis von Original und Übersetzung. Zur Sicherheit auf beiden Seiten setzen.

## Wichtige Meldungen

Bis zum Datum in der Spalte `NewsWichtigBis` steht ein Beitrag zuoberst, vor den angehefteten, und ist rot markiert. Danach reiht er sich normal ein. Von/Bis, Zielgruppen und Filter gelten weiterhin, ausser den Zeitraum-Filtern.
Bei direkt gelesenen Websites werden wichtige Meldungen immer gefunden. Bei den suchbasierten Quellen gilt das für alle Websites, aus denen gerade News geladen werden. Eine ältere wichtige Meldung aus einer sonst ruhigen Website kann fehlen.
Das Script legt die Spalte mit `-WithImportant` an.

## Quellen

| Quelle | Ermittlung |
|---|---|
| Gesamter Tenant, Empfohlen, Unternehmensnews, Hub, ausgewählte Hubs | Suche liefert die Kandidaten, Inhalte und Von/Bis kommen live aus der Website |
| Diese, ausgewählte, gefolgte Websites | direkt aus der Seitenbibliothek |

«Ausgewählte Websites» kommt ohne Suchindex aus. Jede Website hat dort eigene [Filter](#filter).
Dieselbe Website darf mehrfach mit verschiedenen Filtern vorkommen, die Treffer werden zusammengeführt. Die Filter auf Seite 3 gelten zusätzlich für alle Quellen.

Neue Beiträge erscheinen bei den suchbasierten Quellen erst nach der Indexierung. Websites, die von der Suche ausgeschlossen sind, fehlen dort.
**Empfohlen für den aktuellen Benutzer:** Beiträge von Personen aus dem Arbeitsumfeld (Graph `/me/people`), aus den ersten 20 gefolgten Websites und aus Unternehmensnews, neueste zuerst.
Häufig besuchte Websites wertet das Original zusätzlich aus. Hier fehlen sie, weil Graph dafür `Sites.Read.All` verlangt. Ohne persönliche Merkmale erscheinen die neuesten News des Tenants.

Grenzen: 500 Suchtreffer bzw. 100 Websites. Multi-Geo wird nicht unterstützt.

## Filter

<img src="docs/screenshots/einstellungen-filter.webp" width="260" align="right" alt="Seite 3 der Einstellungen mit vier Filtern und der Verknüpfung">

Mit «Filter hinzufügen» lassen sich beliebig viele Filter kombinieren, für alle Quellen oder pro ausgewählte Website:

| Filter | Möglichkeiten |
|---|---|
| Titel enthält | Text |
| Kürzlich hinzugefügt | heute, letzte 7, 30, 90, 365 oder eigene Anzahl Tage |
| Kürzlich geändert | gleich |
| Erstellt von, Geändert von | Name oder E-Mail, oder aktueller Benutzer; «Erstellt von» beachtet auch die Autorenzeile |
| Seiteneigenschaft | Text, Auswahl, verwaltete Metadaten, Zahl, Ja/Nein und Datum |

**Bedingungen bei Seiteneigenschaften:** ist, ist nicht, enthält, mindestens/höchstens, ab/bis und mit, ist leer, ist nicht leer, Ja, Nein. Mehrere Werte mit Strichpunkt trennen. Beim Datum geht auch «heute».

**Verknüpfung:**

- **Automatisch:** gleiche Art mit ODER, verschiedene mit UND, wie im Original. Jede Spalte zählt als eigene Art. «Ist nicht» sowie Bereiche gelten immer mit UND.
- **Alle** (UND) oder **mindestens einer** (ODER)

Fehlt eine Spalte auf einer Website, gilt sie dort als leer. Unvollständige Filter werden ignoriert. Wichtige Meldungen sind von «kürzlich hinzugefügt» und «kürzlich geändert» ausgenommen.
Anders als im Original gelten Filter und Zielgruppen auch für angeheftete Beiträge.
Zur Auswahl stehen die Spalten der aktuellen Website, bei einzelnen Websites jene der angegebenen Website.

<br clear="right">

## Kategorien

Kategoriespalte wählen (Auswahl, Mehrfachauswahl, verwaltete Metadaten oder Text), Standard `NewsKategorie`. Die Spalte muss in allen Websites denselben internen Namen haben.
Die Kategorie erscheint auf den Beiträgen. Optional filtern Besuchende per Klick. Das Script legt die Spalte mit `-Categories 'HR','IT'` an. Pro Kategorie lässt sich im Eigenschaftenbereich eine Farbe wählen.

## Aufrufe, Likes und Kommentare

Likes und Kommentare kommen direkt aus der Seitenbibliothek. Die Aufrufe stammen aus dem Suchindex (`ViewsLifeTime`), auch bei direkt gelesenen Websites. Sie hinken der Seitenstatistik hinterher. Ohne Wert erscheint nichts.

## Suche

<img src="docs/screenshots/alle-anzeigen.webp" width="420" alt="Seitenpanel «Alle anzeigen» mit Suchfeld, Kategorieauswahl und Treffern zu «anmeldung»">

«Alle anzeigen» durchsucht Titel, Beschreibung, Autor, Website und Kategorien, nicht aber den Seiteninhalt. Alle Wörter müssen vorkommen. Bei den suchbasierten Quellen grenzt der Suchindex vor, dort zählt der Wortanfang.

## Layouts

Neben «Wichtigste Meldung» (oben) gibt es:

| | |
|---|---|
| **Nebeneinander**<br>![Nebeneinander](docs/screenshots/nebeneinander.webp) | **Hub-News**<br>![Hub-News](docs/screenshots/hub-news.webp) |
| **Kacheln**<br>![Kacheln](docs/screenshots/kacheln.webp) | **Karussell**<br>![Karussell](docs/screenshots/karussell.webp) |
| **Filmstreifen**<br>![Filmstreifen](docs/screenshots/filmstreifen.webp) | **Liste**<br>![Liste](docs/screenshots/liste.webp) |
| **Liste kompakt**<br>![Liste kompakt](docs/screenshots/liste-kompakt.webp) | **Dunkler Bereich**<br>![Wichtigste Meldung in einem dunklen Bereich](docs/screenshots/dunkler-bereich.webp) |

Farben folgen dem Design der Website bzw. des Bereichs. Der Kontrastmodus von Windows wird unterstützt.

## Einstellungen

Der Eigenschaftenbereich hat vier Seiten. Bei «Ausgewählte Websites» kommt pro Website eine eigene Gruppe mit Filtern dazu. Seite 3 ist unter [Filter](#filter) abgebildet.

| 1: Quelle, Layout, Anzeige | 1: mit ausgewählten Websites | 2: Von/Bis und Kategorien | 4: Beiträge anordnen |
|---|---|---|---|
| <img src="docs/screenshots/einstellungen-quelle.webp" width="220" alt="Seite 1 mit Newsquelle, Layout und Anzeigeoptionen"> | <img src="docs/screenshots/einstellungen-websites.webp" width="220" alt="Seite 1 mit zwei Websites, je mit URL und eigenen Filtern"> | <img src="docs/screenshots/einstellungen-veroeffentlichung.webp" width="220" alt="Seite 2 mit Spalten für Von, Bis und Wichtig sowie Kategoriefarben"> | <img src="docs/screenshots/einstellungen-anordnen.webp" width="220" alt="Seite 4 mit einem Beitrag, der an Position 2 angeheftet ist"> |

<sub>Felder und Texte stammen aus dem echten Code, der Rahmen von SharePoint ist nachgebildet.</sub>

## Installation

Das fertige Paket liegt unter [Releases](https://github.com/mozilla0/spfx-news/releases). Selbst bauen:

```bash
npm install
npm run build        # Tests, Build und sharepoint/solution/spfx-news.sppkg
```

```powershell
Add-PnPApp -Path ./sharepoint/solution/spfx-news.sppkg -Scope Tenant -Publish -Overwrite
./scripts/Add-NewsBisColumn.ps1 -AdminUrl https://<tenant>-admin.sharepoint.com -AllSites -ClientId <id> -Tenant <tenant>.onmicrosoft.com -CertificatePath ./app.pfx -WhatIf
```

Delegierte Graph-Berechtigungen, im SharePoint Admin Center unter «API-Zugriff» zu genehmigen:

- `User.Read` nur für die Zielgruppenadressierung
- `People.Read` nur für «Empfohlen für den aktuellen Benutzer»

Das Script braucht mit Zertifikat die SharePoint-Anwendungsberechtigung `Sites.FullControl.All`.

## Neue Version veröffentlichen

Version in `package.json` und `config/package-solution.json` erhöhen und auf `main` pushen. Die GitHub Action baut, testet und legt für jede neue Version ein Release mit dem Paket an.
