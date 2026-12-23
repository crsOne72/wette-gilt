# Wette gilt. – Live schalten

Wetten unter Freunden mit festen Vorlagen: anlegen, Freund per Link einladen, Fortschritte eintragen, abrechnen, Bilanz führen.
Noch ohne KI-Regelbau, ohne Auto-Sync und ohne Chat-Bot.

**Aufbau:** GitHub Pages liefert die App aus (kostenlos). Supabase speichert die Daten (kostenloser Plan reicht für den Test).

Ohne Supabase-Daten in `config.js` läuft die App automatisch im **Demo-Modus** (nur auf einem Gerät, „Marco“ ist gespielt). So kannst du sie vorab anschauen.

## Dateien

| Datei | Wofür |
|---|---|
| `index.html` | Seite und Aussehen |
| `app.js` | App-Logik |
| `templates.js` | Wett-Vorlagen und Einsatz-Vorschläge – hier neue Vorlagen ergänzen |
| `config.js` | Supabase-Zugangsdaten |
| `supabase/schema.sql` | Datenbank mit Sicherheitsregeln |
| `supabase/gruppen.sql` | Erweiterung für Gruppen-Challenges (nach `schema.sql` ausführen) |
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

## Gut zu wissen

- **Sicherheit:** Jeder sieht nur Wetten, an denen er beteiligt ist. Den Gewinner rechnet der Server aus den Einträgen aus. Niemand kann den Status direkt ändern.
- **Handicap:** Bei Duell-Vorlagen mit Handicap wird der Anteil am eigenen Schnitt gewertet. Beide Schnitte legt der Ersteller fest. Der Gegner sieht sie vor dem Annehmen.
- **Gruppen:** 3 bis 10 Personen treten per Link bei, wer angelegt hat, startet. Beim Handicap gibt jeder seinen Schnitt selbst an, alle sehen ihn vor dem Start. Den Einsatz löst der Letzte ein oder alle außer dem Sieger. Abrechnen geht ab dem zweiten Tag nach dem Ende, damit alle nachtragen können.
- **Konto ohne E-Mail:** Wer Browserdaten löscht, verliert den Zugang. Für einen Test ist das in Ordnung.
- **Kein Geld:** Einsätze werden nur notiert und privat eingelöst. So bleibt die App außerhalb des Glücksspielrechts. Keine Rechtsberatung.
- **Vor dem öffentlichen Start:** `rechtliches.html` ausfüllen und prüfen lassen.
- **Kostenloser Supabase-Plan:** Projekte ohne Aktivität werden nach einer Weile pausiert und lassen sich im Dashboard wieder starten.

## Nächste Ausbaustufen
1. KI-Regelbau aus einem freien Spruch (Claude-API über eine Supabase Edge Function, damit der API-Schlüssel geheim bleibt).
2. Auto-Sync mit Strava (OAuth) und Foto-Belege (Supabase Storage).
3. Zuschauer-Tipps.
4. Chat-Bot für WhatsApp oder Telegram.
