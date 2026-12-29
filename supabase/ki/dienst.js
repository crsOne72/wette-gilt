/* Der KI-Dienst: läuft als Supabase Edge Function „ki“.
   Baut Baupläne mit OpenAI, beantwortet den Regel-Chat, prüft Einträge und rechnet ab.
   Secrets in Supabase: OPENAI_API_KEY (ohne ihn läuft alles außer Bauen und Chat),
   optional OPENAI_MODEL und KI_TAGESLIMIT (Anfragen aller Nutzer in 24 Stunden). */
const E = globalThis.WGEngine, env = k => Deno.env.get(k) || '';
const BASIS = env('SUPABASE_URL');
const geheim = () => { try { const k = JSON.parse(env('SUPABASE_SECRET_KEYS')); const v = k.default || Object.values(k)[0]; if (v) return v; } catch (_) { /* alte Schlüssel */ } return env('SUPABASE_SERVICE_ROLE_KEY'); };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const antwort = (daten, status = 200) => new Response(JSON.stringify(daten), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
class Hinweis extends Error {} // Text ist für Menschen gedacht und darf in die App

async function wer(req) {
  const auth = req.headers.get('Authorization') || '';
  if (!/^Bearer .+/.test(auth)) return null;
  const r = await fetch(BASIS + '/auth/v1/user', { headers: { Authorization: auth, apikey: req.headers.get('apikey') || geheim() } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u.id : null;
}
async function db(name, args) {
  const k = geheim(), h = { apikey: k, 'Content-Type': 'application/json' };
  if (k.startsWith('ey')) h.Authorization = 'Bearer ' + k; // nur die alten Schlüssel sind JWTs
  const r = await fetch(`${BASIS}/rest/v1/rpc/${name}`, { method: 'POST', headers: h, body: JSON.stringify(args) });
  const t = await r.text(), d = t ? JSON.parse(t) : null;
  if (r.ok) return d;
  if (d && d.code === 'P0001') throw new Hinweis(d.message); // raise exception aus ki.sql
  throw Error(`${name}: ${t}`);
}

// ---------- OpenAI ----------
async function openai(nachrichten) {
  const r = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST', signal: AbortSignal.timeout(60000),
    headers: { Authorization: 'Bearer ' + env('OPENAI_API_KEY'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: env('OPENAI_MODEL') || 'gpt-6.1-terra', input: nachrichten, text: { format: { type: 'json_object' } }, reasoning: { effort: 'low' }, max_output_tokens: 9000, store: false })
  });
  if (!r.ok) {
    console.error('OpenAI', r.status, (await r.text()).slice(0, 500));
    throw new Hinweis(r.status === 401 ? 'Der OpenAI-Schlüssel wird nicht angenommen.' : r.status === 429 ? 'Die KI ist gerade ausgelastet oder das Guthaben ist aufgebraucht. Versuch es später noch einmal.' : 'Die KI antwortet gerade nicht. Versuch es bitte noch einmal.');
  }
  const d = await r.json(), teile = (d.output || []).flatMap(x => (x.type === 'message' ? x.content || [] : []));
  if (teile.some(x => x.type === 'refusal')) throw new Hinweis('Dabei möchte die KI nicht helfen. Formuliere es bitte anders.');
  const t = teile.filter(x => x.type === 'output_text').map(x => x.text).join('');
  try { return { text: t, json: JSON.parse(t) }; } catch (_) { console.error('Kein JSON', d.status, JSON.stringify(d.incomplete_details)); throw new Hinweis('Die KI hat sich verhaspelt. Versuch es bitte noch einmal.'); }
}
// Fragt die KI und lässt sie einen fehlerhaften Bauplan genau einmal nachbessern
async function frage(anleitung, text, hole) {
  const n = [{ role: 'developer', content: anleitung }, { role: 'user', content: text }];
  let a = await openai(n), plan = hole(a.json);
  if (!plan) return { roh: a.json, q: null };
  let q = E.pruefe(plan);
  if (q.fehler.length) {
    a = await openai([...n, { role: 'assistant', content: a.text }, { role: 'user', content: `Das Rechenwerk meldet Fehler:\n- ${q.fehler.join('\n- ')}\nGib deine vollständige Antwort korrigiert noch einmal aus, im selben Format, nur JSON.` }]);
    plan = hole(a.json); q = plan ? E.pruefe(plan) : null;
    if (q && q.fehler.length) console.error('Bauplan fehlerhaft', q.fehler);
  }
  return { roh: a.json, q };
}
const ki = () => { if (!env('OPENAI_API_KEY')) throw new Hinweis('Die KI ist noch nicht eingerichtet.'); };
async function zaehle(user, art) { const n = await db('ki_zaehlen', { p_user: user, p_art: art, p_gesamt: +env('KI_TAGESLIMIT') || 200 }); if (n) throw new Hinweis(n); }

// ---------- Challenge laden ----------
const berlin = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
const tage = (von, bis) => Math.round((Date.parse(bis) - Date.parse(von)) / 864e5);
async function lade(user, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new Hinweis('Diese Challenge gibt es nicht.');
  const c = await db('ki_laden', { p_user: user, p_bet: id });
  if (!c) throw new Hinweis('Diese Challenge gibt es nicht.');
  c.plan = E.pruefe(c.plan).plan;
  c.heute = c.start_date ? tage(c.start_date, berlin()) + 1 : 0;
  c.leute = c.mitglieder.map(m => ({ id: m.id, basis: m.basis == null ? null : +m.basis, termin: m.termin ? tage(c.start_date, m.termin) + 1 : null }));
  return c;
}
// Der Stand kann sich zwischen Laden und Schreiben ändern. Dann von vorn, höchstens achtmal.
async function sicher(tun) { for (let i = 0; i < 8; i++) { if (await tun()) return; await new Promise(r => setTimeout(r, 50 + Math.random() * 150)); } throw new Hinweis('Gerade tragen mehrere gleichzeitig ein. Versuch es bitte noch einmal.'); }

const AKTIONEN = {
  status: async () => ({ ki: !!env('OPENAI_API_KEY') }),

  async bauen(user, d) {
    ki();
    const satz = String(d.satz || '').trim().slice(0, 600);
    if (satz.length < 6) throw new Hinweis('Schreib kurz, worum es geht.');
    await zaehle(user, 'bauen');
    const { roh, q } = await frage(globalThis.WG_PROMPT, `Heute ist der ${berlin()}.\n\nSATZ DES MENSCHEN:\n${satz}`, x => (x && x.abgelehnt ? null : x || {}));
    if (!q) return { abgelehnt: String((roh && roh.abgelehnt) || 'Daraus kann ich keine Challenge bauen.').slice(0, 300), vorschlag: String((roh && roh.vorschlag) || '').slice(0, 200) };
    if (q.fehler.length) throw new Hinweis('Daraus ist kein sauberer Bauplan geworden. Formuliere den Satz etwas genauer.');
    return { plan: q.plan };
  },

  async anlegen(user, d) {
    const q = E.pruefe(d.plan);
    if (q.fehler.length) throw new Hinweis('Der Bauplan ist nicht vollständig: ' + q.fehler[0]);
    return { id: await db('ki_anlegen', { p_user: user, p_satz: String(d.satz || '').slice(0, 600), p_plan: q.plan }) };
  },

  async reden(user, d) {
    ki();
    const text = String(d.text || '').trim().slice(0, 400), c = await lade(user, d.bet);
    if (!text) throw new Hinweis('Schreib zuerst eine Nachricht.');
    if (c.status !== 'offen') throw new Hinweis('Seit dem Start stehen die Regeln fest.');
    await zaehle(user, 'reden');
    // Namen gehen nicht an OpenAI, nur Rollen
    const rolle = id => (id === c.creator ? 'Person, die die Challenge angelegt hat' : 'Mitspieler ' + (c.mitglieder.findIndex(m => m.id === id) + 1 || '(ausgestiegen)'));
    const bisher = c.chat.map(m => `${m.von === 'ki' ? 'Du (KI)' : m.von === 'info' ? 'Hinweis der App' : rolle(m.user)}: ${m.von === 'info' ? m.text.replace(/^.*(?= (ist dagegen|hat den Vorschlag))/, 'Jemand') : m.text}`).join('\n');
    const { roh, q } = await frage(globalThis.WG_PROMPT + '\n\n' + globalThis.WG_CHAT, `Heute ist der ${berlin()}. Dabei sind bisher ${c.mitglieder.length} Personen.\n\nURSPRÜNGLICHER SATZ:\n${c.satz}\n\n${c.antrag ? 'OFFENER VORSCHLAG, über den gerade abgestimmt wird (darauf aufbauen)' : 'GELTENDER BAUPLAN'}:\n${JSON.stringify(c.antrag || c.plan)}\n\nBISHERIGER CHAT:\n${bisher || '(noch leer)'}\n\nNEUE NACHRICHT von ${rolle(user)}:\n${text}`, x => (x && x.plan && typeof x.plan === 'object' ? x.plan : null));
    let sagt = String((roh && roh.antwort) || '').trim().slice(0, 600), plan = null;
    if (q && q.fehler.length) sagt = 'Das konnte ich nicht sauber einbauen. Sag es bitte noch einmal anders. Die Regeln bleiben, wie sie sind.';
    else if (q && q.plan.personen.max < c.mitglieder.length) sagt = `Das geht nicht, ihr seid schon ${c.mitglieder.length} Personen. Die Regeln bleiben, wie sie sind.`;
    else if (q && JSON.stringify(q.plan) !== JSON.stringify(c.plan)) plan = q.plan;
    await db('ki_chat_schreiben', { p_user: user, p_bet: d.bet, p_stand: c.stand, p_text: text, p_antwort: sagt || (plan ? 'Ich habe einen Vorschlag gemacht.' : 'Dazu habe ich gerade keine Antwort.'), p_plan: plan });
    return { ok: true };
  },

  async eintragen(user, d) {
    await sicher(async () => {
      const c = await lade(user, d.bet);
      if (c.status !== 'aktiv') throw new Hinweis('Diese Challenge läuft gerade nicht.');
      let e;
      try { e = E.pruefeEintrag(c.plan, c.leute, c.eintraege, user, d.eintrag, c.heute); } catch (x) { throw new Hinweis(x.message); }
      return db('ki_eintragen', { p_user: user, p_bet: d.bet, p_stand: c.stand, p_e: e });
    });
    return { ok: true };
  },

  async abrechnen(user, d) {
    await sicher(async () => {
      const c = await lade(user, d.bet);
      if (c.status !== 'aktiv') throw new Hinweis('Diese Challenge ist nicht aktiv.');
      const frist = E.abrechenbar(c.plan, c.leute, c.eintraege, c.heute, tage(c.start_date, c.end_date) + 1, Date.now());
      if (!frist.ok) throw new Hinweis(frist.warum);
      const r = E.auswerten(c.plan, c.leute, c.eintraege, c.heute, true);
      return db('ki_abschliessen', { p_user: user, p_bet: d.bet, p_stand: c.stand, p_plaetze: Object.fromEntries(r.rows.map(x => [x.p, x.rang])), p_sieger: r.sieger, p_zahler: r.zahler });
    });
    return { ok: true };
  }
};

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const user = await wer(req);
    if (!user) return antwort({ fehler: 'Bitte melde dich neu an.' }, 401);
    if (+(req.headers.get('content-length') || 0) > 60000) return antwort({ fehler: 'Das ist zu lang.' });
    const d = await req.json().catch(() => null);
    if (!d || !Object.hasOwn(AKTIONEN, d.aktion)) return antwort({ fehler: 'Unbekannte Anfrage.' }, 400);
    return antwort(await AKTIONEN[d.aktion](user, d));
  } catch (e) {
    if (e instanceof Hinweis) return antwort({ fehler: e.message });
    console.error(e);
    return antwort({ fehler: 'Das hat nicht geklappt. Versuch es bitte noch einmal.' });
  }
});
