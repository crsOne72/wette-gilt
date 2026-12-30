# Wette gilt. – Live schalten

Wetten unter Freunden mit festen Vorlagen: anlegen, Freund per Link einladen, Fortschritte eintragen, abrechnen, Bilanz führen.
Dazu frei gebaute Challenges: Ein Satz genügt, die KI baut Ablauf, Eingabe, Wertung und Regeln (Schritt 8).
Noch ohne Auto-Sync und ohne Chat-Bot.

**Aufbau:** GitHub Pages liefert die App aus (kostenlos). Supabase speichert die Daten (kostenloser Plan reicht für den Test).

Ohne Supabase-Daten in `config.js` läuft die App automatisch im **Demo-Modus** (nur auf einem Gerät, „Marco“ ist gespielt). So kannst du sie vorab anschauen.

## Dateien

| Datei | Wofür |
|---|---|
| `index.html` | Seite und Aussehen |
| `design.css`, `fonts/` | Design „Handschlag“ (liegt über dem alten Stil in `index.html`) und die Schriften dazu |
| `figuren.js` | Gezeichnete Figuren zum Einsatz |
| `app.js` | App-Logik |
| `templates.js` | Wett-Vorlagen und Einsatz-Vorschläge – hier neue Vorlagen ergänzen |
| `config.js` | Supabase-Zugangsdaten |
| `supabase/schema.sql` | Datenbank mit Sicherheitsregeln |
| `supabase/gruppen.sql` | Erweiterung für Gruppen-Challenges (nach `schema.sql` ausführen) |
| `ki.js`, `ki.css` | Oberfläche der frei gebauten Challenges |
| `engine.js` | Rechenwerk: prüft Baupläne und Einträge, rechnet die Wertung aus. Läuft in der App und im KI-Dienst |
| `beispiele.js` | Sechs fertige Baupläne, die auch ohne KI funktionieren |
| `supabase/ki.sql` | Erweiterung für frei gebaute Challenges (nach `gruppen.sql` ausführen) |
| `supabase/archiv.sql` | Erweiterung zum Archivieren und Löschen (nach `ki.sql` ausführen) |
| `supabase/functions/ki/index.ts` | Der KI-Dienst zum Einfügen in Supabase. Wird erzeugt, nicht von Hand ändern |
| `supabase/ki/` | Quellen des Dienstes: `dienst.js` und die Anleitung für die KI in `bauanleitung.js` |
| `rechtliches.html` | Vorlage für Impressum und Datenschutz |
| `manifest.webmanifest`, `icon.svg` | Damit man die App auf den Home-Bildschirm legen kann |

## Schritt für Schritt (ca. 20 Minuten)

### 1. Supabase-Projekt anlegen
1. Auf [supabase.com](https://supabase.com) ein Konto anlegen und **New project** wählen.
2. Region **Central EU (Frankfurt)** wählen. Ein Datenbank-Passwort vergeben und notieren.

### 2. Datenbank einrichten
1. Im Projekt links **SQL Editor** öffnen und **New query** wählen.
2. Den kompletten Inhalt von `supabase/schema.sql` einfügen und **Run** klicken. Es sollte „Success“ erscheinen.
3. Danach genauso den Inhalt von `supabase/gruppen.sql` ausführen. Das geht auch bei einer Datenbank, in der schon Wetten laufen. `schema.sql` danach nicht noch einmal ausführen.

### 3. Anmeldung ohne E-Mail einschalten
**Authentication → Sign In / Providers → Allow anonymous sign-ins** einschalten und speichern.
Deine Freunde geben dann nur ihren Namen ein. Ihr Konto bleibt im jeweiligen Browser gespeichert.

### 4. Zugangsdaten eintragen
1. **Project Settings → API** öffnen (bzw. **Data API / API Keys**).
2. **Project URL** und den **anon public** Schlüssel kopieren.
3. Beides in `config.js` eintragen. Der anon-Schlüssel darf öffentlich sein, die Daten schützen die Sicherheitsregeln aus Schritt 2.

### 5. Auf GitHub Pages veröffentlichen
1. Auf GitHub ein neues Repository anlegen, z. B. `wette-gilt`.
2. Alle Dateien dieses Ordners hochladen, inklusive des Ordners `supabase` und der leeren Datei `.nojekyll`.
3. **Settings → Pages → Source: Deploy from a branch**, Branch `main`, Ordner `/ (root)` wählen und speichern.
4. Nach ein bis zwei Minuten läuft die App unter `https://DEIN-NAME.github.io/wette-gilt/`.
5. In Supabase unter **Authentication → URL Configuration** die **Site URL** auf genau diese Adresse setzen.

### 6. Optional: Anmeldung per E-Mail-Link
Nur nötig, wenn jemand die App auf mehreren Geräten nutzen will. Der eingebaute E-Mail-Versand von Supabase schickt nur an Mitglieder deines Supabase-Teams. Deshalb vorher einen eigenen Versand einrichten:
1. Bei einem E-Mail-Dienst wie Brevo oder Resend ein Konto anlegen und die Absender-Domain bestätigen.
2. In Supabase unter **Authentication → Emails → SMTP Settings** die Zugangsdaten eintragen.
3. Unter **Authentication → URL Configuration → Redirect URLs** die App-Adresse eintragen.
4. In `config.js` `emailLogin: true` setzen.

### 7. Testen
1. Die App öffnen, Namen eingeben und eine Wette aus einer Vorlage anlegen.
2. Den Einladungslink per WhatsApp an einen Freund schicken. Er gibt seinen Namen ein und tippt „Wette gilt!“.
3. Beide tragen Fortschritte ein. Nach dem Enddatum kann einer von euch abrechnen. Bei einer Ziel-Wette geht das auch sofort, wenn das Ziel erreicht ist.

### 8. Frei gebaute Challenges einschalten
Die App läuft auch ohne diesen Schritt, dann fehlt nur dieser Bereich. Bitte die Reihenfolge einhalten. Am besten kopierst du die Dateien auf GitHub mit dem Knopf **Copy raw file** und schaltest die automatische Übersetzung des Browsers vorher aus.
1. **Datenbank:** Im **SQL Editor** den Inhalt von `supabase/ki.sql` einfügen und **Run** klicken. `schema.sql` und `gruppen.sql` danach nicht noch einmal ausführen.
2. **Dienst:** **Edge Functions → Deploy a new function → Via Editor** wählen. Als Namen genau `ki` eintragen, den Beispielcode durch den Inhalt von `supabase/functions/ki/index.ts` ersetzen und veröffentlichen.
3. **Verify JWT** in den Einstellungen dieser Funktion ausschalten. Der Dienst prüft die Anmeldung selbst. Ab jetzt erscheinen unter „Neue Wette“ die sechs fertigen Challenges.
4. **KI:** Bei [OpenAI](https://platform.openai.com/api-keys) einen Schlüssel anlegen, Guthaben aufladen und dort ein monatliches Limit setzen. In Supabase unter **Edge Functions → Secrets** als `OPENAI_API_KEY` speichern. Den Schlüssel nie in `config.js`, in GitHub oder in einen Chat schreiben.

Optional sind die Secrets `OPENAI_MODEL` (Standard `gpt-6.1-terra`) und `KI_TAGESLIMIT` (Standard 200 KI-Anfragen aller Nutzer in 24 Stunden). Pro Person sind es höchstens 10 neue Challenges und 40 Chat-Nachrichten in 24 Stunden.

Wer `engine.js`, `dienst.js` oder `bauanleitung.js` ändert, führt danach `node supabase/ki/zusammenbauen.mjs` aus und fügt die neue `index.ts` in Supabase ein.

### 9. Archivieren und Löschen einschalten
Im **SQL Editor** den Inhalt von `supabase/archiv.sql` einfügen und **Run** klicken. Das löscht nichts und schadet auch beim zweiten Mal nicht. Nach dem nächsten Öffnen der App räumt die Frist von 90 Tagen alte Wetten auf. Danach erscheinen bei abgeschlossenen Wetten die Knöpfe „Archivieren“ und „Löschen“. Ohne diesen Schritt läuft die App wie bisher.

## Gut zu wissen

- **Sicherheit:** Jeder sieht nur Wetten, an denen er beteiligt ist. Den Gewinner rechnet der Server aus den Einträgen aus. Niemand kann den Status direkt ändern.
- **Handicap:** Bei Duell-Vorlagen mit Handicap wird der Anteil am eigenen Schnitt gewertet. Beide Schnitte legt der Ersteller fest. Der Gegner sieht sie vor dem Annehmen.
- **Gruppen:** 3 bis 10 Personen treten per Link bei, wer angelegt hat, startet. Beim Handicap gibt jeder seinen Schnitt selbst an, alle sehen ihn vor dem Start. Den Einsatz löst der Letzte ein oder alle außer dem Sieger. Abrechnen geht ab dem zweiten Tag nach dem Ende, damit alle nachtragen können.
- **Frei gebaute Challenges:** Die KI schreibt keinen Programmcode, sondern einen Bauplan, den der Dienst prüft. Bis zum Start können alle im Chat Änderungen vorschlagen. Sie gelten erst, wenn alle zustimmen. Fotos speichert die App nicht, sie gehören in eure Chatgruppe. Bei mehreren Siegern steht der Einsatz nicht in der Bilanz.
- **Archiv und Löschen:** Beides gilt nur für die Person, die es tut, und erst nach dem Abrechnen. Archivierte Wetten zählen weiter in der Bilanz, gelöschte nicht. Löschen geht erst, wenn der eigene Einsatz eingelöst ist. 90 Tage nach dem Ende kommen abgerechnete Wetten von selbst ins Archiv, sobald jemand die App öffnet. Bei späterem Abrechnen zählt die Frist ab dann. Haben alle archiviert oder gelöscht, bleibt nur der Endstand gespeichert. Haben alle gelöscht, ist die Wette ganz weg. Bei frei gebauten Challenges bleiben im Archiv auch die gezählten Werte, weil die App daraus Endstand und Nebenpreise rechnet.
- **Konto ohne E-Mail:** Wer Browserdaten löscht, verliert den Zugang. Für einen Test ist das in Ordnung.
- **Kein Geld:** Einsätze werden nur notiert und privat eingelöst. So bleibt die App außerhalb des Glücksspielrechts. Keine Rechtsberatung.
- **Vor dem öffentlichen Start:** `rechtliches.html` ausfüllen und prüfen lassen.
- **Kostenloser Supabase-Plan:** Projekte ohne Aktivität werden nach einer Weile pausiert und lassen sich im Dashboard wieder starten.

## Nächste Ausbaustufen
1. Auto-Sync mit Strava (OAuth) und Foto-Belege (Supabase Storage).
2. Zuschauer-Tipps.
3. Chat-Bot für WhatsApp oder Telegram.
