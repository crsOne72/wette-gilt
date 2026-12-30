/* Rechenwerk für KI-gebaute Challenges.
   Die KI liefert nur einen Bauplan (JSON). Hier wird er geprüft und ausgewertet.
   Es wird nie Code aus dem Bauplan ausgeführt: Formeln laufen durch einen eigenen kleinen Parser.
   Läuft im Browser und in Node/Deno, damit App und Server später gleich rechnen. */
(function (root) {
  'use strict';
  const FN = { wenn: 3, min: -1, max: -1, abs: 1, runden: 1, abrunden: 1, nicht: 1 };
  const WORT = new Set([...Object.keys(FN), 'und', 'oder', 'wahr', 'falsch']);

  // ---------- Formeln ----------
  function lex(s) {
    const out = [], re = /\s*(?:(\d+(?:\.\d+)?)|("[^"]*"|'[^']*')|([A-Za-z_][A-Za-z0-9_]*)|(<=|>=|==|!=|[-+*\/()<>,]))/y;
    s = String(s).trim();
    let i = 0;
    while (i < s.length) {
      re.lastIndex = i;
      const m = re.exec(s);
      if (!m) throw Error(`Formel: unbekanntes Zeichen bei „${s.slice(i, i + 10)}“`);
      i = re.lastIndex;
      out.push(m[1] != null ? { t: 'num', v: +m[1] } : m[2] != null ? { t: 'str', v: m[2].slice(1, -1) } : m[3] != null ? { t: 'id', v: m[3] } : { t: 'op', v: m[4] });
    }
    return out;
  }
  function parse(src) {
    if (String(src).length > 400) throw Error('Formel ist zu lang');
    const T = lex(src); let i = 0, tiefe = 0;
    const ist = v => T[i] && (T[i].t === 'op' || T[i].t === 'id') && T[i].v === v;
    const soll = v => { if (!ist(v)) throw Error(`Formel: „${v}“ erwartet`); i++; };
    const kette = (sub, ops) => () => { let a = sub(); while (T[i] && T[i].t !== 'str' && ops.includes(T[i].v)) { const op = T[i++].v; a = { op, a, b: sub() }; } return a; };
    function atom() {
      const t = T[i++];
      if (!t) throw Error('Formel ist unvollständig');
      if (t.t === 'num') return { num: t.v };
      if (t.t === 'str') return { str: t.v };
      if (t.v === '-') return { op: '-', a: { num: 0 }, b: atom() };
      if (t.v === '(') { if (++tiefe > 40) throw Error('Formel ist zu tief verschachtelt'); const e = oder(); soll(')'); tiefe--; return e; }
      if (t.t === 'id') {
        if (t.v === 'wahr') return { num: 1 };
        if (t.v === 'falsch') return { num: 0 };
        if (ist('(')) {
          if (!Object.hasOwn(FN, t.v)) throw Error(`Formel: Funktion „${t.v}“ gibt es nicht`);
          if (++tiefe > 40) throw Error('Formel ist zu tief verschachtelt');
          i++; const args = [oder()];
          while (ist(',')) { i++; args.push(oder()); }
          soll(')'); tiefe--;
          if (FN[t.v] > 0 && args.length !== FN[t.v]) throw Error(`Formel: ${t.v} braucht ${FN[t.v]} Angaben`);
          return { fn: t.v, args };
        }
        if (WORT.has(t.v)) throw Error(`Formel: „${t.v}“ steht an falscher Stelle`);
        return { id: t.v };
      }
      throw Error(`Formel: „${t.v}“ steht an falscher Stelle`);
    }
    const mal = kette(atom, ['*', '/']), plus = kette(mal, ['+', '-']);
    const vgl = kette(plus, ['<', '<=', '>', '>=', '==', '!=']), und = kette(vgl, ['und']), oder = kette(und, ['oder']);
    const e = oder();
    if (i < T.length) throw Error(`Formel: „${T[i].v}“ steht an falscher Stelle`);
    return e;
  }
  const zahl = x => { if (typeof x !== 'number') throw Error('Formel: mit einer Auswahl kann man nicht rechnen, nur vergleichen'); return Number.isFinite(x) ? x : 0; };
  function rechne(n, env) {
    if ('num' in n) return n.num;
    if ('str' in n) return n.str;
    if ('id' in n) { if (!Object.hasOwn(env, n.id)) throw Error(`Formel: „${n.id}“ ist kein Feld`); return env[n.id]; }
    if (n.fn) {
      const a = n.args.map(x => rechne(x, env));
      if (n.fn === 'wenn') return zahl(a[0]) ? a[1] : a[2];
      const z = a.map(zahl);
      return n.fn === 'min' ? Math.min(...z) : n.fn === 'max' ? Math.max(...z) : n.fn === 'abs' ? Math.abs(z[0]) : n.fn === 'runden' ? Math.round(z[0]) : n.fn === 'abrunden' ? Math.floor(z[0]) : z[0] ? 0 : 1;
    }
    const a = rechne(n.a, env), b = rechne(n.b, env);
    if (n.op === '==' || n.op === '!=') { if (typeof a !== typeof b) throw Error('Formel: Vergleich passt nicht zum Feld'); return (a === b) === (n.op === '==') ? 1 : 0; }
    const x = zahl(a), y = zahl(b);
    switch (n.op) {
      case '+': return x + y; case '-': return x - y; case '*': return x * y; case '/': return y ? x / y : 0;
      case '<': return +(x < y); case '<=': return +(x <= y); case '>': return +(x > y); case '>=': return +(x >= y);
      case 'und': return +(!!x && !!y); case 'oder': return +(!!x || !!y);
    }
  }
  function besuche(n, f) { f(n); if (n.args) n.args.forEach(x => besuche(x, f)); if (n.a) { besuche(n.a, f); besuche(n.b, f); } }
  const cache = new Map();
  const ast = s => { if (!cache.has(s)) cache.set(s, parse(s)); return cache.get(s); };
  const r6 = x => Math.round(x * 1e6) / 1e6;
  const wert = (formel, env) => { try { const v = rechne(ast(formel), env); return typeof v === 'number' && Number.isFinite(v) ? r6(v) : 0; } catch (e) { return 0; } };

  // ---------- Bauplan prüfen ----------
  const TYP = ['zahl', 'zeit', 'uhrzeit', 'janein', 'auswahl', 'skala', 'text', 'foto'];
  const RECHENBAR = ['zahl', 'zeit', 'uhrzeit', 'janein', 'auswahl', 'skala'];
  const AGG = ['summe', 'maximum', 'minimum', 'schnitt', 'letzter', 'anzahl', 'serie', 'durchhalten', 'veraenderung'];
  const txt = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const num = (x, lo, hi, d) => x !== null && x !== '' && x !== undefined && Number.isFinite(+x) ? Math.min(hi, Math.max(lo, +x)) : d;
  const obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const arr = x => (Array.isArray(x) ? x : []);

  function pruefe(roh) {
    const F = [], r = obj(roh);
    const eins = (v, liste, wo, d) => { if (liste.includes(v)) return v; if (v == null && d) return d; F.push(`${wo}: „${txt(v, 30)}“ gibt es nicht, erlaubt sind ${liste.join(', ')}`); return d || liste[0]; };
    const p = { titel: txt(r.titel, 60), kurz: txt(r.kurz, 160) };
    if (!p.titel) F.push('titel fehlt');
    p.szenario = arr(r.szenario).map(x => txt(x, 160)).filter(Boolean).slice(0, 5);
    p.ablauf = eins(r.ablauf, ['eintragen', 'bewerten', 'tippen', 'spiele'], 'ablauf');
    const pe = obj(r.personen);
    p.personen = { min: Math.round(num(pe.min, p.ablauf === 'bewerten' ? 3 : 2, 10, 2)) };
    p.personen.max = Math.round(num(pe.max, p.personen.min, 10, 10));
    p.dauer_tage = Math.round(num(r.dauer_tage, 1, 365, 0));
    if (!p.dauer_tage) F.push('dauer_tage fehlt');
    p.takt = eins(r.takt, ['einmalig', 'taeglich', 'woechentlich', 'frei'], 'takt', 'frei');
    p.max_pro_takt = p.takt === 'frei' ? null : r.max_pro_takt == null ? (p.takt === 'taeglich' && p.ablauf === 'eintragen' ? null : 1) : Math.round(num(r.max_pro_takt, 1, 50, 1));

    // Wie es zur Bewertung kommt: reihum (jede Person ist einmal dran), gemeinsam (ein Termin) oder jederzeit
    p.bewertung = null;
    if (p.ablauf === 'bewerten') {
      const b = obj(r.bewertung), modus = eins(b.modus, ['reihum', 'gemeinsam', 'jederzeit'], 'bewertung.modus', 'jederzeit');
      p.bewertung = { modus, anlass: txt(b.anlass, 24) || 'Termin', rolle: txt(b.rolle, 30) || 'dran', vor_ort: modus === 'reihum' || b.vor_ort === true };
    }

    const ids = new Set();
    p.felder = p.ablauf === 'spiele' ? [] : arr(r.felder).slice(0, 6).map((f, k) => {
      f = obj(f);
      const o = { id: txt(f.id, 30), name: txt(f.name, 50), typ: eins(f.typ, TYP, `Feld ${k + 1}, typ`), einheit: txt(f.einheit, 20), hilfe: txt(f.hilfe, 120), pflicht: f.pflicht !== false };
      if (!/^[a-z][a-z0-9_]*$/.test(o.id) || WORT.has(o.id) || ids.has(o.id)) F.push(`Feld ${k + 1}: id „${o.id}“ ist ungültig oder doppelt (nur a-z, 0-9, _)`);
      ids.add(o.id);
      if (!o.name) F.push(`Feld ${k + 1}: name fehlt`);
      if (o.typ === 'auswahl') { o.optionen = [...new Set(arr(f.optionen).map(x => txt(x, 40)).filter(Boolean))].slice(0, 12); if (o.optionen.length < 2) F.push(`Feld „${o.id}“: optionen fehlen`); }
      if (o.typ === 'skala') { o.von = Math.round(num(f.von, 0, 1, 1)); o.bis = Math.round(num(f.bis, 2, 10, 10)); }
      if (['zahl', 'zeit', 'uhrzeit'].includes(o.typ)) {
        const grenze = { zahl: 1e7, zeit: 864000, uhrzeit: 1439 }[o.typ];
        o.min = num(f.min, -grenze, grenze, 0); o.max = num(f.max, o.min, grenze, grenze);
        const t = arr(f.typisch); let a = num(t[0], o.min, o.max, null), b = num(t[1], o.min, o.max, null);
        if (a == null || b == null) { F.push(`Feld „${o.id}“: typisch [von, bis] fehlt`); a = b = o.min; }
        o.typisch = [Math.min(a, b), Math.max(a, b)];
        o.ganz = f.ganz === true;
      }
      return o;
    });
    if (p.ablauf !== 'spiele' && !p.felder.some(f => RECHENBAR.includes(f.typ))) F.push('felder: mindestens ein auswertbares Feld nötig');
    if (p.ablauf === 'bewerten' && p.felder.some(f => !['skala', 'janein', 'text'].includes(f.typ))) F.push('bewerten: nur Felder vom Typ skala, janein oder text');

    const w = obj(r.wertung), W = p.wertung = {};
    W.name = txt(w.name, 40) || 'Punkte'; W.einheit = txt(w.einheit, 20);
    W.format = eins(w.format, ['zahl', 'zeit', 'uhrzeit'], 'wertung.format', 'zahl');
    W.richtung = eins(w.richtung, ['hoch', 'niedrig'], 'wertung.richtung', 'hoch');
    if (p.ablauf === 'spiele') {
      const s = obj(w.spielpunkte);
      W.spielpunkte = { sieg: num(s.sieg, 1, 10, 3), unentschieden: s.unentschieden == null ? null : num(s.unentschieden, 0, 10, 1), niederlage: num(s.niederlage, 0, 10, 0) };
      W.rueckspiel = w.rueckspiel === true; W.aggregat = 'summe'; W.richtung = 'hoch'; W.format = 'zahl'; W.formel = '';
    } else {
      W.formel = txt(w.formel, 400);
      W.aggregat = p.ablauf === 'bewerten' ? 'schnitt' : p.ablauf === 'tippen' ? 'summe' : eins(w.aggregat, AGG, 'wertung.aggregat');
      pruefeFormel(W.formel, p, 'wertung.formel', F);
      if (['serie', 'durchhalten'].includes(W.aggregat) && !['taeglich', 'woechentlich'].includes(p.takt)) F.push(`${W.aggregat} braucht takt taeglich oder woechentlich`);
      if (['serie', 'durchhalten', 'anzahl'].includes(W.aggregat)) W.format = 'zahl';
    }
    const z = r.ziel && typeof r.ziel === 'object' ? r.ziel : null;
    p.ziel = null;
    if (z && p.ablauf === 'eintragen') {
      if (!Number.isFinite(+z.wert) || z.wert === null) F.push('ziel.wert fehlt');
      p.ziel = { wert: num(z.wert, -1e7, 1e7, 1), art: eins(z.art, ['erster', 'jeder', 'gemeinsam'], 'ziel.art') };
      if (p.ziel.art !== 'jeder' && W.richtung === 'niedrig') F.push('ziel.art erster/gemeinsam geht nur mit richtung hoch');
      if (p.ziel.art === 'gemeinsam' && W.aggregat !== 'summe' && W.aggregat !== 'anzahl') F.push('ziel.art gemeinsam braucht aggregat summe oder anzahl');
    }
    const h = r.handicap && typeof r.handicap === 'object' ? r.handicap : null;
    p.handicap = null;
    if (h && p.ablauf === 'eintragen' && !p.ziel) {
      const t = arr(h.typisch), a = num(t[0], 0.01, 1e7, null), b = num(t[1], 0.01, 1e7, null);
      if (a == null || b == null) F.push('handicap.typisch [von, bis] fehlt');
      p.handicap = { frage: txt(h.frage, 120) || 'Was schaffst du normalerweise?', einheit: txt(h.einheit, 20), typisch: [Math.min(a || 1, b || 1), Math.max(a || 1, b || 1)] };
    }
    const n = obj(r.nachweis);
    p.nachweis = { art: eins(n.art, ['keiner', 'ehrenwort', 'foto', 'screenshot', 'zeuge', 'quelle'], 'nachweis.art', 'keiner'), text: txt(n.text, 120), pruefung: eins(n.pruefung, ['einspruch', 'bestaetigung'], 'nachweis.pruefung', 'einspruch') };
    // Wer beim Bewerten dabei war, braucht keinen Beleg
    if (p.bewertung && p.bewertung.vor_ort && p.nachweis.art !== 'keiner') p.nachweis = { art: 'keiner', text: 'Alle, die bewerten, sind selbst dabei', pruefung: 'einspruch' };
    p.regeln = arr(r.regeln).map(x => txt(x, 160)).filter(Boolean).slice(0, 6);
    if (!p.regeln.length) F.push('regeln fehlen');
    p.einsatz = txt(r.einsatz, 80) || 'Ehre';
    p.zahler = eins(r.zahler, ['letzter', 'alle'], 'zahler', 'letzter');
    p.siegertitel = txt(r.siegertitel, 40) || 'Sieger';
    p.auszeichnungen = p.ablauf !== 'eintragen' ? [] : arr(r.auszeichnungen).slice(0, 3).map((a, k) => {
      a = obj(a);
      const o = { titel: txt(a.titel, 50), formel: txt(a.formel, 200), aggregat: eins(a.aggregat, AGG, `Auszeichnung ${k + 1}, aggregat`), richtung: eins(a.richtung, ['hoch', 'niedrig'], `Auszeichnung ${k + 1}, richtung`, 'hoch'), einheit: txt(a.einheit, 20), format: eins(a.format, ['zahl', 'zeit', 'uhrzeit'], `Auszeichnung ${k + 1}, format`, 'zahl') };
      pruefeFormel(o.formel, p, `Auszeichnung ${k + 1}`, F);
      return o;
    }).filter(a => a.titel);
    p.annahmen = arr(r.annahmen).slice(0, 4).map(a => ({ text: txt(obj(a).text, 160), alternativen: arr(obj(a).alternativen).map(x => txt(x, 60)).filter(Boolean).slice(0, 3) })).filter(a => a.text);
    return { plan: p, fehler: [...new Set(F)].slice(0, 12) };
  }

  function pruefeFormel(formel, p, wo, F) {
    if (!formel) return F.push(`${wo} fehlt`);
    try {
      const e = parse(formel);
      const felder = Object.fromEntries(p.felder.flatMap(f => (p.ablauf === 'tippen' ? [['tipp_' + f.id, f], ['ergebnis_' + f.id, f]] : [[f.id, f]])));
      besuche(e, n => {
        if (n.id) { if (!felder[n.id]) throw Error(`„${n.id}“ ist kein Feld, vorhanden: ${Object.keys(felder).join(', ')}`); if (!RECHENBAR.includes(felder[n.id].typ)) throw Error(`„${n.id}“ ist nicht auswertbar`); }
        if (n.op) for (const [x, y] of [[n.a, n.b], [n.b, n.a]]) if (x.id && 'str' in y && felder[x.id] && felder[x.id].typ === 'auswahl' && !felder[x.id].optionen.includes(y.str)) throw Error(`„${y.str}“ ist keine Option von ${x.id}`);
      });
      const w = Object.fromEntries(p.felder.map(f => [f.id, f.typ === 'auswahl' ? (f.optionen || [''])[0] : 1]));
      if (typeof rechne(e, p.ablauf === 'tippen' ? tippEnv(p, w, w) : umgebung(p, w)) !== 'number') throw Error('Ergebnis muss eine Zahl sein');
    } catch (e) { F.push(`${wo}: ${e.message}`); }
  }

  // ---------- Auswerten ----------
  const umgebung = (p, w) => Object.fromEntries(p.felder.filter(f => RECHENBAR.includes(f.typ)).map(f => [f.id, f.typ === 'auswahl' ? String(w[f.id] ?? '') : +w[f.id] || 0]));
  const tippEnv = (p, t, e) => { const a = umgebung(p, t), b = umgebung(p, e), o = {}; for (const k in a) { o['tipp_' + k] = a[k]; o['ergebnis_' + k] = b[k]; } return o; };
  const runde = (p, tag) => (p.takt === 'einmalig' ? 1 : p.takt === 'woechentlich' ? Math.ceil(tag / 7) : tag);
  const runden = p => runde(p, p.dauer_tage);
  const zaehlt = (p, e) => e.status !== 'bestritten' && (p.nachweis.pruefung !== 'bestaetigung' || e.status === 'ok');

  function sammle(p, liste, agg, formel) {
    if (!liste.length) return null;
    const v = liste.map(e => wert(formel, umgebung(p, e.werte)));
    const sum = () => r6(v.reduce((a, b) => a + b, 0));
    if (agg === 'summe') return sum();
    if (agg === 'schnitt') return r6(sum() / v.length);
    if (agg === 'maximum') return Math.max(...v);
    if (agg === 'minimum') return Math.min(...v);
    if (agg === 'letzter') return v[v.length - 1];
    if (agg === 'veraenderung') return v.length < 2 ? null : r6(v[v.length - 1] - v[0]);
    if (agg === 'anzahl') return v.filter(x => x > 0).length;
    // Serien: eine Runde ist geschafft, wenn alle ihre Einträge zusammen über 0 liegen und keiner ein Fehlschlag ist
    const R = new Map();
    liste.forEach((e, i) => { const k = runde(p, e.tag); R.set(k, (R.has(k) ? R.get(k) : true) && v[i] > 0); });
    let best = 0, lauf = 0;
    for (let k = 1; k <= runden(p); k++) { if (R.get(k)) best = Math.max(best, ++lauf); else { if (agg === 'durchhalten') break; lauf = 0; } }
    return best;
  }
  const paarungen = (p, S) => { const o = []; for (let r = 0; r < (p.wertung.rueckspiel ? 2 : 1); r++) S.forEach((a, i) => S.slice(i + 1).forEach(b => o.push(r ? { key: `${b.id}-${a.id}`, a: b.id, b: a.id } : { key: `${a.id}-${b.id}`, a: a.id, b: b.id }))); return o; };

  // Termine einer Bewertungs-Challenge, gleichmäßig über die Dauer verteilt. Ein selbst gewählter Tag (s.termin) geht vor.
  function termine(p, S) {
    if (!p.bewertung || p.bewertung.modus === 'jederzeit') return [];
    if (p.bewertung.modus === 'gemeinsam') return [{ p: null, tag: (S[0] && S[0].termin) || p.dauer_tage }];
    return S.map((s, i) => ({ p: s.id, tag: s.termin || Math.max(1, Math.round((i + 1) * p.dauer_tage / S.length)) }));
  }
  // Wen kann diese Person heute bewerten? Erst nach dem Termin, nie sich selbst, jede Person einmal.
  function bewertbar(p, S, E, wer, tag) {
    const T = termine(p, S);
    return S.filter(z => z.id !== wer && !E.some(e => e.p === wer && e.fuer === z.id) && (!T.length || T.some(t => (t.p === null || t.p === z.id) && t.tag <= tag)));
  }

  // S: [{id,name,basis}], E: Einträge in zeitlicher Reihenfolge, tag: heutiger Tag, ende: abgerechnet?
  function auswerten(p, S, E, tag, ende) {
    const W = p.wertung, out = { fertig: false, verdeckt: false, summe: null, zielErreicht: false };
    let rows;
    if (p.ablauf === 'eintragen') {
      const gut = E.filter(e => zaehlt(p, e));
      rows = S.map(s => {
        const L = gut.filter(e => e.p === s.id), roh = sammle(p, L, W.aggregat, W.formel);
        const x = { p: s.id, n: L.length, roh, wert: roh != null && p.handicap && s.basis > 0 ? r6(roh / s.basis * 100) : roh };
        if (W.aggregat === 'durchhalten') { const jetzt = runde(p, tag), heute = L.some(e => runde(p, e.tag) === jetzt); x.raus = (roh || 0) < (heute || ende ? jetzt : jetzt - 1); }
        if (p.ziel && p.ziel.art !== 'gemeinsam') {
          x.ziel = roh != null && (W.richtung === 'hoch' ? roh >= p.ziel.wert : roh <= p.ziel.wert);
          if (x.ziel && p.ziel.art === 'erster') for (let k = 1; k <= L.length; k++) if (sammle(p, L.slice(0, k), W.aggregat, W.formel) >= p.ziel.wert) { x.wann = E.indexOf(L[k - 1]); break; }
        }
        return x;
      });
      if (p.ziel && p.ziel.art === 'gemeinsam') { out.summe = r6(rows.reduce((a, x) => a + (x.roh || 0), 0)); out.zielErreicht = out.fertig = out.summe >= p.ziel.wert; }
      if (p.ziel && p.ziel.art === 'erster') out.fertig = out.zielErreicht = rows.some(x => x.ziel);
      if (W.aggregat === 'durchhalten') out.fertig = rows.filter(x => !x.raus).length === 0;
    } else if (p.ablauf === 'bewerten') {
      rows = S.map(s => { const L = E.filter(e => e.fuer === s.id && e.p !== s.id); return { p: s.id, n: L.length, wert: sammle(p, L, 'schnitt', W.formel) }; });
      out.offen = S.length * (S.length - 1) - E.length; out.fertig = out.offen <= 0; out.verdeckt = !ende && !out.fertig;
    } else if (p.ablauf === 'tippen') {
      const erg = new Map(E.filter(e => e.art === 'ergebnis').map(e => [runde(p, e.tag), e]));
      rows = S.map(s => { let sum = 0, n = 0; for (const e of E) if (e.art === 'tipp' && e.p === s.id) { const g = erg.get(runde(p, e.tag)); if (g) { sum += wert(W.formel, tippEnv(p, e.werte, g.werte)); n++; } } return { p: s.id, n, wert: n ? r6(sum) : null }; });
      out.fertig = erg.size >= runden(p);
    } else {
      rows = S.map(s => ({ p: s.id, n: 0, wert: 0, diff: 0 }));
      const R = Object.fromEntries(rows.map(x => [x.p, x])), sp = W.spielpunkte;
      for (const e of E) { const a = R[e.a], b = R[e.b], d = e.ta - e.tb; a.n++; b.n++; a.diff += d; b.diff -= d; a.wert += d > 0 ? sp.sieg : d < 0 ? sp.niederlage : sp.unentschieden || 0; b.wert += d < 0 ? sp.sieg : d > 0 ? sp.niederlage : sp.unentschieden || 0; }
      out.fertig = E.length >= paarungen(p, S).length;
    }
    const vz = W.richtung === 'hoch' ? -1 : 1;
    const vgl = (a, b) => (a.wann ?? 1e9) - (b.wann ?? 1e9) || (a.wert == null) - (b.wert == null) || (a.wert == null ? 0 : vz * (a.wert - b.wert)) || (b.diff || 0) - (a.diff || 0);
    rows.sort(vgl);
    rows.forEach((x, i) => { x.rang = i && vgl(rows[i - 1], x) === 0 ? rows[i - 1].rang : i + 1; });
    if (out.verdeckt) { const pos = S.map(s => s.id); rows.sort((a, b) => pos.indexOf(a.p) - pos.indexOf(b.p)); } // Reihenfolge darf nichts verraten
    out.rows = rows;
    const da = rows.filter(x => x.wert != null);
    if (p.ziel && p.ziel.art === 'gemeinsam') { out.sieger = out.zielErreicht ? S.map(s => s.id) : []; out.zahler = out.zielErreicht ? [] : S.map(s => s.id); }
    else if (p.ziel && p.ziel.art === 'jeder') { out.sieger = rows.filter(x => x.ziel).map(x => x.p); out.zahler = rows.filter(x => !x.ziel).map(x => x.p); }
    else {
      out.sieger = da.filter(x => x.rang === 1 && (!p.ziel || x.ziel)).map(x => x.p);
      const rest = rows.filter(x => !out.sieger.includes(x.p)), letzter = rest.length ? rest[rest.length - 1].rang : 0;
      out.zahler = !out.sieger.length ? [] : p.zahler === 'alle' ? rest.map(x => x.p) : rest.filter(x => x.rang === letzter).map(x => x.p);
    }
    out.preise = p.auszeichnungen.map(a => {
      const v = S.map(s => ({ p: s.id, w: sammle(p, E.filter(e => e.p === s.id && zaehlt(p, e)), a.aggregat, a.formel) })).filter(x => x.w != null);
      if (!v.length) return null;
      const best = (a.richtung === 'hoch' ? Math.max : Math.min)(...v.map(x => x.w));
      return { ...a, wert: best, wer: v.filter(x => x.w === best).map(x => x.p) };
    }).filter(Boolean);
    return out;
  }
  // Darf diese Person jetzt noch eintragen?
  function frei(p, E, wer, tag) {
    if (p.ablauf === 'tippen') { const r = runde(p, tag); return !E.some(e => runde(p, e.tag) === r && (e.art === 'ergebnis' || (e.art === 'tipp' && e.p === wer))); }
    if (p.max_pro_takt == null) return true;
    return E.filter(e => e.p === wer && runde(p, e.tag) === runde(p, tag)).length < p.max_pro_takt;
  }
  // Eingegebene Werte gegen die Felder des Bauplans prüfen. Wirft mit einem Satz für Menschen.
  function pruefeWerte(p, roh) {
    const w = obj(roh), out = {};
    for (const f of p.felder) {
      let v = Object.hasOwn(w, f.id) ? w[f.id] : null;
      if (v === null || v === undefined || v === '') { if (f.pflicht) throw Error(`Bitte „${f.name}“ ausfüllen.`); continue; }
      if (f.typ === 'text') { out[f.id] = txt(v, 200); continue; }
      if (f.typ === 'auswahl') { if (!f.optionen.includes(v)) throw Error(`Bitte bei „${f.name}“ etwas auswählen.`); out[f.id] = v; continue; }
      if (typeof v !== 'number' || !Number.isFinite(v)) throw Error(`„${f.name}“ ist keine gültige Zahl.`);
      const [lo, hi] = f.typ === 'janein' ? [0, 1] : f.typ === 'foto' ? [1, 1] : f.typ === 'skala' ? [f.von, f.bis] : [f.min, f.max];
      if (v < lo || v > hi) throw Error(`„${f.name}“ liegt außerhalb des erlaubten Bereichs.`);
      if ((f.typ !== 'zahl' || f.ganz) && v % 1) throw Error(`„${f.name}“ bitte als ganze Zahl.`);
      out[f.id] = v;
    }
    return out;
  }
  // Darf dieser Eintrag heute so gemacht werden? Liefert den sauberen Eintrag oder wirft.
  function pruefeEintrag(p, S, E, wer, roh, heute) {
    const r = obj(roh), t = Number.isInteger(r.tag) ? r.tag : heute;
    if (heute < 1) throw Error('Die Challenge hat noch nicht begonnen.');
    if (p.ablauf === 'spiele') {
      const x = paarungen(p, S).find(y => y.key === r.key);
      if (!x) throw Error('Diese Partie gibt es nicht.');
      if (E.some(e => e.key === x.key)) throw Error('Diese Partie ist schon eingetragen.');
      if (![r.ta, r.tb].every(n => Number.isInteger(n) && n >= 0 && n <= 999)) throw Error('Bitte beide Ergebnisse als ganze Zahl eintragen.');
      if (r.ta === r.tb && p.wertung.spielpunkte.unentschieden == null) throw Error('Ein Unentschieden gibt es hier nicht.');
      return { art: 'spiel', ...x, ta: r.ta, tb: r.tb, tag: heute, runde: 0, werte: {} };
    }
    if (p.ablauf === 'bewerten') {
      if (!bewertbar(p, S, E, wer, heute).some(z => z.id === r.fuer)) throw Error('Diese Bewertung geht noch nicht oder ist schon abgegeben.');
      return { art: 'bewertung', fuer: r.fuer, tag: heute, runde: 0, werte: pruefeWerte(p, r.werte) };
    }
    if (p.ablauf === 'tippen') {
      if (t < 1 || t > p.dauer_tage || t > heute) throw Error('Diese Runde ist noch nicht dran.');
      const k = runde(p, t), da = E.some(e => e.art === 'ergebnis' && runde(p, e.tag) === k);
      if (da) throw Error('Das Ergebnis dieser Runde steht schon fest.');
      if (r.art === 'ergebnis') return { art: 'ergebnis', tag: t, runde: k, werte: pruefeWerte(p, r.werte) };
      if (heute > p.dauer_tage || k !== runde(p, heute)) throw Error('Für diese Runde kann nicht mehr getippt werden.');
      if (!frei(p, E, wer, heute)) throw Error('Dein Tipp für diese Runde ist schon drin.');
      return { art: 'tipp', tag: heute, runde: k, werte: pruefeWerte(p, r.werte) };
    }
    if (t < 1 || t > p.dauer_tage || t > heute || t < heute - 1) throw Error('Eintragen geht für heute und gestern.');
    if (!frei(p, E, wer, t)) throw Error(p.takt === 'woechentlich' ? 'Für diese Woche ist schon alles eingetragen.' : p.takt === 'taeglich' ? 'Für diesen Tag ist schon alles eingetragen.' : 'Du hast schon alles eingetragen.');
    return { art: 'eintrag', tag: t, runde: runde(p, t), werte: pruefeWerte(p, r.werte) };
  }
  // Darf abgerechnet werden? ende: letzter Tag als Nummer, jetzt: Zeitstempel in ms.
  function abrechenbar(p, S, E, heute, ende, jetzt) {
    if (heute > ende + 1) return { ok: true };
    const r = auswerten(p, S, E, p.ablauf === 'eintragen' ? Math.max(1, heute - 1) : heute, false); // gestern darf noch nachgetragen werden
    if (!r.fertig) return { ok: false, warum: 'Abrechnen geht ab dem zweiten Tag nach dem Ende oder sobald das Ergebnis feststeht.' };
    if (p.ablauf === 'eintragen' && E.length && jetzt - Date.parse(E[E.length - 1].zeit) < 864e5) return { ok: false, warum: 'Das Ergebnis steht. Bis 24 Stunden nach dem letzten Eintrag kann noch jemand Einspruch erheben, dann wird abgerechnet.' };
    return { ok: true };
  }
  root.WGEngine = { pruefeWerte, pruefeEintrag, abrechenbar, pruefe, auswerten, frei, runde, runden, paarungen, termine, bewertbar, wert, umgebung, tippEnv, parse, RECHENBAR };
})(typeof globalThis !== 'undefined' ? globalThis : self);
