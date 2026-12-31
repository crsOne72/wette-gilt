// Wette gilt. – App-Logik
// Läuft ohne Build-Schritt. Daten über Supabase oder, ohne Konfiguration, im Demo-Modus.
(() => {
'use strict';

const CFG = window.WG_CONFIG || {};
const TPL = window.WG_TEMPLATES || [];
const STAKES = window.WG_STAKES || [];
const QS = new URLSearchParams(location.search);
const DEMO = !(CFG.supabaseUrl && CFG.supabaseAnonKey) || QS.get('demo') === '1';
const PENDING = 'wettegilt.pending';

// ------------------------------------------------------------ Hilfen
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const pd = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fmt = s => (s instanceof Date ? s : pd(s)).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtS = s => new Date(s).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
const n1 = x => (Math.round((+x || 0) * 10) / 10).toLocaleString('de-DE');
const daysLeft = s => Math.round((pd(s) - today()) / 864e5);
const when = t => { const m = Math.round((Date.now() - new Date(t)) / 6e4), d = Math.round(m / 1440); return m < 1 ? 'gerade eben' : m < 60 ? `vor ${m} Min.` : m < 1440 ? `vor ${Math.round(m / 60)} Std.` : d === 1 ? 'gestern' : `vor ${d} Tagen`; };
const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }, del: k => { try { localStorage.removeItem(k); } catch (e) {} } };
const baseUrl = () => location.origin + location.pathname;
const inviteLink = code => baseUrl() + '?einladung=' + encodeURIComponent(code);

// ------------------------------------------------------------ Spiellogik (gleich wie auf dem Server)
function sums(b, entries) {
  const s = { c: 0, o: 0 };
  entries.forEach(e => {
    if (e.kind !== 'fortschritt' || e.amount == null) return;
    if (e.user_id === b.creator) s.c += +e.amount; else if (e.user_id === b.opponent) s.o += +e.amount;
  });
  // Aufgeräumt im Archiv: Es gibt nur noch die Summen
  if (b.endstand) { s.c = +b.endstand[b.creator] || 0; s.o = +b.endstand[b.opponent] || 0; }
  s.sc = s.c; s.so = s.o;
  if (b.mode === 'duell' && b.hc_type === 'prozent' && b.base_creator > 0 && b.base_opponent > 0) {
    s.sc = s.c / b.base_creator * 100; s.so = s.o / b.base_opponent * 100;
  }
  return s;
}
function winnerOf(b, s) {
  if (b.mode === 'solo') {
    const reached = (b.solo_side === 'creator' ? s.c : s.o) >= +b.target;
    return (b.solo_side === 'creator') === reached ? b.creator : b.opponent;
  }
  return s.sc > s.so ? b.creator : s.so > s.sc ? b.opponent : null;
}
// Rangliste einer Gruppe. Bei Gleichstand liegt vorn, wer seinen Stand zuerst erreicht hat.
const r6 = x => Math.round(x * 1e6) / 1e6; // 0,1 + 0,2 soll wie auf dem Server genau 0,3 sein
function ranking(b, entries) {
  const rows = (b.members || []).map(m => {
    const es = entries.filter(e => e.kind === 'fortschritt' && e.amount != null && e.user_id === m.user_id);
    const v = r6(b.endstand ? +b.endstand[m.user_id] || 0 : es.reduce((x, e) => x + +e.amount, 0));
    return { ...m, v, sc: b.hc_type === 'prozent' ? r6(v / m.base * 100) : v, last: es.length ? Math.max(...es.map(e => +new Date(e.created_at))) : Infinity };
  });
  if (b.winner) return rows.map(x => ({ ...x, rank: x.place })).sort((x, y) => x.rank - y.rank);
  const cmp = (x, y) => y.sc - x.sc || (x.last === y.last ? 0 : x.last - y.last);
  rows.sort(cmp);
  rows.forEach((x, i) => { x.rank = i && cmp(rows[i - 1], x) === 0 ? rows[i - 1].rank : i + 1; });
  return rows;
}
// Fortschritt in Gruppen: bis einen Tag nach dem Ende, danach nur noch Sprüche
const canTrack = b => b.status === 'aktiv' && (api.demo || b.mode !== 'gruppe' || today() < addDays(pd(b.end_date), 2));
function canSettle(b, s) {
  if (b.status !== 'aktiv') return { ok: false, why: '' };
  if (api.demo) return { ok: true, why: '' };
  if (b.mode === 'gruppe') {
    const first = addDays(pd(b.end_date), 2);
    return today() >= first ? { ok: true } : { ok: false, why: `Abrechnen geht ab ${fmt(first)}. Der Tag davor ist zum Nachtragen da.` };
  }
  const from = fmt(addDays(pd(b.end_date), 1));
  const after = today() > pd(b.end_date);
  if (b.mode === 'solo') {
    const reached = (b.solo_side === 'creator' ? s.c : s.o) >= +b.target;
    return reached || after ? { ok: true } : { ok: false, why: `Abrechnen geht ab ${from} oder sobald das Ziel erreicht ist.` };
  }
  return after ? { ok: true } : { ok: false, why: `Abrechnen geht ab ${from}.` };
}

// ------------------------------------------------------------ Anmeldung per E-Mail-Link
// Prüft die Adresse, bevor Supabase sie liest. Supabase würde bei einem abgelaufenen Link die vorhandene
// Anmeldung löschen und bei einem fremden Link ersetzen. Ein Konto ohne E-Mail wäre damit für immer weg.
function linkPruefen(url) {
  const h = new URLSearchParams(location.hash.slice(1)), s = new URLSearchParams(location.search);
  const saeubern = () => {
    ['error', 'error_code', 'error_description'].forEach(k => s.delete(k));
    history.replaceState(null, '', location.pathname + (String(s) ? '?' + s : ''));
  };
  const code = h.get('error_code') || s.get('error_code') || h.get('error') || s.get('error');
  if (code) { saeubern(); return { fehler: code === 'otp_expired' ? 'Der Link aus der E-Mail ist abgelaufen oder wurde schon benutzt. Lass dir einfach einen neuen schicken.' : 'Der Link aus der E-Mail hat nicht funktioniert. Lass dir einfach einen neuen schicken.' }; }
  const access_token = h.get('access_token'), refresh_token = h.get('refresh_token');
  if (!access_token || !refresh_token) return {};
  try {
    const alt = JSON.parse(store.get('sb-' + new URL(url).hostname.split('.')[0] + '-auth-token'));
    const neu = JSON.parse(atob(access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (alt && alt.user && alt.user.is_anonymous && alt.user.id !== neu.sub) { saeubern(); return { wechsel: { access_token, refresh_token, exp: neu.exp } }; }
  } catch (e) {}
  return {};
}
const mailFehler = e => {
  const c = e.code || '', m = e.message || '';
  if (c === 'email_exists') return 'Diese Adresse gehört schon zu einem anderen Konto. Zwei Konten lassen sich nicht zusammenlegen. Nimm bitte eine andere Adresse.';
  if (/rate_limit/.test(c) || /rate limit|security purposes/i.test(m)) return 'Gerade wurden zu viele E-Mails verschickt. Warte bitte etwas und versuch es dann noch einmal.';
  if (c === 'email_address_not_authorized' || /not authorized|sending .*email/i.test(m)) return 'Die E-Mail konnte nicht verschickt werden. Der E-Mail-Versand ist noch nicht richtig eingerichtet (siehe README, Schritt 6).';
  if (/invalid/.test(c) || /invalid/i.test(m)) return 'Diese E-Mail-Adresse wird nicht angenommen. Bitte prüf die Schreibweise.';
  return m || 'Das hat nicht geklappt. Versuch es bitte noch einmal.';
};
const mailOk = v => /^\S+@\S+\.\S+$/.test(v);
const postfach = (email, danach) => `<h2>Schau in dein Postfach</h2><p>Wir haben einen Link an <b>${esc(email)}</b> geschickt. ${danach}</p><p class="mut small">Nichts angekommen? Schau im Spam-Ordner nach oder lade die Seite neu und versuch es noch einmal.</p>`;

// ------------------------------------------------------------ Datenzugriff: Supabase
function supaApi() {
  if (!window.supabase || !window.supabase.createClient) throw new Error('Supabase konnte nicht geladen werden. Bitte Internetverbindung prüfen.');
  const url = String(CFG.supabaseUrl).trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const link = linkPruefen(url); // muss vor createClient laufen
  const sb = window.supabase.createClient(url, String(CFG.supabaseAnonKey).trim());
  const q = async p => { const { data, error } = await p; if (error) throw Object.assign(new Error(error.message), { code: error.code }); return data; };
  const BET = '*, c:profiles!bets_creator_fkey(name), o:profiles!bets_opponent_fkey(name)';
  // Mitglieder nur laden, wenn es Gruppen gibt: So läuft die App auch ohne gruppen.sql weiter
  const withMembers = async bets => {
    const ids = bets.filter(b => b.mode === 'gruppe').map(b => b.id);
    if (!ids.length) return bets;
    const ms = await q(sb.from('members').select('*, p:profiles!members_user_id_fkey(name)').in('bet_id', ids).order('joined_at'));
    return bets.map(b => b.mode === 'gruppe' ? { ...b, members: ms.filter(m => m.bet_id === b.id).map(m => ({ ...m, name: (m.p && m.p.name) || '?' })) } : b);
  };
  // Eigene Ablage nur lesen, wenn es sie gibt: So läuft die App auch ohne archiv.sql weiter
  let ablage = false;
  const withAblage = async bets => {
    const { data, error } = await sb.from('ablage').select('bet_id,art');
    ablage = !error;
    return error ? bets : bets.map(b => ({ ...b, archiv: data.some(a => a.bet_id === b.id && a.art === 'archiv') }));
  };
  let uid = null;
  return {
    demo: false,
    kannAblegen: () => ablage,
    ablegen: (id, art) => q(sb.rpc('wette_ablegen', { p_bet: id, p_art: art })),
    // 90 Tage nach dem Ende von selbst ins Archiv. Fehlt die Funktion in der Datenbank noch, passiert nichts.
    frist: async () => { try { await sb.rpc('archiv_frist'); } catch (e) {} },
    async init(onChange) {
      const { data } = await sb.auth.getSession();
      uid = data.session ? data.session.user.id : null;
      sb.auth.onAuthStateChange((ev, s) => { const n = s ? s.user.id : null; if (n !== uid) { uid = n; onChange(); } });
      return uid;
    },
    uid: () => uid,
    link,
    // Ein abgelaufener Schlüssel würde beim Einlösen auch die bisherige Anmeldung löschen, deshalb vorher prüfen
    wechseln: async () => { if (link.wechsel.exp * 1000 < Date.now() + 1e4) throw new Error('abgelaufen'); const d = await q(sb.auth.setSession(link.wechsel)); uid = d.user.id; },
    // Die Einladung reist im Link mit, falls er in einem anderen Browser aufgeht
    login: (email, code) => q(sb.auth.signInWithOtp({ email, options: { emailRedirectTo: code ? inviteLink(code) : baseUrl() } })),
    // Hängt die E-Mail an das bestehende Konto: gleiche Kennung, alle Wetten bleiben
    async sichern(email) { const d = await q(sb.auth.updateUser({ email }, { emailRedirectTo: baseUrl() })); return d.user; },
    async konto() { const u = (await q(sb.auth.getUser())).user; return { anon: !!u.is_anonymous, email: u.email || '', offen: u.new_email || '' }; },
    async loginAnon() { const d = await q(sb.auth.signInAnonymously()); uid = d && d.user ? d.user.id : uid; return uid; },
    logout: () => q(sb.auth.signOut()),
    getProfile: () => q(sb.from('profiles').select('id,name').eq('id', uid).maybeSingle()),
    saveProfile: name => q(sb.from('profiles').upsert({ id: uid, name })),
    listBets: async () => withAblage(await withMembers(await q(sb.from('bets').select(BET).order('created_at', { ascending: false })))),
    getBet: async id => { const b = await q(sb.from('bets').select(BET).eq('id', id).maybeSingle()); return b ? (await withAblage(await withMembers([b])))[0] : null; },
    entries: id => q(sb.from('entries').select('*').eq('bet_id', id).order('created_at', { ascending: false })),
    allEntries: ids => ids.length ? q(sb.from('entries').select('bet_id,user_id,amount,kind,created_at').in('bet_id', ids).eq('kind', 'fortschritt')) : Promise.resolve([]),
    createBet: b => q(sb.from('bets').insert(b).select('id,invite_code').single()),
    cancelBet: id => q(sb.from('bets').delete().eq('id', id)),
    async getInvite(code) { const r = await q(sb.rpc('get_invite', { p_code: code })); return (r && r[0]) || null; },
    join: code => q(sb.rpc('join_bet', { p_code: code })),
    decline: code => q(sb.rpc('decline_bet', { p_code: code })),
    joinGroup: (code, base) => q(sb.rpc('join_group', { p_code: code, p_base: base })),
    leaveGroup: (id, user) => q(sb.rpc('leave_group', { p_bet: id, p_user: user })),
    startGroup: id => q(sb.rpc('start_group', { p_bet: id })),
    settleGroup: id => q(sb.rpc('settle_group', { p_bet: id })),
    addEntry: (bet_id, e) => q(sb.from('entries').insert({ bet_id, kind: e.kind, amount: e.amount ?? null, note: e.note || null })),
    deleteEntry: id => q(sb.from('entries').delete().eq('id', id)),
    settle: id => q(sb.rpc('settle_bet', { p_bet: id })),
    // Frei gebaute Challenges: Dienst (supabase/functions/ki) und Datenbank-Funktionen (supabase/ki.sql)
    async ki(aktion, daten) { const { data, error } = await sb.functions.invoke('ki', { body: { aktion, ...daten } }); if (error) throw new Error('Der Dienst ist gerade nicht erreichbar. Versuch es bitte noch einmal.'); if (data.fehler) throw new Error(data.fehler); return data; },
    kiRpc: (name, args) => q(sb.rpc(name, args)),
    debts: () => q(sb.from('debts').select('*, f:profiles!debts_from_user_fkey(name), t:profiles!debts_to_user_fkey(name), b:bets(title)').order('created_at', { ascending: false })),
    markPaid: id => q(sb.rpc('mark_paid', { p_debt: id }))
  };
}

// ------------------------------------------------------------ Datenzugriff: Demo (nur dieses Gerät)
function demoApi() {
  const K = 'wettegilt.demo.v1', ME = 'demo-me', RV = 'demo-marco', CREW = { [RV]: 'Marco (Demo)', 'demo-jule': 'Jule (Demo)', 'demo-tom': 'Tom (Demo)' };
  const iso = ms => new Date(Date.now() - ms).toISOString(), D = 864e5;
  const seed = () => ({
    profile: { id: ME, name: 'Du' }, seq: 100,
    bets: [
      { id: 'b1', invite_code: 'demo1', template: 'km-duell', title: 'Wer läuft mehr Kilometer?', mode: 'duell', unit: 'km', target: null, end_date: ymd(addDays(today(), 12)), proof: 'Screenshot aus Strava oder Garmin', stake: '1 Abendessen', rules: ['Nur Laufen zählt, kein Rad', 'Laufband zählt', 'Handicap: Gewertet wird der Anteil am eigenen Schnitt (Ersteller 60 km, Gegner 40 km)'], solo_side: null, hc_type: 'prozent', base_creator: 60, base_opponent: 40, creator: ME, opponent: RV, status: 'aktiv', winner: null, created_at: iso(18 * D) },
      { id: 'b2', invite_code: 'demo2', template: 'buecher', title: 'Bücher bis zum Stichtag', mode: 'solo', unit: 'Bücher', target: 3, end_date: ymd(addDays(today(), 40)), proof: 'Foto der letzten Seite', stake: '1 Kasten Bier', rules: ['Mindestens 150 Seiten pro Buch', 'Hörbücher zählen nicht'], solo_side: 'opponent', hc_type: 'keine', base_creator: null, base_opponent: null, creator: ME, opponent: RV, status: 'aktiv', winner: null, created_at: iso(20 * D) },
      { id: 'b3', invite_code: 'demo3', template: 'liegestuetz', title: 'Wer schafft mehr Liegestütze?', mode: 'duell', unit: 'Liegestütze', target: null, end_date: ymd(addDays(today(), -20)), proof: 'Ehrenwort', stake: '1 Kasten Bier', rules: ['Nur saubere Wiederholungen'], solo_side: null, hc_type: 'keine', base_creator: null, base_opponent: null, creator: RV, opponent: ME, status: 'beendet', winner: ME, created_at: iso(40 * D) }
    ],
    entries: [
      { id: 1, bet_id: 'b1', user_id: ME, kind: 'fortschritt', amount: 42.7, note: 'Drei Läufe diese Woche', created_at: iso(2 * D) },
      { id: 2, bet_id: 'b1', user_id: RV, kind: 'fortschritt', amount: 35.2, note: null, created_at: iso(1 * D) },
      { id: 3, bet_id: 'b1', user_id: RV, kind: 'spruch', amount: null, note: 'Kauf schon mal das Essen.', created_at: iso(5 * 3600e3) },
      { id: 4, bet_id: 'b2', user_id: RV, kind: 'fortschritt', amount: 2, note: 'Buch 2 durch', created_at: iso(3 * D) },
      { id: 5, bet_id: 'b3', user_id: ME, kind: 'fortschritt', amount: 640, note: null, created_at: iso(22 * D) },
      { id: 6, bet_id: 'b3', user_id: RV, kind: 'fortschritt', amount: 590, note: null, created_at: iso(22 * D) }
    ],
    debts: [{ id: 7, bet_id: 'b3', from_user: RV, to_user: ME, what: '1 Kasten Bier', paid: false, created_at: iso(20 * D) }]
  });
  let S = null;
  try { S = JSON.parse(store.get(K)); } catch (e) {}
  if (!S || !Array.isArray(S.bets)) S = seed();
  const save = () => store.set(K, JSON.stringify(S));
  const nm = id => id === ME ? S.profile.name : CREW[id] || '?';
  const withNames = b => b ? { ...b, c: { name: nm(b.creator) }, o: b.opponent ? { name: nm(b.opponent) } : null, members: (b.members || []).map(m => ({ ...m, name: nm(m.user_id) })) } : null;
  const wait = v => new Promise(r => setTimeout(() => r(v), 80));
  const now = () => new Date().toISOString();
  const find = id => S.bets.find(b => b.id === id);
  return {
    demo: true,
    kannAblegen: () => true,
    // Die Demo-Freunde räumen immer sofort mit auf
    ablegen: async (id, art) => {
      const b = find(id);
      if (art === 'geloescht') {
        if (S.debts.some(d => d.bet_id === id && !d.paid && [d.from_user, d.to_user].includes(ME))) throw new Error('Der Einsatz ist noch offen. Markiere ihn zuerst in der Bilanz als eingelöst.');
        ['bets', 'entries', 'debts'].forEach(k => { S[k] = S[k].filter(x => (k === 'bets' ? x.id : x.bet_id) !== id); });
      } else {
        b.archiv = art === 'archiv';
        if (b.archiv && !b.aufgeraeumt_am) {
          b.endstand = {}; S.entries.filter(e => e.bet_id === id && e.kind === 'fortschritt').forEach(e => { b.endstand[e.user_id] = (b.endstand[e.user_id] || 0) + e.amount; });
          b.aufgeraeumt_am = now(); S.entries = S.entries.filter(e => e.bet_id !== id);
        }
      }
      save();
    },
    init: async () => ME,
    uid: () => ME,
    link: {},
    konto: async () => ({ anon: false, email: 'demo@beispiel.de', offen: '' }),
    login: async () => {},
    loginAnon: async () => ME,
    logout: async () => { S = seed(); save(); },
    getProfile: async () => S.profile,
    saveProfile: async name => { S.profile.name = name; save(); },
    listBets: async () => wait(S.bets.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)).map(withNames)),
    getBet: async id => wait(withNames(find(id))),
    entries: async id => wait(S.entries.filter(e => e.bet_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at))),
    allEntries: async ids => S.entries.filter(e => ids.includes(e.bet_id) && e.kind === 'fortschritt'),
    createBet: async b => { const id = 'b' + (++S.seq), invite_code = 'demo' + S.seq; S.bets.push({ ...b, id, invite_code, creator: ME, opponent: null, status: 'offen', winner: null, created_at: now(), members: b.mode === 'gruppe' ? [{ user_id: ME, base: b.base_creator }] : [] }); save(); return { id, invite_code }; },
    cancelBet: async id => { S.bets = S.bets.filter(b => b.id !== id); save(); },
    getInvite: async code => { const b = S.bets.find(x => x.invite_code === code); return b ? { ...b, creator_name: nm(b.creator) } : null; },
    join: async () => { throw new Error('Im Demo-Modus nimmt „Marco“ die Wette an. Öffne dazu die Wette.'); },
    decline: async () => {},
    demoAccept: async id => { const b = find(id); if (!b) return; b.opponent = RV; b.status = 'aktiv'; S.entries.push({ id: ++S.seq, bet_id: id, user_id: RV, kind: 'spruch', amount: null, note: 'Angenommen. Wette gilt!', created_at: now() }); save(); },
    demoCrew: async id => { const b = find(id); Object.keys(CREW).forEach((u, i) => b.members.push({ user_id: u, base: b.hc_type === 'prozent' ? Math.max(1, Math.round(b.base_creator * [0.7, 1.3, 0.5][i])) : null })); save(); },
    leaveGroup: async (id, user) => { const b = find(id); b.members = b.members.filter(m => m.user_id !== user); save(); },
    startGroup: async id => { find(id).status = 'aktiv'; save(); },
    settleGroup: async id => {
      const b = find(id), rows = ranking(b, S.entries.filter(e => e.bet_id === id)), w = rows[0].v > 0 ? rows[0].user_id : null;
      if (w) {
        const last = Math.max(...rows.map(x => x.rank));
        b.members.forEach(m => { m.place = rows.find(x => x.user_id === m.user_id).rank; });
        b.members.filter(m => m.user_id !== w && (b.payer === 'alle' || m.place === last)).forEach(m => S.debts.push({ id: ++S.seq, bet_id: id, from_user: m.user_id, to_user: w, what: b.stake, paid: false, created_at: now() }));
      }
      b.status = 'beendet'; b.winner = w; b.settled_at = now(); save(); return w;
    },
    demoRival: async id => {
      const b = find(id); if (!b || b.status !== 'aktiv') return;
      if (b.mode === 'gruppe') { b.members.filter(m => m.user_id !== ME).forEach(m => S.entries.push({ id: ++S.seq, bet_id: id, user_id: m.user_id, kind: 'fortschritt', amount: Math.ceil(Math.random() * (m.base ? Math.max(1, m.base / 3) : 12)), note: null, created_at: now() })); save(); return; }
      if (b.mode === 'solo' && b.solo_side !== 'opponent') { S.entries.push({ id: ++S.seq, bet_id: id, user_id: RV, kind: 'spruch', amount: null, note: 'Das schaffst du nie.', created_at: now() }); save(); return; }
      const amt = b.unit === 'km' ? Math.round((3 + Math.random() * 9) * 10) / 10 : b.mode === 'solo' ? 1 : Math.ceil(Math.random() * (b.unit === 'Schritte' ? 9000 : b.unit === 'Höhenmeter' ? 600 : 40));
      S.entries.push({ id: ++S.seq, bet_id: id, user_id: RV, kind: 'fortschritt', amount: amt, note: null, created_at: now() }); save();
    },
    addEntry: async (bet_id, e) => { S.entries.push({ id: ++S.seq, bet_id, user_id: ME, kind: e.kind, amount: e.amount ?? null, note: e.note || null, created_at: now() }); save(); },
    deleteEntry: async id => { S.entries = S.entries.filter(e => e.id !== id); save(); },
    settle: async id => {
      const b = find(id); const w = winnerOf(b, sums(b, S.entries.filter(e => e.bet_id === id)));
      b.status = 'beendet'; b.winner = w; b.settled_at = now();
      if (w) S.debts.push({ id: ++S.seq, bet_id: id, from_user: w === b.creator ? b.opponent : b.creator, to_user: w, what: b.stake, paid: false, created_at: now() });
      save(); return w;
    },
    debts: async () => S.debts.filter(d => d.from_user === ME || d.to_user === ME).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(d => ({ ...d, f: { name: nm(d.from_user) }, t: { name: nm(d.to_user) }, b: { title: (find(d.bet_id) || {}).title } })),
    markPaid: async id => { const d = S.debts.find(x => x.id === id); if (d) { d.paid = true; d.paid_at = now(); } save(); }
  };
}

// ------------------------------------------------------------ Oberfläche: Grundgerüst
let api, me = null, quiet = false;
const app = $('#app');
const loading = () => { app.innerHTML = '<div class="loading"><span class="spin"></span></div>'; };
let tt; const toast = x => { const t = $('#toast'); t.textContent = x; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2600); };
const sheet = (html, lock) => { const s = $('#sheet'); s.querySelector('.in').innerHTML = html; s.dataset.lock = lock ? '1' : ''; s.classList.add('on'); };
const closeSheet = () => $('#sheet').classList.remove('on');
const fail = e => { closeSheet(); toast(e && e.message ? e.message : 'Etwas ist schiefgelaufen.'); console.error(e); };
const chrome = on => { $('#nav').hidden = !on; $('#me').hidden = !on; };
const side = b => b.creator === me.id ? 'creator' : 'opponent';
const myName = 'Du';
const rivalName = b => (side(b) === 'creator' ? (b.o && b.o.name) : (b.c && b.c.name)) || 'Noch offen';
const nameOf = (b, uid) => uid === me.id ? myName : b.mode === 'gruppe' ? ((b.members || []).find(m => m.user_id === uid) || {}).name || '?' : uid === b.creator ? (b.c && b.c.name) || '?' : uid === b.opponent ? (b.o && b.o.name) || '?' : '?';
const mine = (b, s) => side(b) === 'creator' ? { v: s.c, sc: s.sc } : { v: s.o, sc: s.so };
const theirs = (b, s) => side(b) === 'creator' ? { v: s.o, sc: s.so } : { v: s.c, sc: s.sc };
const soloIsMe = b => (b.solo_side === 'creator') === (side(b) === 'creator');
const hasHc = b => b.mode !== 'solo' && b.hc_type === 'prozent';
const payerTxt = b => b.payer === 'alle' ? 'Alle anderen lösen den Einsatz beim Sieger ein.' : 'Wer Letzter wird, löst den Einsatz beim Sieger ein.';
const people = n => `${n} ${n === 1 ? 'Person' : 'Personen'}`;
const placeOf = b => { const m = (b.members || []).find(x => x.user_id === me.id); return m && m.place; };
const tag = b => (b.mode === 'gruppe' ? 'Gruppe' : b.mode === 'duell' ? 'Duell' : 'Ziel-Wette') + (hasHc(b) ? ' <span class="tag hc">Handicap</span>' : '');

// Archivieren und Löschen für abgeschlossene Wetten, auch von ki.js benutzt
const zurueck = b => b.archiv ? '<a class="back" href="#/archiv">‹ Archiv</a>' : '<a class="back" href="#/">‹ Alle Wetten</a>';
const ablageKnoepfe = b => b.status !== 'beendet' || !api.kannAblegen() ? '' : `<div class="two ablage"><button class="btn ghost" data-act="${b.archiv ? 'archivRaus' : 'archivAsk'}" data-id="${esc(b.id)}">${b.archiv ? 'Zurückholen' : 'Archivieren'}</button><button class="btn ghost" data-act="loeschAsk" data-id="${esc(b.id)}">Löschen</button></div>`;
const AUFGERAEUMT = 'Im Archiv aufgeräumt: Einzelne Einträge und Sprüche sind weg, der Endstand bleibt.';
const abgelaufen = b => b.status === 'offen' && !b.plan && daysLeft(b.end_date) < 0;

// Fehlt ki.js, etwa weil der Browser noch die alte index.html im Speicher hat, läuft der Rest der App weiter
const alt = () => { app.innerHTML = '<h1>Bitte neu laden</h1><p class="mut">Die App wurde gerade aktualisiert. Lade die Seite in ein paar Minuten noch einmal.</p>'; };
const KI = !window.WGKi ? { box() {}, neu: alt, einladung: alt, wette: alt, aktionen: {}, absenden: () => false, bearbeitet: () => false } : window.WGKi({ $, esc, api: () => api, me: () => me, app, toast, sheet, closeSheet, route: () => route(), chrome, when, inviteLink, people, zurueck, ablageKnoepfe, ymd, addDays, pd,
  beigetreten: id => { store.del(PENDING); history.replaceState(null, '', baseUrl() + '#/wette/' + id); route(); toast('Du bist dabei!'); } });
// Fehlt figuren.js, etwa wegen einer alten index.html im Speicher, läuft die App ohne Figuren weiter
const F = window.WGFiguren || { svg: () => '', spruch: (e, n) => `Du bist dran, ${n}.` };
const wonBy = (b, uid) => b.winner === uid || (b.sieger || []).includes(uid);

function progress(b, s, big) {
  if (b.mode === 'duell') {
    const m = mine(b, s), t = theirs(b, s), mx = Math.max(m.sc, t.sc, 1);
    const line = (n, x, cls) => `<div class="pl"><span>${esc(n)}</span><div class="bar"><i class="${cls}" style="width:${x.sc / mx * 100}%"></i></div><b>${n1(x.v)} ${esc(b.unit)}${hasHc(b) ? `<small>${n1(x.sc)} % vom Schnitt</small>` : ''}</b></div>`;
    return `<div class="pr${big ? ' big' : ''}">${line(myName, m, 'a')}${b.opponent ? line(rivalName(b), t, 'b') : ''}</div>`;
  }
  const me_ = soloIsMe(b), v = me_ ? mine(b, s).v : theirs(b, s).v, pct = Math.min(100, v / b.target * 100);
  return `<div class="pr${big ? ' big' : ''}"><div class="pl"><span>${esc(me_ ? myName : rivalName(b))}</span><div class="bar"><i class="${me_ ? 'a' : 'b'}" style="width:${pct}%"></i></div><b>${n1(v)} / ${n1(b.target)} ${esc(b.unit)}</b></div>${big && v >= b.target ? '<span class="goal">Ziel erreicht – jetzt kann abgerechnet werden.</span>' : ''}</div>`;
}
function table(b, rows, max) {
  const mx = Math.max(...rows.map(x => x.sc), 1), mineRow = rows.find(x => x.user_id === me.id);
  const shown = max && rows.length > max ? rows.slice(0, max) : rows;
  if (mineRow && !shown.includes(mineRow)) shown.push(mineRow);
  return `<ol class="ranks">${shown.map(x => { const own = x.user_id === me.id; return `<li class="${own ? 'me' : ''}"><i>${x.rank}</i><div><span>${esc(own ? myName : x.name)}</span><div class="bar"><i class="${own ? 'a' : 'b'}" style="width:${x.sc / mx * 100}%"></i></div></div><b>${hasHc(b) ? `${n1(x.sc)} %<small>${n1(x.v)} von ${n1(x.base)} ${esc(b.unit)}</small>` : `${n1(x.v)}<small>${esc(b.unit)}</small>`}</b></li>`; }).join('')}</ol>`;
}
function bands(b, s) {
  const m = mine(b, s), t = theirs(b, s), hc = hasHc(b), d = r6(m.sc - t.sc), mx = Math.max(m.sc, t.sc, 1);
  // Mit Handicap: Prozentpunkte zurück in die Einheit dessen, der hinten liegt
  const basis = (side(b) === 'creator') === (d < 0) ? +b.base_creator : +b.base_opponent;
  const weg = Math.max(.1, Math.ceil(Math.abs(d) * (hc ? basis / 100 : 1) * 10 - 1e-6) / 10);
  const zahl = d ? n1(weg) : 'Gleichstand', wer = esc(rivalName(b));
  const text = !d ? 'Der nächste Eintrag entscheidet.' : d < 0 ? 'fehlen dir bis zum Gleichstand' : hc ? `fehlen ${wer} bis zum Gleichstand` : `Vorsprung auf ${wer}`;
  const kopf = b.status !== 'aktiv' ? '' : `<div class="gap ${d > 0 ? 'vorn' : ''}"><div><b class="${zahl.length > 5 ? 'lang' : ''}">${zahl}${d ? `<small>${esc(b.unit)}</small>` : ''}</b><span>${text}</span></div>${F.svg(b.stake, 92, d < 0)}</div>`;
  const balken = (n, x, k) => `<div class="balken ${k}"><span>${esc(n)}</span><span>${n1(x.v)} ${esc(b.unit)}${hc ? ` <small>${n1(x.sc)} % vom Schnitt</small>` : ''}</span><i style="--w:${x.sc / mx * 100}%"></i></div>`;
  return `<section aria-label="Spielstand">${kopf}${balken(myName, m, 'a')}${balken(rivalName(b), t, 'b')}</section>`;
}
function record(bets) {
  let w = 0, l = 0; const rivals = {};
  bets.filter(b => b.status === 'beendet' && b.mode !== 'gruppe').forEach(b => {
    const r = rivalName(b); rivals[r] = rivals[r] || { w: 0, l: 0, n: 0 }; rivals[r].n++;
    if (b.winner === me.id) { w++; rivals[r].w++; } else if (b.winner) { l++; rivals[r].l++; }
  });
  return { w, l, rivals };
}

// ------------------------------------------------------------ Ansichten
function vLogin(inv) {
  chrome(false);
  app.innerHTML = `<section class="hero"><h1>Einmal gesagt – Wette gilt.</h1><p class="mut">Wetten unter Freunden: fair geregelt, gemeinsam getrackt, sauber abgerechnet. Ohne Echtgeld, nur Ehre und Einsatz.</p></section>
  ${inv ? `<div class="card"><span class="tag">Einladung</span><h3 style="margin:8px 0 4px">${esc(inv.creator_name)} ${inv.mode === 'gruppe' ? 'lädt dich in die Gruppe ein' : 'fordert dich heraus'}</h3><p style="margin:0">${esc(inv.title)}</p><p class="mut small" style="margin:6px 0 0">Einsatz: ${esc(inv.stake)} · Ende: ${fmt(inv.end_date)}</p></div>` : ''}
  ${CFG.emailLogin ? `<form id="login" class="card"><h2>${inv ? 'Mitmachen' : 'Loslegen'}</h2><p class="mut small">Wir schicken dir einen Link. Tipp ihn an und du bist drin, ganz ohne Passwort.</p>
  <label for="email">E-Mail-Adresse</label><input id="email" type="email" autocomplete="email" required placeholder="name@beispiel.de">
  <p class="err" id="lerr">${esc(api.link.fehler || '')}</p><button class="btn red wide" type="submit">Link schicken</button>
  <p class="mut small">Deine Adresse nutzen wir nur für die Anmeldung. Deine Freunde sehen nur deinen Namen. <a href="rechtliches.html">Datenschutz</a></p>
  <p class="mut small">Schon ohne E-Mail dabei? Dann öffne die App in dem Browser, in dem du angefangen hast.</p></form>`
  : `<form id="quick" class="card"><h2>${inv ? 'Mitmachen' : 'Loslegen'}</h2><p class="mut small">Ohne E-Mail und ohne Passwort. Dein Konto bleibt in diesem Browser gespeichert.</p>
  <label for="qname">Dein Name</label><input id="qname" maxlength="40" autocomplete="given-name" required placeholder="z. B. Christian">
  <p class="err" id="qerr"></p><button class="btn red wide" type="submit">${inv ? 'Weiter zur Einladung' : 'Mit diesem Namen starten'}</button></form>`}`;
}
function vName() {
  chrome(false);
  app.innerHTML = `<form id="nameform" class="card"><h1>Wie sollen dich deine Freunde sehen?</h1><label for="nm">Dein Name</label><input id="nm" maxlength="40" autocomplete="given-name" placeholder="z. B. Christian" required><p class="err" id="nerr"></p><button class="btn red wide" type="submit">Los geht’s</button></form>`;
}
async function vInvite(code) {
  chrome(true); loading();
  const inv = await api.getInvite(code);
  if (!inv) { app.innerHTML = `<h1>Einladung nicht gefunden</h1><p class="mut">Der Link ist ungültig oder die Wette wurde zurückgezogen.</p><a class="btn wide" href="#/">Zu meinen Wetten</a>`; store.del(PENDING); return; }
  if (inv.creator === me.id || inv.joined) { store.del(PENDING); history.replaceState(null, '', baseUrl() + '#/wette/' + inv.id); return route(); }
  if (inv.status !== 'offen') { store.del(PENDING); app.innerHTML = `<h1>Diese Einladung ist nicht mehr offen</h1><p class="mut">${inv.mode === 'gruppe' ? 'Die Gruppe ist schon gestartet.' : 'Sie wurde schon angenommen oder abgelehnt.'}</p><a class="btn wide" href="#/">Zu meinen Wetten</a>`; return; }
  if (inv.plan) return KI.einladung(inv, code);
  if (inv.mode === 'gruppe') return vGroupInvite(inv, code);
  const who = inv.mode === 'solo' ? (inv.solo_side === 'opponent' ? 'Du musst es schaffen.' : `${esc(inv.creator_name)} muss es schaffen, du wettest dagegen.`) : 'Wer am Ende mehr hat, gewinnt.';
  app.innerHTML = `<span class="tag">Einladung</span><h1>${esc(inv.creator_name)} fordert dich heraus</h1>
  <div class="card einladung"><h2>${esc(inv.title)}</h2>${F.svg(inv.stake, 136)}<p class="einsatz">Es geht um: ${esc(inv.stake)}</p><p>${who}${inv.mode === 'solo' ? ` Ziel: <b>${n1(inv.target)} ${esc(inv.unit)}</b>.` : ''}</p>
  <div class="facts"><div><span>Ende</span><b>${fmt(inv.end_date)}</b></div><div><span>Nachweis</span><b>${esc(inv.proof || 'Ehrenwort')}</b></div><div><span>Einsatz</span><b>${esc(inv.stake)}</b></div></div>
  ${inv.hc_type === 'prozent' ? `<p class="small"><b>Handicap:</b> Gewertet wird der Anteil am eigenen Schnitt. ${esc(inv.creator_name)}: ${n1(inv.base_creator)} ${esc(inv.unit)}, du: ${n1(inv.base_opponent)} ${esc(inv.unit)}.</p>` : ''}
  <b>Regeln</b><ul>${(inv.rules || []).map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>
  <div class="two"><button class="btn ghost" data-act="decline" data-code="${esc(code)}">Ablehnen</button><button class="btn red" data-act="join" data-code="${esc(code)}">Wette gilt!</button></div>`;
}
function vGroupInvite(inv, code) {
  const full = inv.member_count >= 10, hc = inv.hc_type === 'prozent';
  app.innerHTML = `<span class="tag">Einladung · Gruppe</span><h1>${esc(inv.creator_name)} lädt dich ein</h1>
  <div class="card"><h2>${esc(inv.title)}</h2><p>Wer am Ende ${hc ? 'am meisten vom eigenen Schnitt schafft' : 'mehr hat'}, gewinnt. ${payerTxt(inv)}</p><p class="mut small">Bisher dabei: ${people(inv.member_count)}, höchstens 10.</p>
  <div class="facts"><div><span>Ende</span><b>${fmt(inv.end_date)}</b></div><div><span>Nachweis</span><b>${esc(inv.proof || 'Ehrenwort')}</b></div><div><span>Einsatz</span><b>${esc(inv.stake)}</b></div></div>
  <b>Regeln</b><ul>${(inv.rules || []).map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>
  ${full ? '<div class="card warn"><p style="margin:0">Diese Gruppe ist voll.</p></div>' : `<form id="joingroup" class="card" data-code="${esc(code)}" data-hc="${hc ? '1' : ''}">
  ${hc ? `<label for="j-base">Dein Schnitt in ${esc(inv.unit)} für den ganzen Zeitraum</label><input id="j-base" type="number" inputmode="decimal" step="any" min="0" placeholder="z. B. ${n1(inv.base_creator)}"><p class="mut small">Sei ehrlich: Alle in der Gruppe sehen deinen Schnitt vor dem Start. ${esc(inv.creator_name)} hat ${n1(inv.base_creator)} ${esc(inv.unit)} angegeben.</p>` : ''}
  <p class="err" id="jerr"></p><button class="btn red wide" type="submit">Ich bin dabei!</button></form>`}
  <button class="btn ghost wide" data-act="skipInvite">Nicht mitmachen</button>`;
}
async function vList() {
  chrome(true); loading();
  const [bets, konto] = await Promise.all([api.listBets(), CFG.emailLogin ? api.konto().catch(() => null) : null]);
  const ids = bets.filter(b => b.status !== 'abgelehnt' && !b.archiv && !b.endstand).map(b => b.id);
  const ents = await api.allEntries(ids);
  const byBet = {}; ents.forEach(e => { (byBet[e.bet_id] = byBet[e.bet_id] || []).push(e); });
  const rec = record(bets);
  const card = b => {
    const grp = b.mode === 'gruppe', s = sums(b, byBet[b.id] || []), dl = daysLeft(b.end_date);
    const right = b.status === 'offen' ? `<span class="tag wait">${abgelaufen(b) ? 'abgelaufen' : grp ? 'wartet auf Start' : 'wartet auf Annahme'}</span>` : b.status === 'abgelehnt' ? '<span class="tag">abgelehnt</span>' : b.status === 'beendet' ? (b.plan ? (wonBy(b, me.id) ? 'gewonnen' : 'beendet') : grp && b.winner ? `Platz ${placeOf(b)} von ${b.members.length}` : b.winner ? (b.winner === me.id ? 'gewonnen' : 'verloren') : 'unentschieden') : (dl >= 0 ? `noch ${dl} Tage` : 'abrechnen');
    return `<a class="card ch" href="#/wette/${esc(b.id)}"><div class="row"><span class="tag">${tag(b)}</span><span class="mut small">${right}</span></div><div class="mitfigur"><h3>${esc(b.title)}</h3>${F.svg(b.stake, 56, b.status === 'beendet' && !wonBy(b, me.id))}</div><p class="mut" style="margin:0">${grp ? people(b.members.length) : 'gegen ' + esc(rivalName(b))}</p>${!b.plan && (b.status === 'aktiv' || b.status === 'beendet') ? (grp ? table(b, ranking(b, byBet[b.id] || []), 3) : progress(b, s, false)) : ''}<p class="mut">Einsatz: ${esc(b.stake)}</p></a>`;
  };
  const act = bets.filter(b => b.status === 'aktiv'), open = bets.filter(b => b.status === 'offen' || b.status === 'abgelehnt'), done = bets.filter(b => b.status === 'beendet' && !b.archiv), archiv = bets.filter(b => b.archiv).length;
  const wl = rec.w + rec.l ? rec.w / (rec.w + rec.l) * 100 : 50;
  app.innerHTML = `<h1>Hallo ${esc(me.name)}.</h1><p class="mut">${act.length ? `${act.length} ${act.length === 1 ? 'Wette läuft' : 'Wetten laufen'}.` : 'Zeit für eine Wette.'}</p>
  ${konto && konto.anon ? `<div class="card warn"><p style="margin:0">Dein Konto hängt nur an diesem Browser. Mit deiner E-Mail-Adresse kommst du immer wieder an deine Wetten.</p><a class="btn wide" href="#/profil">Konto sichern</a></div>` : ''}
  <div class="row"><h2>Laufende Wetten</h2><button class="pill" data-act="reload">Aktualisieren</button></div>
  ${act.length ? act.map(card).join('') : `<div class="card"><p style="margin:0">Noch keine laufende Wette. Such dir eine Vorlage aus und schick den Link an einen Freund oder deine Gruppe.</p><a class="btn red wide" href="#/neu">Erste Wette starten</a></div>`}
  ${open.length ? `<h3 class="sub">Einladungen</h3>${open.map(card).join('')}` : ''}
  ${done.length ? `<h3 class="sub">Abgeschlossen</h3>${done.map(card).join('')}` : ''}
  ${archiv ? `<a class="btn ghost wide" href="#/archiv">Archiv (${archiv})</a>` : ''}
  <section class="board" aria-label="Deine Bilanz"><div class="vs"><div><span class="nm">Du</span><b class="a">${rec.w}</b></div><i>:</i><div><b class="b">${rec.l}</b><span class="nm">Gegner</span></div></div><div class="tug" role="img" aria-label="Siege gegen Niederlagen"><i class="a" style="width:${Math.max(6, Math.min(94, wl))}%"></i><i class="b"></i></div><p>Deine Bilanz aus allen Duellen</p></section>`;
}
function vTemplates() {
  chrome(true);
  const cats = [...new Set(TPL.map(t => t.cat))];
  app.innerHTML = `<h1>Neue Wette</h1><p class="mut">Such dir eine Vorlage aus. Regeln, Nachweis und Einsatz sind schon vorbereitet, du kannst alles anpassen.</p>
  <div id="ki-box"></div>
  ${cats.map(c => `<h3 class="sub">${esc(c)}</h3><div class="tpls">${TPL.filter(t => t.cat === c).map(t => `<a class="tpl" href="#/neu/${esc(t.id)}"><span class="tag">${t.mode === 'duell' ? 'Duell · Gruppe' : 'Ziel-Wette'}</span><b>${esc(t.title)}</b><span>${t.mode === 'duell' ? `${t.days} Tage · ${esc(t.unit)}` : `${n1(t.target)} ${esc(t.unit)} in ${t.days} Tagen`}</span></a>`).join('')}</div>`).join('')}
  <h3 class="sub">Etwas anderes</h3><div class="tpls"><a class="tpl own" href="#/neu/eigene"><b>Eigene Wette</b><span>Alles selbst festlegen</span></a></div>`;
  KI.box();
}
let nochmal = null; // Wette, deren Angaben die nächste Revanche übernimmt
function vorfuellen(b) {
  const setze = (id, v) => { const e = $(id); if (e && v != null) { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); } };
  const ich = side(b) === 'creator', tage = Math.max(1, Math.round((pd(b.end_date) - pd(ymd(new Date(b.created_at)))) / 864e5));
  setze('#c-mode', b.mode); setze('#c-title', b.title); setze('#c-unit', b.unit); setze('#c-target', b.target); setze('#c-stake', b.stake); setze('#c-proof', b.proof);
  setze('#c-end', ymd(addDays(today(), tage)));
  if (b.mode === 'solo') setze('#c-who', soloIsMe(b) ? 'creator' : 'opponent');
  // Die Handicap-Regel hängt das Formular beim Anlegen selbst wieder an
  setze('#c-rules', (b.rules || []).filter(r => !r.startsWith('Handicap: Gewertet wird')).join('\n'));
  const hc = $('#c-hc'); if (hc && hasHc(b)) { hc.checked = true; hc.dispatchEvent(new Event('change', { bubbles: true })); setze('#c-bc', ich ? b.base_creator : b.base_opponent); setze('#c-bo', ich ? b.base_opponent : b.base_creator); }
  $('#app h1').textContent = `Revanche gegen ${rivalName(b)}`;
}
function vConfigure(tid) {
  chrome(true);
  const own = tid === 'eigene';
  const t = own ? { id: 'eigene', title: '', mode: 'duell', unit: '', days: 14, handicap: true, proof: 'Ehrenwort', stake: '1 Runde Bier', rules: [] } : TPL.find(x => x.id === tid);
  if (!t) { location.hash = '#/neu'; return; }
  const end = ymd(addDays(today(), t.days));
  app.innerHTML = `<a class="back" href="#/neu">‹ Vorlagen</a><h1>${own ? 'Eigene Wette' : esc(t.title)}</h1>
  <form id="cfg" class="card" data-tid="${esc(t.id)}">
  <label for="c-title">Titel</label><input id="c-title" maxlength="120" required value="${esc(t.title)}" placeholder="z. B. Wer macht mehr Klimmzüge?">
  ${t.mode === 'duell' ? `<label for="c-mode">Wer spielt mit?</label><select id="c-mode"><option value="duell">Duell – ihr zwei gegeneinander</option><option value="gruppe">Gruppe – 3 bis 10 Personen</option>${own ? '<option value="solo">Ziel-Wette – schafft es eine Person?</option>' : ''}</select>` : ''}
  ${own ? `
  <label for="c-unit">Was wird gezählt?</label><input id="c-unit" maxlength="30" required placeholder="z. B. Klimmzüge, km, Tage">` : ''}
  <div id="c-solo"${t.mode === 'solo' ? '' : ' hidden'}><label for="c-who">Wer muss es schaffen?</label><select id="c-who"><option value="creator">Ich</option><option value="opponent">Mein Gegner</option></select>
  <label for="c-target">Ziel${own ? '' : ` (${esc(t.unit)})`}</label><input id="c-target" type="number" inputmode="decimal" step="any" min="0" value="${t.target ?? ''}"></div>
  <label for="c-end">Ende (letzter Tag, der zählt)</label><input id="c-end" type="date" required value="${end}" min="${ymd(today())}">
  <label for="c-proof">Nachweis</label><input id="c-proof" maxlength="80" value="${esc(t.proof)}">
  ${t.handicap ? `<div class="hcbox" id="c-hcbox"${t.mode === 'duell' ? '' : ' hidden'}><label class="check"><input type="checkbox" id="c-hc"> Handicap: Ungleich starke Gegner ausgleichen</label>
  <p class="mut small" style="margin:6px 0 0">Gewertet wird dann, wie viel Prozent des eigenen Schnitts jeder schafft.</p>
  <p class="mut small" id="c-hcgroup" hidden style="margin:6px 0 0">Die anderen geben ihren Schnitt beim Beitreten selbst an. Alle sehen ihn vor dem Start.</p>
  <div class="pair" id="c-hcvals" hidden><div><label for="c-bc">Dein Schnitt im Zeitraum</label><input id="c-bc" type="number" inputmode="decimal" step="any" min="0" placeholder="z. B. 60"></div><div id="c-bobox"><label for="c-bo">Schnitt deines Gegners</label><input id="c-bo" type="number" inputmode="decimal" step="any" min="0" placeholder="z. B. 40"></div></div></div>` : ''}
  <label for="c-stake">Einsatz</label><input id="c-stake" maxlength="80" required value="${esc(t.stake)}">
  <div class="chips">${STAKES.map((s, i) => `<button type="button" class="chip" data-act="stake" data-i="${i}">${esc(s)}</button>`).join('')}</div>
  <div id="c-paybox" hidden><label for="c-payer">Wer löst den Einsatz ein?</label><select id="c-payer"><option value="letzter">Wer Letzter wird</option><option value="alle">Alle außer dem Sieger</option></select></div>
  <label for="c-rules">Regeln (eine pro Zeile)</label><textarea id="c-rules" rows="4" maxlength="800">${esc(t.rules.join('\n'))}</textarea>
  <p class="err" id="cerr"></p><button class="btn red wide" type="submit">Anlegen und einladen</button></form>`;
  if (nochmal) { const b = nochmal; nochmal = null; vorfuellen(b); }
}
const entryForm = b => `<form class="card" id="entry"><h3>Fortschritt eintragen</h3><label for="amt">Menge (${esc(b.unit)})</label><input id="amt" type="number" inputmode="decimal" step="any" min="0" placeholder="z. B. 5">
    <label for="note">Notiz</label><input id="note" maxlength="200" placeholder="optional, z. B. Link zum Screenshot"><p class="err" id="eerr"></p><button class="btn wide" type="submit">Eintragen</button></form>`;
function feedHtml(b, es) {
  const live = b.status === 'aktiv';
  return `${live ? `<h3 class="sub">Verlauf</h3><div class="chips">${['Kauf schon mal den Einsatz.', 'Das holst du nie auf.', 'Respekt. Reicht aber nicht.'].map(x => `<button class="chip" data-act="talk" data-t="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    <form id="talk" class="linkbox"><input id="talkin" maxlength="200" placeholder="Spruch schreiben …" aria-label="Spruch"><button class="btn" type="submit">Senden</button></form>` : '<h3 class="sub">Verlauf</h3>'}
  <ul class="feed">${es.length ? es.map(e => { const own = e.user_id === me.id; return `<li class="${e.kind === 'spruch' ? 'spruch' : ''} ${own ? 'ich' : ''}"><i class="dot ${own ? 'a' : 'b'}"></i><div><b>${esc(nameOf(b, e.user_id))}</b> ${e.kind === 'fortschritt' ? `+${n1(e.amount)} ${esc(b.unit)}${e.note ? ' · ' + esc(e.note) : ''}` : `<q>„${esc(e.note)}“</q>`}<span class="mut small"> · ${when(e.created_at)}</span>${own && live && (e.kind === 'spruch' || canTrack(b)) ? ` <button class="del" data-act="delEntry" data-id="${esc(e.id)}">löschen</button>` : ''}</div></li>`; }).join('') : `<li class="mut">${b.aufgeraeumt_am ? AUFGERAEUMT : 'Noch nichts passiert.'}</li>`}</ul>`;
}
function vGroup(b, es) {
  const live = b.status === 'aktiv', open = b.status === 'offen', host = b.creator === me.id, n = b.members.length, st = canSettle(b);
  const rows = ranking(b, es), my = rows.find(x => x.user_id === me.id), link = inviteLink(b.invite_code);
  const share = `${me.name} lädt dich zur Challenge ein: ${b.title} – Einsatz: ${b.stake}. Bist du dabei? ${link}`;
  const late = open && daysLeft(b.end_date) < 0, place = placeOf(b), lastPlace = Math.max(...b.members.map(m => m.place || 0));
  const owe = b.winner && b.winner !== me.id && (b.payer === 'alle' || place === lastPlace), winner = b.winner ? nameOf(b, b.winner) : '';
  const debtors = b.members.filter(m => m.user_id !== b.winner && (b.payer === 'alle' || m.place === lastPlace)).map(m => esc(m.name)).join(', ');
  const say = !live ? '' : my.v === 0 ? 'Du hast noch nichts eingetragen.' : my.rank === 1 ? 'Du führst. Halt das Tempo.' : `Platz ${my.rank} von ${n}. ${n1(rows[0].sc - my.sc)} ${hasHc(b) ? 'Prozentpunkte' : esc(b.unit)} bis zur Spitze.`;
  app.innerHTML = `${zurueck(b)}<div><span class="tag">${tag(b)}</span></div><h1>${esc(b.title)}</h1>
  <p class="mut" style="margin:0">${people(n)} · angelegt von ${esc(host ? 'dir' : nameOf(b, b.creator))}</p>
  ${open ? `<div class="card"><h3>${n < 3 ? `Noch ${3 - n} ${n === 2 ? 'Person fehlt' : 'Personen fehlen'}` : 'Bereit zum Start'}</h3><p class="mut small">${host ? 'Schick den Link in eure Gruppe. Wenn alle da sind, startest du. Danach kann niemand mehr dazukommen.' : `${esc(nameOf(b, b.creator))} startet, sobald alle da sind.`}</p>
    ${n < 10 ? `<div class="linkbox"><input id="ilink" readonly value="${esc(link)}" aria-label="Einladungslink"><button class="btn" data-act="copy">Kopieren</button></div>
    <a class="btn blue wide" href="https://wa.me/?text=${encodeURIComponent(share)}" target="_blank" rel="noopener">Per WhatsApp schicken</a>` : '<p>Die Gruppe ist mit 10 Personen voll.</p>'}
    ${api.demo && n < 4 ? `<button class="btn ghost wide" data-act="demoCrew" data-id="${esc(b.id)}">Demo: Drei Freunde treten bei</button>` : ''}</div>
    <h3 class="sub">Dabei</h3><ul class="hist crew">${b.members.map(m => `<li><b>${esc(nameOf(b, m.user_id))}</b><span class="mut small">${hasHc(b) ? `Schnitt ${n1(m.base)} ${esc(b.unit)}` : ''}</span>${host && m.user_id !== me.id ? `<button class="del" data-act="leaveAsk" data-id="${esc(b.id)}" data-user="${esc(m.user_id)}" data-name="${esc(m.name)}">entfernen</button>` : '<span></span>'}</li>`).join('')}</ul>
    ${late ? '<div class="card warn"><p style="margin:0">Das Enddatum ist vorbei. Bitte eine neue Challenge anlegen.</p></div>' : ''}
    ${host ? `<button class="btn red wide" data-act="startAsk" data-id="${esc(b.id)}" data-n="${n}"${n < 3 || late ? ' disabled' : ''}>Challenge starten</button><button class="btn ghost wide" data-act="cancel" data-id="${esc(b.id)}">${late ? 'Abgelaufene Challenge löschen' : 'Challenge zurückziehen'}</button>` : `<button class="btn ghost wide" data-act="leaveAsk" data-id="${esc(b.id)}" data-user="${esc(me.id)}">Gruppe verlassen</button>`}` : ''}
  <div class="facts"><div><span>Ende</span><b>${fmt(b.end_date)}</b></div><div><span>Nachweis</span><b>${esc(b.proof || 'Ehrenwort')}</b></div><div><span>Einsatz</span><b>${esc(b.stake)}</b></div></div>
  <p class="mut small">${payerTxt(b)}</p>
  ${b.status === 'beendet' ? `<div class="result ${!b.winner ? 'draw' : b.winner === me.id ? '' : 'lost'}"><div class="big">${!b.winner ? 'Remis.' : b.winner === me.id ? 'Sieg.' : `Platz ${place}.`}</div><p>${!b.winner ? 'Niemand hat etwas eingetragen. Kein Einsatz fällig.' : b.winner === me.id ? `Du bekommst von ${debtors}: ${esc(b.stake)}` : `${esc(winner)} hat gewonnen. ${owe ? `Du schuldest: ${esc(b.stake)}` : 'Du bist raus aus der Sache.'}`}</p><a class="btn wide" href="#/bilanz">Zur Bilanz</a></div>` : ''}
  ${open ? '' : `<h3 class="sub">Rangliste</h3>${table(b, rows)}`}${say ? `<p class="say" style="margin-top:14px">${say}</p>` : ''}
  <details class="rules"><summary>Regeln (${(b.rules || []).length})</summary><ul>${(b.rules || []).map(r => `<li>${esc(r)}</li>`).join('')}</ul></details>
  ${canTrack(b) ? entryForm(b) : live ? '<div class="card"><p style="margin:0">Die Zeit zum Nachtragen ist vorbei. Jetzt kann abgerechnet werden.</p></div>' : ''}
  ${live && api.demo ? `<button class="btn ghost wide" data-act="demoRival" data-id="${esc(b.id)}">Demo: Die anderen tragen etwas ein</button>` : ''}
  ${open ? '' : feedHtml(b, es)}${ablageKnoepfe(b)}
  ${live ? `<button class="btn ${st.ok ? 'red' : 'ghost'} wide" data-act="settleAsk" data-group="1" data-id="${esc(b.id)}"${st.ok ? '' : ' disabled'}>Jetzt abrechnen</button>${st.why ? `<p class="mut small">${esc(st.why)}</p>` : ''}` : ''}`;
}
function ergebnis(b) {
  const sieg = b.winner === me.id, dran = sieg ? rivalName(b) : me.name;
  return `<section class="result ${!b.winner ? 'draw' : sieg ? '' : 'lost'}"><h2>${b.winner ? F.spruch(b.stake, `<em>${esc(dran)}</em>`) : 'Unentschieden. Das schreit nach Revanche.'}</h2>
  <p>${!b.winner ? 'Kein Einsatz fällig.' : `${sieg ? 'Du hast gewonnen.' : `${esc(rivalName(b))} hat gewonnen.`} Einsatz: <b>${esc(b.stake)}</b>`}</p>${F.svg(b.stake, 150, !sieg)}
  <button class="btn red wide" data-act="revanche" data-id="${esc(b.id)}">Revanche</button><a class="btn wide" href="#/bilanz">Zur Bilanz</a></section>`;
}
async function vBet(id) {
  chrome(true); loading();
  const b = await api.getBet(id);
  if (!b) { app.innerHTML = `<h1>Wette nicht gefunden</h1><p class="mut">Vielleicht wurde sie zurückgezogen.</p><a class="btn wide" href="#/">Zu meinen Wetten</a>`; return; }
  if (b.plan) return KI.wette(b);
  if (b.mode === 'gruppe') return vGroup(b, await api.entries(id));
  const es = await api.entries(id), s = sums(b, es), live = b.status === 'aktiv', st = canSettle(b, s);
  const canLog = live && (b.mode === 'duell' || soloIsMe(b));
  const m = mine(b, s), t = theirs(b, s);
  const leadTxt = b.mode === 'duell' && live && b.opponent ? (m.sc === t.sc ? 'Gleichstand. Jetzt zählt jeder Eintrag.' : m.sc > t.sc ? `Du liegst vorn${hasHc(b) ? ', mit Handicap gerechnet' : ''}. Halt das Tempo.` : `${esc(rivalName(b))} liegt vorn${hasHc(b) ? ', mit Handicap gerechnet' : ''}. Zeit nachzulegen.`) : '';
  const who = b.mode === 'solo' ? `${soloIsMe(b) ? 'Du musst' : esc(rivalName(b)) + ' muss'} das Ziel schaffen, ${soloIsMe(b) ? esc(rivalName(b)) + ' wettet' : 'du wettest'} dagegen.` : '';
  const link = inviteLink(b.invite_code), share = `${me.name} fordert dich heraus: ${b.title} – Einsatz: ${b.stake}. Wette gilt? ${link}`;
  app.innerHTML = `${zurueck(b)}<div><span class="tag">${tag(b)}</span></div><h1>${esc(b.title)}</h1>
  <p class="mut" style="margin:0">Du gegen ${esc(rivalName(b))}</p>
  ${b.status === 'offen' ? `<div class="card"><h3>Lade deinen Gegner ein</h3><p class="mut small">Schick diesen Link. Wer ihn öffnet, meldet sich an und nimmt die Wette an.</p>
    <div class="linkbox"><input id="ilink" readonly value="${esc(link)}" aria-label="Einladungslink"><button class="btn" data-act="copy">Kopieren</button></div>
    <a class="btn blue wide" href="https://wa.me/?text=${encodeURIComponent(share)}" target="_blank" rel="noopener">Per WhatsApp schicken</a>
    ${api.demo ? `<button class="btn ghost wide" data-act="demoAccept" data-id="${esc(b.id)}">Demo: Marco nimmt an</button>` : ''}
    <button class="btn ghost wide" data-act="cancel" data-id="${esc(b.id)}">${abgelaufen(b) ? 'Abgelaufene Wette löschen' : 'Wette zurückziehen'}</button></div>` : ''}
  ${b.status === 'abgelehnt' ? `<div class="card warn"><p style="margin:0">Die Einladung wurde abgelehnt.</p><button class="btn ghost wide" data-act="cancel" data-id="${esc(b.id)}">Wette löschen</button></div>` : ''}
  ${b.status === 'beendet' ? ergebnis(b) : ''}
  ${b.status !== 'offen' && b.status !== 'abgelehnt' ? (b.mode === 'duell' && b.opponent ? bands(b, s) : progress(b, s, true)) : ''}
  ${leadTxt ? `<p style="margin:12px 0 0">${leadTxt}</p>` : ''}${who ? `<p class="mut">${who}</p>` : ''}
  ${canLog ? entryForm(b) : ''}
  <div class="facts"><div><span>Ende</span><b>${fmt(b.end_date)}</b></div><div><span>Nachweis</span><b>${esc(b.proof || 'Ehrenwort')}</b></div><div><span>Einsatz</span><b>${esc(b.stake)}</b></div></div>
  <details class="rules"><summary>Regeln (${(b.rules || []).length})</summary><ul>${(b.rules || []).map(r => `<li>${esc(r)}</li>`).join('')}</ul></details>
  ${live && api.demo ? `<button class="btn ghost wide" data-act="demoRival" data-id="${esc(b.id)}">Demo: Marco trägt etwas ein</button>` : ''}
  ${feedHtml(b, es)}${ablageKnoepfe(b)}
  ${live ? `<button class="btn ${st.ok ? 'red' : 'ghost'} wide" data-act="settleAsk" data-id="${esc(b.id)}"${st.ok ? '' : ' disabled'}>Jetzt abrechnen</button>${st.why ? `<p class="mut small">${esc(st.why)}</p>` : ''}${api.demo ? '<p class="mut small">Im Demo-Modus geht Abrechnen jederzeit.</p>' : ''}` : ''}`;
}
const zeile = b => `<li><span class="d">${fmtS(b.settled_at || b.created_at)}</span><a href="#/wette/${esc(b.id)}">${esc(b.title)}</a><span class="${wonBy(b, me.id) ? 'w' : b.winner ? 'l' : ''}">${b.plan ? (wonBy(b, me.id) ? 'Sieg' : placeOf(b) ? `Platz ${placeOf(b)} von ${b.members.length}` : 'Beendet') : b.mode === 'gruppe' && b.winner ? `Platz ${placeOf(b)} von ${b.members.length}` : b.winner === me.id ? 'Sieg' : b.winner ? 'Niederlage' : 'Remis'}</span></li>`;
const neuesteZuerst = (a, b) => String(b.settled_at || b.created_at).localeCompare(String(a.settled_at || a.created_at));
async function vArchiv() {
  chrome(true); loading();
  const bets = (await api.listBets()).filter(b => b.archiv).sort(neuesteZuerst);
  app.innerHTML = `<a class="back" href="#/">‹ Alle Wetten</a><h1>Archiv</h1><p class="mut">Archivierte Wetten zählen weiter in deiner Bilanz. 90 Tage nach dem Ende kommen abgerechnete Wetten von selbst hierher.</p>
  ${bets.length ? `<ul class="hist">${bets.map(zeile).join('')}</ul>` : '<p>Hier ist noch nichts. Öffne eine abgeschlossene Wette und tippe auf „Archivieren“.</p>'}`;
}
async function vLedger() {
  chrome(true); loading();
  const [bets, debts] = await Promise.all([api.listBets(), api.debts()]);
  const rec = record(bets), open = debts.filter(d => !d.paid), paid = debts.filter(d => d.paid);
  const done = bets.filter(b => b.status === 'beendet').sort(neuesteZuerst);
  const tot = rec.w + rec.l, quote = tot ? Math.round(rec.w / tot * 100) : 0;
  const top = Object.entries(rec.rivals).sort((a, b) => b[1].n - a[1].n)[0];
  app.innerHTML = `${top ? `<section class="board" aria-label="Erzrivale"><div class="vs"><div><span class="nm">Du</span><b class="a">${top[1].w}</b></div><i>:</i><div><b class="b">${top[1].l}</b><span class="nm">${esc(top[0])}</span></div></div><div class="tug" role="img" aria-label="Bilanz gegen deinen Erzrivalen"><i class="a" style="width:${top[1].w + top[1].l ? Math.max(6, Math.min(94, top[1].w / (top[1].w + top[1].l) * 100)) : 50}%"></i><i class="b"></i></div><p>Dein Erzrivale</p></section>` : '<h1>Bilanz</h1>'}
  <div class="stats"><div class="stat"><b>${done.length}</b><span>abgeschlossene Wetten</span></div><div class="stat"><b>${quote} %</b><span>Siegquote im Duell</span></div></div>
  <h2 class="sub">Offene Einsätze</h2>
  ${open.length ? open.map(d => `<div class="card debt">${F.svg(d.what, 60, d.from_user === me.id)}<div style="flex:1"><b>${d.from_user === me.id ? 'Du schuldest ' + esc(d.t && d.t.name) : esc(d.f && d.f.name) + ' schuldet dir'}</b> ${esc(d.what)}<p class="mut">aus: ${esc(d.b && d.b.title)}</p></div><button class="btn" data-act="paid" data-id="${esc(d.id)}">Eingelöst</button></div>`).join('') : '<div class="card mut">Alles beglichen.</div>'}
  ${Object.keys(rec.rivals).length > 1 ? `<h3 class="sub">Gegen wen</h3><ul class="hist">${Object.entries(rec.rivals).map(([n, r]) => `<li><span class="d">${r.n} Wetten</span><span>${esc(n)}</span><span>${r.w}:${r.l}</span></li>`).join('')}</ul>` : ''}
  <h3 class="sub">Ewige Bilanz</h3>${done.length ? `<ul class="hist">${done.map(zeile).join('')}</ul>` : '<p class="mut">Noch keine abgeschlossene Wette.</p>'}
  ${paid.length ? `<p class="mut small">${paid.length} ${paid.length === 1 ? 'Einsatz' : 'Einsätze'} schon eingelöst.</p>` : ''}`;
}
async function vProfile() {
  chrome(true);
  const { anon, email, offen } = await api.konto();
  app.innerHTML = `<a class="back" href="#/">‹ Zurück</a><h1>Profil</h1><form id="nameform" class="card"><label for="nm">Dein Name</label><input id="nm" maxlength="40" required value="${esc(me.name)}"><p class="err" id="nerr"></p><button class="btn wide" type="submit">Speichern</button></form>
  ${anon ? `<div class="card warn"><p style="margin:0">Dein Konto hängt an diesem Browser. Wenn du die Browserdaten löschst oder dich abmeldest, kommst du nicht mehr an deine Wetten.</p></div>
  ${CFG.emailLogin ? `<form id="sichern" class="card"><h2>Konto sichern</h2><p class="mut small">${offen ? `Der Link an <b>${esc(offen)}</b> wartet noch auf dich. Du kannst dir hier auch einen neuen schicken lassen.` : 'Trag deine E-Mail-Adresse ein und bestätige den Link. Deine Wetten bleiben alle erhalten.'}</p>
  <label for="smail">E-Mail-Adresse</label><input id="smail" type="email" autocomplete="email" required placeholder="name@beispiel.de" value="${esc(offen)}">
  <p class="err" id="serr"></p><button class="btn red wide" type="submit">Link schicken</button>
  <p class="mut small">Deine Adresse nutzen wir nur für die Anmeldung. Deine Freunde sehen sie nicht. <a href="rechtliches.html">Datenschutz</a></p></form>` : ''}` : `<p class="mut small">Angemeldet als ${esc(email)}</p>`}
  ${anon ? '' : `<button class="btn ghost wide" data-act="logout">${api.demo ? 'Demo zurücksetzen' : 'Abmelden'}</button>`}`;
}

// ------------------------------------------------------------ Routing und Start
function setNav(h) { document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.go === h || ((h.startsWith('#/wette') || h === '#/archiv') && b.dataset.go === '#/') || (h.startsWith('#/neu') && b.dataset.go === '#/neu'))); }
async function route() {
  let h = location.hash || '#/';
  if (!h.startsWith('#/')) h = '#/';
  setNav(h); window.scrollTo(0, 0);
  try {
    if (h === '#/neu') vTemplates();
    else if (h === '#/neu/ki') await KI.neu();
    else if (h.startsWith('#/neu/')) vConfigure(decodeURIComponent(h.slice(6)));
    else if (h.startsWith('#/wette/')) await vBet(decodeURIComponent(h.slice(8)));
    else if (h === '#/bilanz') await vLedger();
    else if (h === '#/archiv') await vArchiv();
    else if (h === '#/profil') await vProfile();
    else await vList();
  } catch (e) { app.innerHTML = `<div class="card warn"><p style="margin:0">${esc(e.message || 'Fehler beim Laden.')}</p><button class="btn wide" data-act="reload">Nochmal versuchen</button></div>`; console.error(e); }
}
async function start() {
  try {
    const fromUrl = new URLSearchParams(location.search).get('einladung');
    const code = fromUrl || store.get(PENDING);
    if (fromUrl) store.set(PENDING, fromUrl);
    if (!api.uid()) { let inv = null; if (code) { try { inv = await api.getInvite(code); } catch (e) {} } return vLogin(inv); }
    me = await api.getProfile();
    if (!me) return vName();
    if (api.frist) await api.frist();
    if (code && !api.demo) return await vInvite(code);
    store.del(PENDING);
    route();
  } catch (e) { app.innerHTML = `<div class="card warn"><p style="margin:0">${esc(e.message)}</p><button class="btn wide" data-act="reload">Nochmal versuchen</button></div>`; console.error(e); }
}

// Was beim Öffnen eines E-Mail-Links aufgefallen ist und im Anmeldeformular nicht schon steht
function linkMelden() {
  if (api.link.wechsel) sheet(`<h2>Konto wechseln?</h2><p>In diesem Browser bist du schon${me ? ` als <b>${esc(me.name)}</b>` : ''} angemeldet, aber ohne E-Mail-Adresse. Der Link gehört zu einem anderen Konto.</p><p class="mut">Wenn du wechselst, kommst du an die Wetten des bisherigen Kontos nicht mehr heran.</p><div class="two"><button class="btn" data-act="kontoBleiben">Hier bleiben</button><button class="btn ghost" data-act="kontoWechseln">Wechseln</button></div>`, true);
  else if (api.link.fehler && api.uid()) sheet(`<h2>Link nicht mehr gültig</h2><p>${esc(api.link.fehler)}</p><button class="btn wide" data-act="close">Alles klar</button>`);
}

// ------------------------------------------------------------ Aktionen
const reload = () => (me ? route() : start());
const A = {
  reload,
  stichel: d => { closeSheet(); return A.talk(d); },
  revanche: async d => { try { const b = await api.getBet(d.id); if (!b) return; nochmal = b; location.hash = '#/neu/' + (TPL.some(t => t.id === b.template) ? b.template : 'eigene'); } catch (e) { fail(e); } },
  profile: () => { location.hash = '#/profil'; },
  copy: async () => { const v = $('#ilink').value; try { await navigator.clipboard.writeText(v); toast('Link kopiert'); } catch (e) { $('#ilink').select(); toast('Bitte Link markieren und kopieren'); } },
  stake: d => { $('#c-stake').value = STAKES[+d.i]; },
  talk: async d => { try { await api.addEntry(currentBet(), { kind: 'spruch', note: d.t }); route(); } catch (e) { fail(e); } },
  join: async d => {
    sheet('<span class="spin"></span><h2>Wette wird angenommen …</h2>', true);
    try { const id = await api.join(d.code); store.del(PENDING); closeSheet(); history.replaceState(null, '', baseUrl() + '#/wette/' + id); route(); toast('Wette gilt!'); } catch (e) { fail(e); }
  },
  decline: async d => { try { await api.decline(d.code); store.del(PENDING); history.replaceState(null, '', baseUrl() + '#/'); route(); toast('Einladung abgelehnt'); } catch (e) { fail(e); } },
  skipInvite: () => { store.del(PENDING); history.replaceState(null, '', baseUrl() + '#/'); route(); },
  leaveAsk: d => sheet(`<h2>${d.name ? esc(d.name) + ' entfernen?' : 'Gruppe verlassen?'}</h2><p class="mut">Über den Einladungslink kann man bis zum Start wieder beitreten.</p><div class="two"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn red" data-act="leaveDo" data-id="${esc(d.id)}" data-user="${esc(d.user)}">${d.name ? 'Entfernen' : 'Verlassen'}</button></div>`),
  leaveDo: async d => { try { await api.leaveGroup(d.id, d.user); closeSheet(); if (d.user === me.id) location.hash = '#/'; else route(); } catch (e) { fail(e); } },
  startAsk: d => sheet(`<h2>Mit ${people(+d.n)} starten?</h2><p class="mut">Danach stehen Regeln und Teilnehmer fest.</p><div class="two"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn red" data-act="startDo" data-id="${esc(d.id)}">Starten</button></div>`),
  startDo: async d => { try { await api.startGroup(d.id); closeSheet(); route(); toast('Challenge läuft. Wette gilt!'); } catch (e) { fail(e); } },
  demoCrew: async d => { await api.demoCrew(d.id); route(); },
  settleGroup: async d => { sheet('<span class="spin"></span><h2>Wird abgerechnet …</h2>', true); try { await api.settleGroup(d.id); closeSheet(); route(); } catch (e) { fail(e); } },
  cancel: d => sheet(`<h2>Wette wirklich löschen?</h2><p class="mut">Der Einladungslink funktioniert danach nicht mehr.</p><div class="two"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn red" data-act="cancelDo" data-id="${esc(d.id)}">Löschen</button></div>`),
  cancelDo: async d => { try { await api.cancelBet(d.id); closeSheet(); location.hash = '#/'; toast('Wette gelöscht'); } catch (e) { fail(e); } },
  demoAccept: async d => { await api.demoAccept(d.id); route(); toast('Marco hat angenommen. Wette gilt!'); },
  demoRival: async d => { await api.demoRival(d.id); route(); },
  delEntry: d => sheet(`<h2>Eintrag löschen?</h2><div class="two"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn red" data-act="delEntryDo" data-id="${esc(d.id)}">Löschen</button></div>`),
  delEntryDo: async d => { try { await api.deleteEntry(api.demo ? +d.id : d.id); closeSheet(); route(); } catch (e) { fail(e); } },
  settleAsk: d => sheet(`<h2>Jetzt abrechnen?</h2><p class="mut">${d.group ? 'Haben alle nachgetragen? ' : ''}Der Stand wird eingefroren und der Gewinner festgestellt. Das lässt sich nicht rückgängig machen.</p><div class="two"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn red" data-act="${d.group ? 'settleGroup' : 'settle'}" data-id="${esc(d.id)}">Abrechnen</button></div>`),
  settle: async d => {
    sheet('<span class="spin"></span><h2>Wird abgerechnet …</h2>', true);
    try {
      const w = await api.settle(d.id); const b = await api.getBet(d.id);
      sheet(`<div class="win ${w ? (w === me.id ? 'a' : 'b') : ''}">${w ? esc(w === me.id ? 'Sieg!' : rivalName(b)) : 'Remis'}</div><h2>${w ? (w === me.id ? 'Du hast gewonnen.' : esc(rivalName(b)) + ' hat gewonnen.') : 'Kein Sieger.'}</h2><p>${w ? (w === me.id ? esc(rivalName(b)) + ' schuldet dir' : 'Du schuldest ' + esc(rivalName(b))) + ': <strong>' + esc(b.stake) + '</strong>' : 'Bei Gleichstand wird kein Einsatz fällig.'}</p><div class="two"><button class="btn ghost" data-act="close">Schließen</button><a class="btn" href="#/bilanz">Zur Bilanz</a></div>`);
      route();
    } catch (e) { fail(e); }
  },
  paid: async d => { try { await api.markPaid(+d.id); route(); toast('Eingelöst. Schuld beglichen.'); } catch (e) { fail(e); } },
  kontoBleiben: () => { closeSheet(); toast('Alles bleibt, wie es war'); },
  kontoWechseln: async () => { quiet = true; try { await api.wechseln(); closeSheet(); me = null; await start(); } catch (e) { fail(new Error('Der Link ist inzwischen abgelaufen. Lass dir bitte einen neuen schicken.')); } finally { quiet = false; } },
  logout: async () => { try { await api.logout(); me = null; location.hash = '#/'; start(); } catch (e) { fail(e); } },
  close: closeSheet,
  archivAsk: d => sheet(`<h2>Ins Archiv?</h2><p>Die Wette verschwindet aus deiner Liste, zählt aber weiter in deiner Bilanz.</p><p class="mut">Sobald alle Beteiligten archiviert oder gelöscht haben, spätestens nach 90 Tagen, werden einzelne Einträge, Sprüche und Chat für immer entfernt. Der Endstand bleibt.</p><div class="two"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn red" data-act="ablegen" data-art="archiv" data-id="${esc(d.id)}">Archivieren</button></div>`),
  loeschAsk: d => sheet(`<h2>Wette löschen?</h2><p>Sie verschwindet für dich endgültig und zählt nicht mehr in deiner Bilanz.</p><p class="mut">Die anderen behalten sie, bis sie selbst löschen.</p><div class="two"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn red" data-act="ablegen" data-art="geloescht" data-id="${esc(d.id)}">Löschen</button></div>`),
  ablegen: async d => { try { await api.ablegen(d.id, d.art); closeSheet(); if (location.hash === '#/') route(); else location.hash = '#/'; toast(d.art === 'archiv' ? 'Im Archiv' : 'Wette gelöscht'); } catch (e) { fail(e); } },
  archivRaus: async d => { try { await api.ablegen(d.id, null); toast('Zurückgeholt'); route(); } catch (e) { fail(e); } },
  ...KI.aktionen
};
// Abstand aus eigener Sicht, null bei allem außer Duellen. Fehler hier dürfen das Eintragen nie stören.
const abstand = async id => {
  try { const b = await api.getBet(id); if (!b || b.mode !== 'duell' || !b.opponent) return null; const s = sums(b, await api.entries(id)); return { b, d: r6(mine(b, s).sc - theirs(b, s).sc) }; } catch (e) { return null; }
};
const currentBet = () => decodeURIComponent((location.hash || '').replace('#/wette/', ''));

document.addEventListener('click', e => {
  const s = $('#sheet'); if (e.target === s && !s.dataset.lock) { closeSheet(); return; }
  if (e.target.closest('#sheet a')) closeSheet();
  const g = e.target.closest('[data-go]'); if (g) { location.hash = g.dataset.go; return; }
  const b = e.target.closest('[data-act]'); if (b && A[b.dataset.act]) { e.preventDefault(); A[b.dataset.act](b.dataset); }
});
document.addEventListener('change', e => {
  const id = e.target.id;
  if (id === 'c-mode') {
    const solo = e.target.value === 'solo', grp = e.target.value === 'gruppe';
    $('#c-solo').hidden = !solo; $('#c-paybox').hidden = !grp;
    const hb = $('#c-hcbox'); if (hb) { hb.hidden = solo; $('#c-bobox').hidden = grp; $('#c-hcgroup').hidden = !grp; }
  }
  if (id === 'c-hc') $('#c-hcvals').hidden = !e.target.checked;
});
document.addEventListener('submit', async e => {
  e.preventDefault(); const id = e.target.id;
  if (KI.absenden(e.target)) return;
  if (id === 'quick') {
    const name = $('#qname').value.trim(), btn = e.target.querySelector('button');
    if (!name) { $('#qerr').textContent = 'Bitte einen Namen eingeben.'; return; }
    btn.disabled = true; quiet = true;
    try { await api.loginAnon(); await api.saveProfile(name); me = await api.getProfile(); quiet = false; start(); }
    catch (err) { quiet = false; btn.disabled = false; $('#qerr').textContent = /anonymous/i.test(err.message) ? 'Die Anmeldung ohne E-Mail ist in Supabase noch nicht eingeschaltet (siehe README).' : err.message; }
  }
  if (id === 'login') {
    const email = $('#email').value.trim(), btn = e.target.querySelector('button');
    if (!mailOk(email)) { $('#lerr').textContent = 'Bitte eine gültige E-Mail-Adresse eingeben.'; return; }
    btn.disabled = true;
    try { await api.login(email, store.get(PENDING)); e.target.innerHTML = postfach(email, 'Tipp ihn an und du bist angemeldet.'); }
    catch (err) { btn.disabled = false; $('#lerr').textContent = mailFehler(err); }
  }
  if (id === 'sichern') {
    const email = $('#smail').value.trim(), btn = e.target.querySelector('button');
    if (!mailOk(email)) { $('#serr').textContent = 'Bitte eine gültige E-Mail-Adresse eingeben.'; return; }
    btn.disabled = true;
    try { const u = await api.sichern(email); if (!u.is_anonymous) { toast('Konto gesichert'); return route(); } e.target.innerHTML = postfach(email, 'Sobald du ihn antippst, ist dein Konto gesichert.'); }
    catch (err) { btn.disabled = false; $('#serr').textContent = mailFehler(err); }
  }
  if (id === 'nameform') {
    const name = $('#nm').value.trim(); if (!name) { $('#nerr').textContent = 'Bitte einen Namen eingeben.'; return; }
    try { await api.saveProfile(name); me = await api.getProfile(); toast('Gespeichert'); if (location.hash === '#/profil') route(); else start(); } catch (err) { $('#nerr').textContent = err.message; }
  }
  if (id === 'cfg') {
    const tid = e.target.dataset.tid, own = tid === 'eigene', t = own ? null : TPL.find(x => x.id === tid);
    const mode = $('#c-mode') ? $('#c-mode').value : t.mode, grp = mode === 'gruppe', unit = own ? $('#c-unit').value.trim() : t.unit;
    const title = $('#c-title').value.trim(), end = $('#c-end').value, stake = $('#c-stake').value.trim();
    const target = parseFloat($('#c-target').value), hcOn = mode !== 'solo' && $('#c-hc') && $('#c-hc').checked;
    const bc = parseFloat(($('#c-bc') || {}).value), bo = parseFloat(($('#c-bo') || {}).value);
    let err = '';
    if (!title) err = 'Bitte einen Titel eingeben.';
    else if (!unit) err = 'Bitte angeben, was gezählt wird.';
    else if (!end || pd(end) < today()) err = 'Das Ende darf nicht in der Vergangenheit liegen.';
    else if (mode === 'solo' && !(target > 0)) err = 'Bitte ein Ziel größer als 0 angeben.';
    else if (hcOn && grp && !(bc > 0)) err = 'Für das Handicap braucht es deinen Schnitt.';
    else if (hcOn && !grp && !(bc > 0 && bo > 0)) err = 'Für das Handicap braucht es den Schnitt von beiden.';
    else if (!stake) err = 'Bitte einen Einsatz festlegen.';
    if (err) { $('#cerr').textContent = err; return; }
    const rules = $('#c-rules').value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 12);
    if (grp) rules.push('Bei Gleichstand liegt vorn, wer seinen Stand zuerst erreicht hat', 'Nachtragen geht bis einen Tag nach dem Ende');
    if (hcOn) rules.push(grp ? 'Handicap: Gewertet wird der Anteil am eigenen Schnitt, den jeder beim Beitreten angibt' : `Handicap: Gewertet wird der Anteil am eigenen Schnitt (Ersteller ${n1(bc)} ${unit}, Gegner ${n1(bo)} ${unit})`);
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      const bet = { template: tid, title, mode, unit, target: mode === 'solo' ? target : null, end_date: end, proof: $('#c-proof').value.trim() || 'Ehrenwort', stake, rules, solo_side: mode === 'solo' ? $('#c-who').value : null, hc_type: hcOn ? 'prozent' : 'keine', base_creator: hcOn ? bc : null, base_opponent: hcOn && !grp ? bo : null };
      if (grp) bet.payer = $('#c-payer').value;
      const r = await api.createBet(bet);
      location.hash = '#/wette/' + r.id; toast(grp ? 'Angelegt. Jetzt die Gruppe einladen!' : 'Wette angelegt. Jetzt Gegner einladen!');
    } catch (er) { btn.disabled = false; $('#cerr').textContent = grp && /payer|bets_mode/.test(er.message) ? 'Gruppen sind in der Datenbank noch nicht eingerichtet (supabase/gruppen.sql, siehe README).' : er.message; }
  }
  if (id === 'joingroup') {
    const f = e.target, base = f.dataset.hc ? parseFloat($('#j-base').value) : null, btn = f.querySelector('button');
    if (f.dataset.hc && !(base > 0)) { $('#jerr').textContent = 'Bitte deinen Schnitt angeben.'; return; }
    btn.disabled = true;
    try { const bid = await api.joinGroup(f.dataset.code, base); store.del(PENDING); history.replaceState(null, '', baseUrl() + '#/wette/' + bid); route(); toast('Du bist dabei!'); }
    catch (er) { btn.disabled = false; $('#jerr').textContent = er.message; }
  }
  if (id === 'entry') {
    const v = parseFloat(String($('#amt').value).replace(',', '.'));
    if (!(v > 0)) { $('#eerr').textContent = 'Bitte eine Menge größer als 0 eingeben.'; return; }
    const knopf = e.target.querySelector('button[type=submit]'); knopf.disabled = true; // Doppeltippen darf nicht doppelt eintragen
    try {
      const bid = currentBet(), note = $('#note').value.trim(), vor = await abstand(bid); // Notiz vorher lesen: Beim Weiterklicken ist das Formular weg
      await api.addEntry(bid, { kind: 'fortschritt', amount: v, note });
      const nach = vor && await abstand(bid); await route();
      if (nach && vor.d <= 0 && nach.d > 0 && currentBet() === bid) sheet(`<div class="flip">${F.svg(nach.b.stake, 130)}<h2>Führungs&shy;wechsel!</h2><p>Du liegst jetzt vor <em>${esc(rivalName(nach.b))}</em>.</p><button class="btn red wide" data-act="stichel" data-t="Na, wie ist die Aussicht von hinten?">„Na, wie ist die Aussicht von hinten?“</button><button class="btn ghost wide" data-act="close">Still genießen</button></div>`);
      else toast('Eingetragen');
    } catch (er) { knopf.disabled = false; const f = $('#eerr'); if (f) f.textContent = er.message; }
  }
  if (id === 'talk') {
    const v = $('#talkin').value.trim(); if (!v) return;
    try { await api.addEntry(currentBet(), { kind: 'spruch', note: v }); route(); } catch (er) { fail(er); }
  }
});
window.addEventListener('hashchange', () => { closeSheet(); if (me) route(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && me && !KI.bearbeitet() && !$('#sheet').classList.contains('on') && !document.activeElement.matches('input,textarea,select')) route(); });

(async () => {
  $('#demo').hidden = !DEMO;
  try { api = DEMO ? demoApi() : supaApi(); await api.init(() => { if (!quiet) { me = null; start(); } }); await start(); linkMelden(); }
  catch (e) { app.innerHTML = `<div class="card warn"><p style="margin:0">${esc(e.message)}</p></div>`; console.error(e); }
})();
})();
