# SPFx News

Nachbau des SharePoint-Webparts «News» mit **Veröffentlichung von/bis**, hub- und tenantweit und inklusive Unternehmensnews.
SPFx 1.24.2, React 18, Node 22, Build mit Heft.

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

Bis zum Datum in der Spalte `NewsWichtigBis` steht ein Beitrag zuoberst, vor den angehefteten, und ist rot markiert. Danach reiht er sich normal ein. Von/Bis, Zielgruppen und Filter gelten weiterhin, ausser der Altersfilter.
Bei direkt gelesenen Websites werden wichtige Meldungen immer gefunden. Bei den suchbasierten Quellen gilt das für alle Websites, aus denen gerade News geladen werden. Eine ältere wichtige Meldung aus einer sonst ruhigen Website kann fehlen.
Das Script legt die Spalte mit `-WithImportant` an.

## Quellen

| Quelle | Ermittlung |
|---|---|
| Gesamter Tenant, Empfohlen, Unternehmensnews, Hub, ausgewählte Hubs | Suche liefert die Kandidaten, Inhalte und Von/Bis kommen live aus der Website |
| Diese, ausgewählte, gefolgte Websites | direkt aus der Seitenbibliothek |

«Ausgewählte Websites» kommt ohne Suchindex aus. Jede Website hat dort einen eigenen Filter (Spalte und Werte, Titel, Autor, Alter).
Dieselbe Website darf mehrfach mit verschiedenen Filtern vorkommen, die Treffer werden zusammengeführt. Die Filter auf Seite 2 gelten zusätzlich für alle Quellen.

Neue Beiträge erscheinen bei den suchbasierten Quellen erst nach der Indexierung. Websites, die von der Suche ausgeschlossen sind, fehlen dort.
**Empfohlen für den aktuellen Benutzer:** Beiträge von Personen aus dem Arbeitsumfeld (Graph `/me/people`), aus den ersten 20 gefolgten Websites und aus Unternehmensnews, neueste zuerst.
Häufig besuchte Websites wertet das Original zusätzlich aus. Hier fehlen sie, weil Graph dafür `Sites.Read.All` verlangt. Ohne persönliche Merkmale erscheinen die neuesten News des Tenants.

Grenzen: 500 Suchtreffer bzw. 100 Websites. Multi-Geo wird nicht unterstützt.

## Kategorien

Kategoriespalte wählen (Auswahl, Mehrfachauswahl, verwaltete Metadaten oder Text), Standard `NewsKategorie`. Die Spalte muss in allen Websites denselben internen Namen haben.
Die Kategorie erscheint auf den Beiträgen. Optional filtern Besuchende per Klick. Das Script legt die Spalte mit `-Categories 'HR','IT'` an. Pro Kategorie lässt sich im Eigenschaftenbereich eine Farbe wählen.

## Aufrufe, Likes und Kommentare

Likes und Kommentare kommen direkt aus der Seitenbibliothek. Die Aufrufe stammen aus dem Suchindex (`ViewsLifeTime`), auch bei direkt gelesenen Websites. Sie hinken der Seitenstatistik hinterher. Ohne Wert erscheint nichts.

## Suche

«Alle anzeigen» durchsucht Titel, Beschreibung, Autor, Website und Kategorien, nicht aber den Seiteninhalt. Alle Wörter müssen vorkommen. Bei den suchbasierten Quellen grenzt der Suchindex vor, dort zählt der Wortanfang.

## Layouts

Wichtigste Meldung, Liste (auch kompakt), Nebeneinander, Hub-News, Karussell, Kacheln, Filmstreifen.

## Installation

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
