// Vorlagen für Wetten. Jede Vorlage hat schon faire Regeln.
// Neue Vorlagen einfach unten anhängen.
// mode: 'duell' = wer am Ende mehr hat · 'solo' = schafft eine Person das Ziel?
// handicap: true = Ausgleich über den eigenen Schnitt möglich
window.WG_TEMPLATES = [
  { id: 'km-duell', cat: 'Sport', title: 'Wer läuft mehr Kilometer?', mode: 'duell', unit: 'km', days: 30, handicap: true,
    proof: 'Screenshot aus Strava oder Garmin', stake: '1 Abendessen',
    rules: ['Nur Laufen zählt, kein Rad', 'Laufband zählt', 'Jeder trägt seine Läufe selbst ein'] },
  { id: 'hm-duell', cat: 'Sport', title: 'Wer fährt mehr Höhenmeter?', mode: 'duell', unit: 'Höhenmeter', days: 30, handicap: true,
    proof: 'Screenshot aus Strava oder Garmin', stake: 'Kaffee und Kuchen',
    rules: ['Rennrad, Gravel und MTB zählen', 'E-Bike zählt nicht'] },
  { id: 'liegestuetz', cat: 'Sport', title: 'Wer schafft mehr Liegestütze?', mode: 'duell', unit: 'Liegestütze', days: 14, handicap: true,
    proof: 'Ehrenwort', stake: '1 Kasten Bier',
    rules: ['Nur saubere Wiederholungen: Brust fast am Boden, Arme ganz durchgestreckt', 'Sätze über den Tag verteilt sind erlaubt'] },
  { id: 'schritte', cat: 'Alltag', title: 'Wer geht mehr Schritte?', mode: 'duell', unit: 'Schritte', days: 7, handicap: true,
    proof: 'Screenshot der Schrittzähler-App', stake: 'Pizza für alle',
    rules: ['Gezählt wird der Tageswert aus der Handy- oder Uhr-App', 'Einmal am Tag eintragen'] },
  { id: 'vokabeln', cat: 'Lernen', title: 'Wer lernt mehr Vokabeln?', mode: 'duell', unit: 'Vokabeln', days: 28, handicap: false,
    proof: 'Gegenseitiger Abschlusstest', stake: '1 Abendessen',
    rules: ['Gezählt wird nur, was im Abschlusstest am Ende sitzt', 'Jeder wählt seine Sprache selbst'] },
  { id: 'buecher', cat: 'Lernen', title: 'Bücher bis zum Stichtag', mode: 'solo', unit: 'Bücher', target: 3, days: 60,
    proof: 'Foto der letzten Seite', stake: '1 Kasten Bier',
    rules: ['Mindestens 150 Seiten pro Buch', 'Hörbücher zählen nicht'] },
  { id: 'handyfrei', cat: 'Alltag', title: 'Handyfreie Abende', mode: 'solo', unit: 'Abende', target: 20, days: 30,
    proof: 'Screenshot der Bildschirmzeit', stake: 'Einen Tag das Trikot des Gewinners tragen',
    rules: ['Ab 21 Uhr kein Social Media', 'Telefonieren und Nachrichten an die Familie sind erlaubt'] },
  { id: 'kochen', cat: 'Alltag', title: 'Neue Rezepte kochen', mode: 'solo', unit: 'Rezepte', target: 8, days: 30,
    proof: 'Foto vom Teller', stake: 'Der Verlierer kocht für beide',
    rules: ['Jedes Rezept zum ersten Mal', 'Fertiggerichte zählen nicht'] }
];

window.WG_STAKES = ['1 Kasten Bier', 'Pizza für alle', '1 Abendessen', 'Einen Tag das Trikot des Gewinners tragen', 'Eine Woche die Playlist des Gewinners hören'];
