// Frei gebaute Challenges: Satz -> Bauplan -> Einladung -> Regel-Chat -> Eintragen -> Ergebnis.
// Gerechnet wird mit engine.js. Bauen, Prüfen und Abrechnen macht der Dienst in supabase/functions/ki.
window.WGKi = function (ctx) {
'use strict';
const { $, esc, api, me, app, toast, sheet, closeSheet, route, chrome, when, inviteLink, people, ymd, addDays, pd } = ctx;
// Mit einer alten app.js im Browser-Speicher fehlen diese beiden noch
const zurueck = ctx.zurueck || (() => '<a class="back" href="#/">‹ Alle Wetten</a>'), ablageKnoepfe = ctx.ablageKnoepfe || (() => '');
const E = window.WGEngine;
const F = window.WGFiguren || { svg: () => '' };
const de = x => (Math.round(x * 100) / 100).toLocaleString('de-DE');
const p2 = n => String(n).padStart(2, '0');
const zeit = s => { const v = s < 0 ? '−' : ''; s = Math.round(Math.abs(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return v + (h ? h + ':' + p2(m) : m) + ':' + p2(s % 60); };
const uhr = m => { m = Math.round(m); return p2(Math.floor(m / 60)) + ':' + p2(m % 60); };
const form = (x, format, einheit) => x == null ? '–' : (format === 'zeit' ? zeit(x) : format === 'uhrzeit' ? uhr(x) + ' Uhr' : de(x)) + (einheit ? ' ' + einheit : '');
const feldText = (f, v) => v == null || v === '' ? null : f.typ === 'janein' ? (v ? 'Ja' : 'Nein') : f.typ === 'zeit' ? zeit(v) : f.typ === 'uhrzeit' ? uhr(v) + ' Uhr' : f.typ === 'foto' ? 'Foto in der Gruppe' : f.typ === 'skala' ? `${v} von ${f.bis}` : typeof v === 'number' ? de(v) + (f.einheit ? ' ' + f.einheit : '') : v;

const TAKT = { einmalig: 'einmal', taeglich: 'pro Tag', woechentlich: 'pro Woche', frei: 'jederzeit, beliebig oft' };
const NACHWEIS = { keiner: 'Nicht nötig', quelle: 'Offizielle Quelle', ehrenwort: 'Ehrenwort', foto: 'Foto', screenshot: 'Screenshot', zeuge: 'Zeuge' };
const TYPTEXT = { zahl: 'Zahl', zeit: 'Zeit', uhrzeit: 'Uhrzeit', janein: 'Ja oder Nein', auswahl: 'Auswahl', skala: 'Punkte', text: 'Text', foto: 'Foto' };
const AGGTEXT = { summe: 'alles zusammengezählt', maximum: 'der höchste Einzelwert', minimum: 'der niedrigste Einzelwert', schnitt: 'der Durchschnitt', letzter: 'der letzte Wert', anzahl: 'wie oft es geklappt hat', serie: 'die längste Serie', durchhalten: 'vom Start bis zum ersten Patzer', veraenderung: 'Unterschied zwischen erstem und letztem Eintrag' };
const taktText = p => p.ablauf === 'bewerten' ? { reihum: `reihum, jede Person ist einmal dran (${p.bewertung.rolle})`, gemeinsam: 'ein gemeinsamer Termin für alle', jederzeit: 'jede Person bewertet jede andere einmal' }[p.bewertung.modus] : p.ablauf === 'spiele' ? 'ein Ergebnis pro Partie' : p.takt === 'frei' ? TAKT.frei : p.takt === 'einmalig' ? (p.max_pro_takt > 1 ? `bis zu ${p.max_pro_takt}-mal` : 'einmal') : `${p.max_pro_takt == null ? 'beliebig oft' : p.max_pro_takt === 1 ? 'einmal' : `bis zu ${p.max_pro_takt}-mal`} ${TAKT[p.takt]}`;
const zielText = p => p.ziel && `${form(p.ziel.wert, p.wertung.format, p.wertung.einheit)}: ${{ erster: 'Wer es zuerst schafft, gewinnt sofort', jeder: 'Alle, die es schaffen, gewinnen', gemeinsam: 'Alle zusammen' }[p.ziel.art]}`;
function beispielrechnung(p) {
  if (p.ablauf === 'spiele') { const s = p.wertung.spielpunkte; return `Sieg ${de(s.sieg)}, ${s.unentschieden == null ? '' : `Unentschieden ${de(s.unentschieden)}, `}Niederlage ${de(s.niederlage)} Punkte`; }
  const w = Object.fromEntries(p.felder.filter(f => E.RECHENBAR.includes(f.typ)).map(f => [f.id, mitte(f)])), t = Object.entries(w).map(([k, v]) => { const f = p.felder.find(x => x.id === k); return `${f.name.replace(/[?:]$/, '')}: ${feldText(f, v)}`; }).join(', ');
  const v = E.wert(p.wertung.formel, p.ablauf === 'tippen' ? E.tippEnv(p, w, w) : E.umgebung(p, w));
  if (['serie', 'durchhalten', 'anzahl'].includes(p.wertung.aggregat)) return `${t} → ${v > 0 ? 'geschafft' : 'nicht geschafft'}`;
  return p.ablauf === 'tippen' ? `Perfekter Tipp = ${form(v, p.wertung.format, p.wertung.einheit)}` : `${t} → ${form(v, p.wertung.format, p.wertung.einheit)}`;
}
const rund = (f, x) => f.typ !== 'zahl' || f.ganz ? Math.round(x) : Math.round(x * 10) / 10;
const mitte = f => f.typ === 'janein' ? 1 : f.typ === 'auswahl' ? f.optionen[0] : f.typ === 'skala' ? Math.round(f.bis * .8) : rund(f, (f.typisch[0] + f.typisch[1]) / 2);
const und = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' und ' + l[l.length - 1];

const dich = (S, id) => { const n = name(S, id); return n === 'Du' ? 'dich' : n; };
const name = (S, id) => (S.find(x => x.id === id) || {}).name || '?';
const SCHRITTE = [['szenario', 'Ablauf durchdenken'], ['ablauf', 'Challenge aufbauen'], ['felder', 'Eingabe bauen'], ['wertung', 'Wertung festlegen'], ['nachweis', 'Nachweis klären'], ['regeln', 'Regeln schreiben'], ['siegertitel', 'Ergebnis vorbereiten']];

// ---------- Bauplan lesbar machen ----------
function planHtml(p) {
  const W = p.wertung;
  const teile = [
    [p.ablauf === 'bewerten' ? 'Kriterien' : p.ablauf === 'tippen' ? 'Tippschein' : p.ablauf === 'spiele' ? 'Spielplan' : 'Eingabe', p.ablauf === 'spiele' ? `Jeder gegen jeden${W.rueckspiel ? ' mit Rückspiel' : ''}` : `<ul>${p.felder.map(f => `<li>${esc(f.name)} <span class="mut">(${TYPTEXT[f.typ]}${f.einheit ? ' in ' + esc(f.einheit) : ''}${f.pflicht ? '' : ', freiwillig'})</span></li>`).join('')}</ul>`],
    ['Rhythmus', `${esc(taktText(p))}, ${p.dauer_tage === 1 ? 'an einem Tag' : p.dauer_tage + ' Tage lang'}`],
    ['Wertung', `<b>${esc(W.name)}</b>${p.ablauf === 'eintragen' ? ', ' + AGGTEXT[W.aggregat] : ''}. ${p.ziel ? '' : W.richtung === 'hoch' ? 'Der höchste Wert gewinnt.' : 'Der niedrigste Wert gewinnt.'}<br><span class="mut small">${esc(beispielrechnung(p))}</span>${W.formel && W.formel !== p.felder[0].id ? `<details><summary class="small">Formel ansehen</summary><code>${esc(W.formel)}</code></details>` : ''}`],
    p.ziel && ['Ziel', esc(zielText(p))],
    p.handicap && ['Handicap', `Gewertet wird Prozent vom eigenen Normalwert.<br><span class="mut small">${esc(p.handicap.frage)}</span>`],
    ['Nachweis', `${NACHWEIS[p.nachweis.art]}${p.nachweis.text ? ': ' + esc(p.nachweis.text) : ''}<br><span class="mut small">${p.nachweis.pruefung === 'bestaetigung' && p.ablauf === 'eintragen' ? 'Zählt erst, wenn jemand anders bestätigt' : p.ablauf === 'eintragen' ? 'Andere können Einträge anzweifeln' : ''}</span>`],
    ['Regeln', `<ul>${p.regeln.map(r => `<li>${esc(r)}</li>`).join('')}</ul>`],
    ['Einsatz', esc(p.einsatz)],
    ['Am Ende', `Titel „${esc(p.siegertitel)}“${p.auszeichnungen.length ? ', dazu Nebenpreise: ' + p.auszeichnungen.map(a => esc(a.titel)).join(', ') : ''}`]
  ].filter(Boolean);
  return `${p.szenario.length ? `<h2>So läuft es ab</h2><ol class="ablauf">${p.szenario.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}<dl class="teile">${teile.map(t => `<dt>${t[0]}</dt><dd>${t[1]}</dd>`).join('')}</dl>`;
}
// Vergleicht zwei Baupläne in lesbaren Punkten, unabhängig davon, was die KI über ihre Änderung sagt
function punkte(p) {
  const W = p.wertung, sp = W.spielpunkte;
  return { Titel: [p.titel], Kurz: [p.kurz], Ablauf: p.szenario, Eingabe: p.felder.map(f => `${f.name} (${TYPTEXT[f.typ]}${f.einheit ? ' in ' + f.einheit : ''}${f.optionen ? ': ' + f.optionen.join(', ') : ''}${f.typ === 'skala' ? ` ${f.von} bis ${f.bis}` : ''}${f.min != null ? `, erlaubt ${feldText(f, f.min)} bis ${feldText(f, f.max)}` : ''}${f.pflicht ? '' : ', freiwillig'})${f.hilfe ? ': ' + f.hilfe : ''}`), Rhythmus: [taktText(p)], Dauer: [p.dauer_tage === 1 ? '1 Tag' : p.dauer_tage + ' Tage'], Personen: [`${p.personen.min} bis ${p.personen.max}`],
    Wertung: [`${W.name}${W.einheit ? ' in ' + W.einheit : ''}`, ...(p.ablauf === 'eintragen' ? [AGGTEXT[W.aggregat]] : []), W.richtung === 'hoch' ? 'Der höchste Wert gewinnt' : 'Der niedrigste Wert gewinnt'], Berechnung: [sp ? beispielrechnung(p) + (W.rueckspiel ? ', mit Rückspiel' : '') : W.formel], Ziel: p.ziel ? [zielText(p)] : [], Handicap: p.handicap ? [p.handicap.frage] : [],
    Nachweis: [`${NACHWEIS[p.nachweis.art]}${p.nachweis.text ? ': ' + p.nachweis.text : ''}`, ...(p.nachweis.pruefung === 'bestaetigung' && p.ablauf === 'eintragen' ? ['Zählt erst, wenn jemand anders bestätigt'] : [])], Regeln: p.regeln, Einsatz: [p.einsatz, p.zahler === 'alle' ? 'Alle außer dem Sieger lösen ein' : 'Der letzte Platz löst ein'], Siegertitel: [p.siegertitel], Nebenpreise: p.auszeichnungen.map(a => `${a.titel} (${a.formel}, ${AGGTEXT[a.aggregat]})`) };
}
function unterschiede(a, b) { const x = punkte(a), y = punkte(b); return Object.keys(y).map(k => ({ k, weg: x[k].filter(t => !y[k].includes(t)), neu: y[k].filter(t => !x[k].includes(t)) })).filter(d => d.weg.length || d.neu.length); }

// ---------- Dienst ----------
let kann = null, entwurf = { satz: '' }, dirty = false; // kann: null = Dienst fehlt, sonst { ki: true|false }
const status = async () => { if (!kann && api().ki) { try { kann = await api().ki('status'); } catch (e) { kann = null; } } return kann; };
const ruf = async (aktion, daten) => api().ki(aktion, daten);
const zeige = html => { dirty = false; app.innerHTML = `<div class="ki">${html}</div>`; };

// ---------- Neue Challenge ----------
async function box() { // Kachel auf der Seite „Neue Wette“, nur wenn der Dienst da ist
  const k = await status(), el = $('#ki-box');
  if (k && el) el.innerHTML = `<a class="tpl kitpl" href="#/neu/ki"><b>${k.ki ? 'Beschreib deine Challenge in einem Satz' : 'Besondere Challenges'}</b><span>${k.ki ? 'Die KI baut Ablauf, Wertung und Regeln passend dazu.' : 'Kochduell, Turnier, Tippspiel und mehr, fertig gebaut.'}</span></a>`;
}
const IDEEN = ['Kochduell: Jeder lädt einmal ein', 'Wer steht im Januar am häufigsten vor 6:30 Uhr auf?', 'Wer findet das hässlichste Souvenir?'];
async function neu() {
  chrome(true);
  const k = await status();
  if (!k) { zeige('<h1>Gerade nicht verfügbar</h1><p class="mut">Frei gebaute Challenges sind im Moment nicht erreichbar.</p><a class="btn wide" href="#/neu">Zu den Vorlagen</a>'); return; }
  const n = entwurf;
  if (n.plan) return vorschau();
  zeige(`<a class="back" href="#/neu">‹ Neue Wette</a><h1>Worum wettet ihr?</h1>
  ${k.ki ? `<p class="mut">Ein Satz reicht. Die KI überlegt, wie das bei euch ablaufen würde, und baut Eingabe, Wertung und Regeln dazu.</p>
  <form id="ki-bauen"><textarea id="ki-satz" maxlength="600" aria-label="Eure Challenge in einem Satz" placeholder="Wer von uns …">${esc(n.satz)}</textarea>
  ${n.fehler ? `<div class="msg" role="alert">${esc(n.fehler)}${n.vorschlag ? `<div class="chips"><button type="button" class="chip" data-act="kiIdee" data-t="${esc(n.vorschlag)}">${esc(n.vorschlag)}</button></div>` : ''}</div>` : ''}
  <button class="btn red wide" type="submit">Challenge bauen</button></form><p class="mut small">Dein Text geht zum Bauen an OpenAI. Schreib nichts Vertrauliches hinein.</p>
  <div class="chips">${IDEEN.map(t => `<button class="chip" data-act="kiIdee" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div><h2>Schon fertig gebaut</h2>` : '<p class="mut">Such dir eine aus. Ablauf, Wertung und Regeln stehen schon.</p>'}
  <ul class="list">${window.WG_BEISPIELE.map((x, i) => `<li><button class="ex" data-act="kiBeispiel" data-i="${i}"><span><b>${esc(x.satz)}</b><span>${esc(x.plan.titel)}</span></span><i>Ansehen</i></button></li>`).join('')}</ul>`);
}
function vorschau() {
  const p = entwurf.plan;
  zeige(`<button class="back" data-act="kiZurueck">‹ Anderer Satz</button><h1>${esc(p.titel)}</h1><p class="lead">${esc(p.kurz)}</p>
  <button class="btn red wide" data-act="kiAnlegen">Anlegen und einladen</button><p class="mut small">${kann.ki ? 'Danach könnt ihr die Regeln noch gemeinsam im Chat ändern, bis ihr startet.' : 'Bis zum Start kannst du die Challenge wieder zurückziehen.'}</p>
  ${planHtml(p)}${p.annahmen.length ? `<h2>Das habe ich angenommen</h2><ul>${p.annahmen.map(a => `<li>${esc(a.text)}</li>`).join('')}</ul>` : ''}`);
}
async function bauen(satz) {
  entwurf = { satz };
  zeige(`<h1>Wird gebaut</h1><p class="mut">„${esc(satz)}“</p><ul class="steps">${SCHRITTE.map(s => `<li>${s[1]}</li>`).join('')}</ul><p class="mut small" role="status"><span class="spin"></span></p><p class="mut small">Das dauert meist unter einer Minute.</p>`);
  const hier = location.hash;
  try {
    const r = await ruf('bauen', { satz });
    if (r.abgelehnt) Object.assign(entwurf, { fehler: r.abgelehnt, vorschlag: r.vorschlag });
    else entwurf.plan = E.pruefe(r.plan).plan;
  } catch (e) { entwurf.fehler = e.message; }
  if (location.hash === hier) { scrollTo(0, 0); neu(); }
}

// ---------- Einladung ----------
function einladung(inv, code) {
  const p = E.pruefe(inv.plan).plan, voll = inv.member_count >= p.personen.max;
  zeige(`<span class="tag">Einladung</span><h1>${esc(inv.creator_name)} lädt dich ein</h1><h2>${esc(p.titel)}</h2><p class="lead">${esc(p.kurz)}</p><p class="mut small">Bisher dabei: ${people(inv.member_count)}, höchstens ${p.personen.max}.</p>
  ${voll ? '<div class="msg">Diese Gruppe ist voll.</div>' : `<button class="btn red wide" data-act="kiDabei" data-code="${esc(code)}">Ich bin dabei!</button>`}<p class="mut small">Mit den Regeln nicht einverstanden? Nach dem Beitreten kannst du Änderungen vorschlagen, bis es losgeht.</p>
  ${planHtml(p)}<button class="btn ghost wide" data-act="skipInvite">Nicht mitmachen</button>`);
}

// ---------- Eine Challenge ----------
const tagNr = (b, d) => Math.round((pd(d) - pd(b.start_date)) / 864e5) + 1;
const tagDatum = (b, n) => addDays(pd(b.start_date), n - 1);
const kurzDatum = d => d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
let jetzt = null; // die gerade gezeigte Challenge
async function wette(b) {
  const [a, sp] = await Promise.all([api().kiRpc('ki_ansicht', { p_bet: b.id }), api().entries(b.id), status()]);
  const p = E.pruefe(b.plan).plan, ich = me().id;
  const S = b.members.map(m => ({ id: m.user_id, name: m.user_id === ich ? 'Du' : m.name, basis: m.base == null ? null : +m.base, termin: m.termin && b.start_date ? tagNr(b, m.termin) : null }));
  const heute = b.start_date ? tagNr(b, a.heute) : 0;
  jetzt = { b, a, p, S, ich, heute, sp };
  zeige(`${zurueck(b)}<h1 class="t">${esc(p.titel)}</h1>${b.status === 'offen' ? offen() : b.status === 'aktiv' ? laeuft() : ende()}`);
}
function offen() {
  const { b, a, p, S, ich } = jetzt, chef = b.creator === ich, link = inviteLink(b.invite_code), n = S.length;
  const text = `${me().name} lädt dich zur Challenge ein: ${p.titel} – Einsatz: ${p.einsatz}. Bist du dabei? ${link}`;
  const fehlt = p.handicap ? S.filter(s => s.basis == null) : [], meins = S.find(s => s.id === ich);
  const hindert = n < p.personen.min ? `Es fehlen noch ${people(p.personen.min - n)}.` : n > p.personen.max ? `Nach den Regeln sind höchstens ${p.personen.max} Personen dabei.` : a.antrag ? 'Stimmt zuerst über den Vorschlag ab.' : fehlt.length ? `Normalwert fehlt noch: ${und(fehlt.map(s => s.name))}.` : '';
  return `<p class="lead">${esc(p.kurz)}</p>
  ${antrag()}
  <div class="box"><h3>Einladen</h3>${n < p.personen.max ? `<div class="linkbox"><input id="ilink" readonly value="${esc(link)}" aria-label="Einladungslink"><button class="btn" data-act="copy">Kopieren</button></div><a class="btn blue wide" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Per WhatsApp schicken</a>` : `<p>Ihr seid mit ${n} Personen voll.</p>`}
  <p><b>Dabei:</b> ${S.map(s => esc(s.name) + (chef && s.id !== ich ? ` <button class="link" data-act="leaveAsk" data-id="${esc(b.id)}" data-user="${esc(s.id)}" data-name="${esc(s.name)}" aria-label="${esc(s.name)} entfernen">entfernen</button>` : '')).join(', ')}</p></div>
  ${p.handicap ? `<form id="ki-basis" class="box"><h3>Dein Normalwert</h3><p class="small">${esc(p.handicap.frage)} Gewertet wird, wie viel Prozent davon du schaffst.</p><div class="unit"><input id="ki-b" inputmode="decimal" aria-label="Dein Normalwert" autocomplete="off" value="${meins.basis == null ? '' : String(meins.basis).replace('.', ',')}"><span>${esc(p.handicap.einheit)}</span></div><p class="mut small">${S.filter(s => s.basis != null).map(s => `${esc(s.name)}: ${de(s.basis)}`).join(', ') || 'Noch hat niemand etwas angegeben.'}</p><button class="btn ghost wide">Speichern</button></form>` : ''}
  ${chef ? `<button class="btn red wide" data-act="startAsk" data-id="${esc(b.id)}" data-n="${n}" ${hindert ? 'disabled' : ''}>Challenge starten</button>${hindert ? `<p class="mut small">${esc(hindert)}</p>` : ''}` : `<p class="mut">${esc(name(S, b.creator))} startet, sobald alle da sind.</p>`}
  ${planHtml(p)}${chat()}
  ${chef ? `<button class="btn ghost wide" data-act="cancel" data-id="${esc(b.id)}">Challenge zurückziehen</button>` : `<button class="btn ghost wide" data-act="leaveAsk" data-id="${esc(b.id)}" data-user="${esc(ich)}">Gruppe verlassen</button>`}`;
}
function antrag() {
  const { a, p, S, ich } = jetzt, V = a.antrag; if (!V) return '';
  const ja = S.filter(s => V.ja.includes(s.id)), meinJa = V.ja.includes(ich);
  return `<div class="box antrag"><h3>${V.user === ich ? 'Dein Änderungsvorschlag' : 'Änderungsvorschlag von ' + esc(name(S, V.user))}</h3><dl>${unterschiede(p, E.pruefe(V.plan).plan).map(d => `<dt>${d.k}</dt><dd>${d.weg.map(t => `<del>${esc(t)}</del>`).join('')}${d.neu.map(t => `<ins>${esc(t)}</ins>`).join('')}</dd>`).join('')}</dl>
  <p class="small"><b>${ja.length} von ${S.length} dafür:</b> ${esc(und(ja.map(s => s.name)))}. Es gilt, wenn alle zustimmen.</p>
  ${meinJa ? `<button class="btn ghost wide" data-act="kiStimme" data-id="${V.id}">${V.user === ich ? 'Vorschlag zurückziehen' : 'Doch dagegen'}</button>` : `<div class="two"><button class="btn ghost" data-act="kiStimme" data-id="${V.id}">Dagegen</button><button class="btn red" data-act="kiStimme" data-id="${V.id}" data-ja="1">Dafür</button></div>`}</div>`;
}
function chat() {
  const { a, p, S, ich } = jetzt, geht = kann && kann.ki;
  if (!geht && !a.chat.length) return '';
  return `<h2 id="chat">Regeln besprechen</h2><p class="mut small">Frag nach oder schlag eine Änderung vor. Das können alle, die dabei sind. Ab dem Start stehen die Regeln fest.</p>
  ${a.chat.length ? `<ul class="chat">${a.chat.map(m => `<li class="${m.von === 'ki' ? 'ki' : m.von === 'info' ? 'info' : m.user === ich ? 'ich' : 'er'}">${m.von === 'info' ? '' : `<b>${esc(m.von === 'ki' ? 'KI' : m.user ? name(S, m.user) : 'Ausgestiegen')}</b>`}${esc(m.text)}</li>`).join('')}</ul>` : ''}
  ${geht ? `${!a.chat.length ? p.annahmen.map(x => `<p class="small">${esc(x.text)}</p><div class="chips">${x.alternativen.map(t => `<button class="chip" data-act="kiSag" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>`).join('') : ''}
  <form id="ki-reden"><label for="ki-text">Nachricht</label><textarea id="ki-text" maxlength="400" rows="2" placeholder="Was ist, wenn jemand krank wird?"></textarea><p class="err" id="ki-rerr"></p><button class="btn wide" type="submit">Senden</button></form><p class="mut small">Was ihr hier schreibt, geht an OpenAI. Eure Namen schickt die App nicht mit.</p>` : '<p class="mut small">Die KI ist gerade nicht verfügbar.</p>'}`;
}

function laeuft() {
  const { b, a, p, S, ich, heute } = jetzt, L = a.eintraege, letzter = tagNr(b, b.end_date);
  const r = E.auswerten(p, S, L, p.ablauf === 'eintragen' ? Math.max(1, heute - 1) : heute, false), g = p.ziel && p.ziel.art === 'gemeinsam';
  const frist = E.abrechenbar(p, S, L, heute, letzter, Date.now());
  return `<div class="zeitbar"><i style="width:${Math.min(100, heute / letzter * 100)}%"></i></div><p class="mut small">${heute > letzter ? 'Vorbei seit ' + kurzDatum(pd(b.end_date)) : `Tag ${heute} von ${letzter}, bis ${kurzDatum(pd(b.end_date))}`}<br>Es geht um: ${esc(p.einsatz)}</p>
  ${g ? `<h2>${esc(form(r.summe, p.wertung.format))} von ${esc(form(p.ziel.wert, p.wertung.format, p.wertung.einheit))}</h2><div class="zeitbar dick"><i style="width:${Math.min(100, r.summe / p.ziel.wert * 100)}%"></i></div>` : p.ziel ? `<p>${esc(zielText(p))}</p>` : ''}
  ${baender(p, S, r, false, ich)}${r.verdeckt ? '<p class="mut small">Die Noten bleiben verdeckt, bis alle bewertet haben.</p>' : p.handicap ? '<p class="mut small">Prozent vom eigenen Normalwert.</p>' : ''}
  ${frist.ok ? `<button class="btn red wide" data-act="kiAbrechnenAsk">Jetzt abrechnen</button>` : r.fertig ? `<p class="mut small">${esc(frist.warum)}</p>` : ''}
  ${formular(r)}${verlauf()}
  <h3>Spruch schreiben</h3><form id="talk" class="linkbox"><input id="talkin" maxlength="200" placeholder="Das holst du nie auf." aria-label="Spruch"><button class="btn" type="submit">Senden</button></form>
  <details><summary>Regeln und Bauplan</summary>${planHtml(p)}</details>`;
}
const box1 = (titel, daten, innen, knopf) => `<form class="box ki-eintrag" data-e="${esc(JSON.stringify(daten))}"><h3>${esc(titel)}</h3>${innen}<p class="err"></p><button class="btn wide" type="submit">${knopf}</button></form>`;
function formular() {
  const { b, a, p, S, ich, heute } = jetzt, L = a.eintraege, felder = p.felder.map(eingabe).join('');
  if (p.ablauf === 'spiele') {
    const o = E.paarungen(p, S).filter(x => !L.some(e => e.key === x.key));
    return o.length ? `<h2>Offene Partien</h2>${o.map(x => `<form class="game ki-spiel" data-key="${esc(x.key)}"><span>${esc(name(S, x.a))}</span><input name="ta" inputmode="numeric" required aria-label="Ergebnis ${esc(name(S, x.a))}"><input name="tb" inputmode="numeric" required aria-label="Ergebnis ${esc(name(S, x.b))}"><span>${esc(name(S, x.b))}</span><p class="err"></p><button class="btn ghost">Eintragen</button></form>`).join('')}` : '';
  }
  if (p.ablauf === 'bewerten') {
    const B = p.bewertung, T = E.termine(p, S), z = E.bewertbar(p, S, L, ich, heute), chef = b.creator === ich;
    const darf = t => !L.some(e => (t.p ? e.fuer === t.p : true)) && (t.p === ich || chef);
    const plan = T.length ? `<h2>${B.modus === 'reihum' ? 'Terminplan' : 'Termin'}</h2><ol class="list termine">${T.map(t => `<li class="${t.tag === heute ? 'jetzt' : t.tag < heute ? 'war' : ''}"><span><b>${esc(t.p ? name(S, t.p) : B.anlass)}</b> ${t.p ? `<span class="mut small">${t.p === ich && B.rolle === 'lädt ein' ? 'lädst ein' : esc(B.rolle)}</span>` : ''}</span><span class="small">${t.tag === heute ? 'heute' : kurzDatum(tagDatum(b, t.tag))}${darf(t) ? ` <button class="link" data-act="kiTermin" data-user="${esc(t.p || ich)}" data-d="${ymd(tagDatum(b, t.tag))}">verschieben</button>` : ''}</span></li>`).join('')}</ol>` : '';
    const n = T.filter(t => t.tag > heute).sort((x, y) => x.tag - y.tag)[0];
    return plan + (z.length ? box1(`${z[0].name} bewerten`, { fuer: z[0].id }, felder, 'Wertung abgeben') : `<p class="mut">${n ? `Bewertet wird nach dem Termin. Als Nächstes: ${esc(B.anlass)} am ${kurzDatum(tagDatum(b, n.tag))}` : 'Du hast alle bewertet.'}</p>`);
  }
  if (p.ablauf === 'tippen') {
    const k = E.runde(p, heute), da = r => L.some(e => e.art === 'ergebnis' && E.runde(p, e.tag) === r), mein = L.some(e => e.art === 'tipp' && e.p === ich && E.runde(p, e.tag) === k);
    const im = heute <= p.dauer_tage, wo = t => p.takt === 'einmalig' ? '' : ` für ${E.runde(p, t) === k ? (p.takt === 'woechentlich' ? 'diese Woche' : 'heute') : p.takt === 'woechentlich' ? 'Woche ' + E.runde(p, t) : kurzDatum(tagDatum(b, t))}`;
    let out = im && !da(k) && !mein ? box1('Dein Tipp' + wo(heute), { art: 'tipp' }, felder, 'Tipp abgeben') : '';
    // älteste offene Runde zuerst; Runden ohne einen einzigen Tipp brauchen kein Ergebnis
    for (let t = 1, z = -1; t <= Math.min(heute, p.dauer_tage); t++) { const r = E.runde(p, t); if (r === z) continue; z = r; if (da(r) || (r === k && im && !mein) || !L.some(e => e.art === 'tipp' && E.runde(p, e.tag) === r)) continue; out += box1('Ergebnis' + wo(t), { art: 'ergebnis', tag: t }, `<p class="mut small">Trag ein, wie es wirklich ausgegangen ist. ${r === k && im ? 'Danach kann niemand mehr tippen.' : 'Damit wird diese Runde für alle gewertet.'}</p>${felder}`, 'Ergebnis eintragen'); break; }
    return out;
  }
  const tage = [heute, heute - 1].filter(t => t >= 1 && t <= p.dauer_tage && E.frei(p, L, ich, t));
  if (!tage.length) return heute <= p.dauer_tage ? '<p class="mut">Du hast gerade alles eingetragen.</p>' : '';
  return box1('Dein Eintrag', {}, `${tage.length > 1 || tage[0] !== heute ? `<div class="feld"><span class="lab">Für welchen Tag?</span><div class="seg">${tage.map((t, i) => `<label><input type="radio" name="tag" value="${t}" ${i ? '' : 'checked'}><span>${t === heute ? 'Heute' : 'Gestern'}</span></label>`).join('')}</div></div>` : ''}${felder}`, 'Eintragen');
}
function verlauf() {
  const { b, a, p, S, ich, sp } = jetzt, live = b.status === 'aktiv';
  const T = [...a.eintraege.map(e => ({ zeit: e.zeit, e })), ...sp.filter(x => x.kind === 'spruch').map(x => ({ zeit: x.created_at, x }))].sort((x, y) => Date.parse(y.zeit) - Date.parse(x.zeit)).slice(0, 40);
  if (!T.length) return '';
  const knopf = e => {
    if (!live) return '';
    if (e.p === ich) return ['eintrag', 'ergebnis', 'spiel'].includes(e.art) ? `<button class="link" data-act="kiWeg" data-id="${e.id}">Löschen</button>` : '';
    if (e.art !== 'eintrag') return '';
    const k = (t, s) => `<button class="link" data-act="kiStatus" data-id="${e.id}" data-s="${s}">${t}</button>`;
    return e.status === 'offen' ? k('Bestätigen', 'ok') : e.status === 'bestritten' ? (e.geprueft_von === ich ? k('Doch gültig', 'ok') : '') : k('Anzweifeln', 'bestritten');
  };
  return `<h2>Verlauf</h2><ul class="list feed">${T.map(({ e, x, zeit }) => {
    if (x) return `<li class="spruch ${x.user_id === ich ? 'ich' : ''}"><div><b>${esc(name(S, x.user_id))}</b> <span class="mut small">${when(zeit)}</span><q>„${esc(x.note)}“</q></div></li>`;
    const w = e.art === 'spiel' ? `${esc(name(S, e.a))} gegen ${esc(name(S, e.b))} <b>${e.ta}:${e.tb}</b>` : e.zu ? (e.art === 'tipp' ? 'hat getippt' : `hat ${esc(dich(S, e.fuer))} bewertet`) : p.felder.map(f => { const t = feldText(f, e.werte[f.id]); return t && `<span class="mut">${esc(f.name.replace(/[?:]$/, ''))}</span> ${esc(t)}`; }).filter(Boolean).join(' · ');
    const art = e.art === 'ergebnis' ? ' Ergebnis' : e.art === 'bewertung' && !e.zu ? ' über ' + esc(dich(S, e.fuer)) : '';
    const st = e.status === 'offen' ? ', wartet auf Bestätigung' : e.status === 'bestritten' ? `, angezweifelt von ${esc(name(S, e.geprueft_von).replace(/^Du$/, 'dir'))}, zählt nicht` : '';
    return `<li><div class="${e.status === 'bestritten' ? 'weg' : ''}"><b>${esc(name(S, e.p))}${art}</b> <span class="mut small">${when(zeit)}${st}</span><p class="small">${w}</p></div>${knopf(e)}</li>`;
  }).join('')}</ul>`;
}
function ende() {
  const { b, a, p, S, ich, heute } = jetzt, W = p.wertung, r = E.auswerten(p, S, a.eintraege, heute, true), g = p.ziel && p.ziel.art === 'gemeinsam', sieg = b.sieger || [], dabei = sieg.includes(ich), best = r.rows[0];
  const v = best && best.wert != null ? (p.handicap ? de(Math.round(best.wert)) + ' % vom Normalwert' : form(best.wert, W.format, W.einheit)) : '';
  const oben = g ? (sieg.length ? 'Geschafft' : 'Verfehlt') : sieg.length ? und(sieg.map(s => name(S, s))) : 'Niemand';
  const unten = g ? `${form(r.summe, W.format)} von ${form(p.ziel.wert, W.format, W.einheit)}` : !sieg.length ? 'Diesmal gibt es keinen Sieger.' : p.siegertitel + (p.ziel && p.ziel.art === 'jeder' ? '' : ', ' + v);
  return `<section class="poster ${g ? (sieg.length ? '' : 'lost') : !sieg.length ? 'non' : dabei ? '' : 'lost'}"><div class="win">${esc(oben)}</div><p>${esc(unten)}</p>${F.svg(p.einsatz, 140, !(g ? sieg.length : dabei))}</section>
  <p class="lead"><b>Einsatz: ${esc(p.einsatz)}</b></p>${!g && r.zahler.length ? `<p class="mut">Fällig für ${esc(und(r.zahler.map(z => (z === ich ? 'dich' : name(S, z)))))}.${sieg.length === 1 ? ' Steht in der Bilanz.' : ''}</p>` : ''}
  ${baender(p, S, r, true, ich)}
  ${r.preise.length ? `<h2>Nebenpreise</h2><ul class="list pre">${r.preise.map(x => `<li><span>${esc(x.titel)}<br><span class="mut small">${esc(form(x.wert, x.format, x.einheit))}</span></span><b>${esc(und(x.wer.map(w => name(S, w))))}</b></li>`).join('')}</ul>` : ''}
  ${verlauf()}<details><summary>Regeln und Bauplan</summary>${planHtml(p)}</details><button class="btn wide" data-act="kiNochmal">Revanche</button>${ablageKnoepfe(b)}`;
}
function baender(p, S, r, ende, ich) {
  const sicher = r.rows.filter(x => x.wert != null).map(x => x.wert), hi = Math.max(...sicher, 0.0001), lo = Math.min(...sicher, hi);
  return `<div class="bands">${r.rows.map(x => {
    const eins = x.rang === 1 && x.wert != null && !r.verdeckt && !(p.ziel && p.ziel.art === 'jeder' && ende && !x.ziel), W = p.wertung;
    const breit = r.verdeckt || x.wert == null ? 0 : W.richtung === 'hoch' ? Math.max(0, x.wert / hi * 100) : x.wert ? Math.max(0, lo / x.wert * 100) : 100;
    const info = p.ablauf === 'spiele' ? `${x.n} ${x.n === 1 ? 'Spiel' : 'Spiele'}, Differenz ${x.diff > 0 ? '+' : ''}${x.diff}` : p.ablauf === 'bewerten' ? `${x.n} von ${S.length - 1} Bewertungen` : p.handicap ? `${form(x.roh, W.format, W.einheit)}, normal ${de(S.find(s => s.id === x.p).basis)}` : x.raus ? 'raus' : x.ziel ? 'Ziel erreicht' : `${x.n} ${p.ablauf === 'tippen' ? (x.n === 1 ? 'Tipp gewertet' : 'Tipps gewertet') : x.n === 1 ? 'Eintrag' : 'Einträge'}`;
    return `<div class="band ${x.p === ich ? 'me' : ''} ${eins ? 'first' : ''}" style="--w:${breit.toFixed(1)}%"><span>${r.verdeckt ? '' : x.wert == null ? '' : x.rang + '. '}${esc(name(S, x.p))}<small>${esc(info)}</small></span><b>${r.verdeckt ? '?' : p.handicap && x.wert != null ? de(Math.round(x.wert)) + ' %' : form(x.wert, W.format)}</b></div>`;
  }).join('')}</div>`;
}
function eingabe(f) {
  const n = 'f_' + f.id, req = f.pflicht ? 'required' : '';
  const seg = (o, v) => `<div class="seg" role="radiogroup" aria-label="${esc(f.name)}">${o.map((x, i) => `<label><input type="radio" name="${n}" value="${esc(v ? v[i] : x)}" ${req}><span>${esc(x)}</span></label>`).join('')}</div>`;
  const b = f.typ === 'janein' ? seg(['Ja', 'Nein'], [1, 0]) : f.typ === 'skala' ? seg(Array.from({ length: f.bis - f.von + 1 }, (_, i) => f.von + i)) : f.typ === 'auswahl' ? (f.optionen.length < 5 ? seg(f.optionen) : `<select id="${n}" name="${n}" ${req}><option value="">Bitte wählen</option>${f.optionen.map(o => `<option>${esc(o)}</option>`).join('')}</select>`)
    : f.typ === 'zeit' ? `<input id="${n}" name="${n}" ${req} inputmode="text" autocomplete="off" placeholder="${zeit(mitte(f))}">` : f.typ === 'uhrzeit' ? `<input id="${n}" name="${n}" type="time" ${req}>` : f.typ === 'foto' ? seg(['Foto ist in der Gruppe'], [1]) : f.typ === 'text' ? `<input id="${n}" name="${n}" maxlength="200" ${req}>`
    : `<div class="unit"><input id="${n}" name="${n}" inputmode="decimal" autocomplete="off" ${req} placeholder="${de(mitte(f))}">${f.einheit ? `<span>${esc(f.einheit)}</span>` : ''}</div>`;
  const hilfe = [f.hilfe, f.typ === 'zeit' ? 'Minuten:Sekunden' : '', f.typ === 'foto' ? 'Schick das Foto in eure Chatgruppe' : ''].filter(Boolean).join('. ');
  const gruppe = ['janein', 'skala', 'foto'].includes(f.typ) || (f.typ === 'auswahl' && f.optionen.length < 5);
  return `<div class="feld">${gruppe ? `<span class="lab">${esc(f.name)}</span>` : `<label for="${n}">${esc(f.name)}</label>`}${b}${hilfe ? `<small>${esc(hilfe)}</small>` : ''}</div>`;
}

// Formular lesen: nur umwandeln, geprüft wird mit dem Rechenwerk
function lies(f, p) {
  const d = new FormData(f), o = {};
  for (const x of p.felder) {
    const s = String(d.get('f_' + x.id) ?? '').trim(); if (!s) continue;
    if (x.typ === 'text' || x.typ === 'auswahl') o[x.id] = s;
    else if (x.typ === 'zeit') { if (!/^\d+(:[0-5]?\d){1,2}$/.test(s)) throw Error(`„${x.name}“ bitte als Minuten:Sekunden, zum Beispiel ${zeit(mitte(x))}.`); o[x.id] = s.split(':').reduce((a, v) => a * 60 + +v, 0); }
    else if (x.typ === 'uhrzeit') { const [h, m] = s.split(':').map(Number); o[x.id] = h * 60 + m; }
    else o[x.id] = zahl(s, x.name);
    if (x.typisch && (o[x.id] < x.min || o[x.id] > x.max)) throw Error(`„${x.name}“ muss zwischen ${feldText(x, x.min)} und ${feldText(x, x.max)} liegen.`);
  }
  return E.pruefeWerte(p, o);
}
function zahl(s, n) { if (!/^-?\d+([.,]\d+)?$/.test(s) || /\.\d{3}$/.test(s)) throw Error(`„${n}“ bitte als Zahl ohne Tausenderpunkt.`); return +s.replace(',', '.'); }

// ---------- Bedienung ----------
const mach = async (tun, sagt) => { try { await tun(); closeSheet(); if (sagt) toast(sagt); await route(); } catch (e) { closeSheet(); toast(e.message); } };
const rpc = (n, a) => api().kiRpc(n, a);
async function sende(f, daten) { // Formular mit Fehlertext und gesperrtem Knopf
  const k = f.querySelector('button:not([type=button])'), err = f.querySelector('.err'); k.disabled = true; err.textContent = '';
  try { await daten(); await route(); return true; } catch (e) { k.disabled = false; err.textContent = e.message; return false; }
}
const zumChat = () => { const l = document.querySelector('.chat li:last-child'); if (l) l.scrollIntoView({ block: 'center' }); };
async function rede(text) {
  const f = $('#ki-reden'); if (!f || f.querySelector('button').disabled) return;
  $('#ki-text').value = text; f.querySelector('button').textContent = 'KI denkt nach …';
  if (await sende(f, () => ruf('reden', { bet: jetzt.b.id, text }))) zumChat(); else f.querySelector('button').textContent = 'Senden';
}
const aktionen = {
  kiIdee: d => { const t = $('#ki-satz'); t.value = d.t; t.focus(); },
  kiBeispiel: d => { const x = window.WG_BEISPIELE[+d.i]; entwurf = { satz: x.satz, plan: E.pruefe(x.plan).plan }; scrollTo(0, 0); neu(); },
  kiZurueck: () => { entwurf = { satz: entwurf.satz }; neu(); },
  kiAnlegen: async () => { sheet('<span class="spin"></span><h2>Wird angelegt …</h2>', true); try { const r = await ruf('anlegen', entwurf); entwurf = { satz: '' }; closeSheet(); location.hash = '#/wette/' + r.id; toast('Angelegt. Jetzt einladen!'); } catch (e) { closeSheet(); toast(e.message); } },
  kiNochmal: () => { entwurf = { satz: jetzt.b.satz || '', plan: jetzt.p }; location.hash = '#/neu/ki'; },
  kiDabei: async d => { try { ctx.beigetreten(await api().joinGroup(d.code, null)); } catch (e) { toast(e.message); } },
  kiStimme: d => mach(() => rpc('ki_stimme', { p_antrag: +d.id, p_ja: !!d.ja })),
  kiSag: d => rede(d.t),
  kiStatus: d => mach(() => rpc('ki_eintrag_status', { p_id: +d.id, p_status: d.s })),
  kiWeg: d => sheet(`<h2>Eintrag löschen?</h2><div class="two"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn red" data-act="kiWegDo" data-id="${esc(d.id)}">Löschen</button></div>`),
  kiWegDo: d => mach(() => rpc('ki_eintrag_loeschen', { p_id: +d.id })),
  kiTermin: d => sheet(`<h2>Termin verschieben</h2><label for="ki-datum">Neuer Tag</label><input id="ki-datum" type="date" min="${jetzt.a.heute}" value="${esc(d.d)}"><div class="two"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn red" data-act="kiTerminDo" data-user="${esc(d.user)}">Verschieben</button></div>`),
  kiTerminDo: d => { const v = $('#ki-datum').value; mach(() => rpc('ki_termin', { p_bet: jetzt.b.id, p_user: d.user, p_datum: v || null }), 'Termin verschoben'); },
  kiAbrechnenAsk: () => sheet('<h2>Jetzt abrechnen?</h2><p class="mut">Das Ergebnis wird festgeschrieben. Das lässt sich nicht rückgängig machen.</p><div class="two"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn red" data-act="kiAbrechnen">Abrechnen</button></div>'),
  kiAbrechnen: () => { sheet('<span class="spin"></span><h2>Wird abgerechnet …</h2>', true); return mach(() => ruf('abrechnen', { bet: jetzt.b.id })); }
};
function absenden(f) { // true, wenn das Formular hierher gehört
  if (f.id === 'ki-bauen') { const s = $('#ki-satz').value.trim(); if (s.length < 6) { entwurf = { satz: s, fehler: 'Schreib kurz, worum es geht.' }; neu(); } else bauen(s); return true; }
  if (f.id === 'ki-reden') { const t = $('#ki-text').value.trim(); if (t) rede(t); return true; }
  if (f.id === 'ki-basis') { mach(async () => { const v = zahl($('#ki-b').value.trim(), 'Normalwert'); await rpc('ki_basis', { p_bet: jetzt.b.id, p_base: v }); }, 'Gespeichert'); return true; }
  if (f.matches('.ki-spiel')) { const z = n => { const v = f.elements[n].value.trim(); if (!/^\d{1,3}$/.test(v)) throw Error('Bitte beide Ergebnisse als ganze Zahl.'); return +v; }; sende(f, async () => ruf('eintragen', { bet: jetzt.b.id, eintrag: { key: f.dataset.key, ta: z('ta'), tb: z('tb') } })); return true; }
  if (f.matches('.ki-eintrag')) { sende(f, async () => { const e = JSON.parse(f.dataset.e), t = new FormData(f).get('tag'); if (t) e.tag = +t; e.werte = lies(f, jetzt.p); await ruf('eintragen', { bet: jetzt.b.id, eintrag: e }); toast('Eingetragen'); }); return true; }
  return false;
}
app.addEventListener('input', e => { if (e.target.closest('.ki')) { dirty = true; if (e.target.id === 'ki-satz') entwurf.satz = e.target.value; } });
return { box, neu, einladung, wette, aktionen, absenden, bearbeitet: () => dirty && !!document.querySelector('.ki') };
};
