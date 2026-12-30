-- Wette gilt. – Frei gebaute Challenges (KI-Baupläne, Regel-Chat, Abstimmung)
-- Nach schema.sql und gruppen.sql einmal komplett im Supabase SQL Editor ausführen.
-- Bestehende Wetten bleiben unverändert. Mehrfaches Ausführen schadet nicht.
-- gruppen.sql danach nicht noch einmal ausführen, sonst fehlen die Regeln für Baupläne wieder.
--
-- Eine frei gebaute Challenge ist eine Gruppe (bets.mode = 'gruppe') mit einem Bauplan (bets.plan).
-- Baupläne, Einträge und Abrechnung schreibt nur der Dienst supabase/functions/ki (service_role),
-- weil er sie vorher mit demselben Rechenwerk prüft, das auch die App benutzt.

begin;

-- ---------------------------------------------------------------- Tabellen

alter table public.bets add column if not exists plan jsonb;
alter table public.bets add column if not exists satz text;
alter table public.bets add column if not exists start_date date;
alter table public.bets add column if not exists sieger uuid[];
-- Zählt bei jeder Änderung hoch. So merkt der Dienst, wenn sich zwischen Prüfen und Schreiben etwas geändert hat.
alter table public.bets add column if not exists ki_stand int not null default 0;
alter table public.members add column if not exists termin date;

create table if not exists public.ki_eintraege (
  id bigint generated always as identity primary key,
  bet_id uuid not null references public.bets(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  art text not null check (art in ('eintrag', 'bewertung', 'tipp', 'ergebnis', 'spiel')),
  tag int not null,
  runde int not null default 0,
  fuer uuid references public.profiles(id) on delete cascade,
  werte jsonb not null default '{}',
  spiel jsonb,
  status text not null default 'ok' check (status in ('ok', 'offen', 'bestritten')),
  geprueft_von uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ki_eintraege_bet_idx on public.ki_eintraege(bet_id);
create unique index if not exists ki_eine_bewertung on public.ki_eintraege(bet_id, user_id, fuer) where art = 'bewertung';
create unique index if not exists ki_ein_tipp on public.ki_eintraege(bet_id, user_id, runde) where art = 'tipp';
create unique index if not exists ki_ein_ergebnis on public.ki_eintraege(bet_id, runde) where art = 'ergebnis';
create unique index if not exists ki_ein_spiel on public.ki_eintraege(bet_id, (spiel->>'key')) where art = 'spiel';

create table if not exists public.ki_chat (
  id bigint generated always as identity primary key,
  bet_id uuid not null references public.bets(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  von text not null check (von in ('mensch', 'ki', 'info')),
  text text not null check (char_length(text) between 1 and 800),
  created_at timestamptz not null default now()
);
create index if not exists ki_chat_bet_idx on public.ki_chat(bet_id);

create table if not exists public.ki_antraege (
  id bigint generated always as identity primary key,
  bet_id uuid not null references public.bets(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  plan jsonb not null,
  status text not null default 'offen' check (status in ('offen', 'angenommen', 'abgelehnt', 'ersetzt')),
  created_at timestamptz not null default now()
);
create unique index if not exists ki_ein_offener_antrag on public.ki_antraege(bet_id) where status = 'offen';

create table if not exists public.ki_stimmen (
  antrag_id bigint not null references public.ki_antraege(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (antrag_id, user_id)
);

-- Wer hat die KI wann benutzt? Nur für die Obergrenzen, ohne Inhalte.
create table if not exists public.ki_nutzung (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  art text not null,
  created_at timestamptz not null default now()
);
create index if not exists ki_nutzung_zeit_idx on public.ki_nutzung(created_at);

-- Kein direkter Zugriff: Alles läuft über die Funktionen unten
alter table public.ki_eintraege enable row level security;
alter table public.ki_chat enable row level security;
alter table public.ki_antraege enable row level security;
alter table public.ki_stimmen enable row level security;
alter table public.ki_nutzung enable row level security;
revoke all on public.ki_eintraege, public.ki_chat, public.ki_antraege, public.ki_stimmen, public.ki_nutzung from anon, authenticated;

-- Baupläne kann niemand am Dienst vorbei anlegen
drop policy if exists "Bauplan nur über den Dienst" on public.bets;
create policy "Bauplan nur über den Dienst" on public.bets as restrictive for insert to authenticated
  with check (plan is null and satz is null and start_date is null and sieger is null and ki_stand = 0);

-- ---------------------------------------------------------------- Hilfsfunktionen

create or replace function public.ki_heute()
returns date language sql stable set search_path = public as $$
  select (now() at time zone 'Europe/Berlin')::date;
$$;

create or replace function public.hat_bauplan(p_bet uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.bets where id = p_bet and plan is not null);
$$;
-- In der alten Tabelle gibt es für diese Challenges nur Sprüche
drop policy if exists "Bauplan ohne alten Fortschritt" on public.entries;
create policy "Bauplan ohne alten Fortschritt" on public.entries as restrictive for insert to authenticated
  with check (kind = 'spruch' or not public.hat_bauplan(bet_id));

-- Bauplan gilt ab jetzt: die Felder, die der Rest der App liest, mitziehen
create or replace function public.ki_uebernehmen(p_bet uuid, p_plan jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare alt jsonb;
begin
  select plan into alt from public.bets where id = p_bet;
  update public.bets set
    plan = p_plan, title = left(p_plan->>'titel', 120), stake = left(p_plan->>'einsatz', 80),
    proof = left(p_plan->'nachweis'->>'text', 80), payer = p_plan->>'zahler',
    rules = array(select jsonb_array_elements_text(p_plan->'regeln')),
    end_date = public.ki_heute() + (p_plan->>'dauer_tage')::int - 1,
    ki_stand = ki_stand + 1
    where id = p_bet;
  -- Andere Handicap-Frage: Die alten Antworten passen nicht mehr
  if alt->'handicap' is distinct from p_plan->'handicap' then
    update public.members set base = null where bet_id = p_bet;
  end if;
end $$;

-- Haben alle aktuellen Mitglieder zugestimmt? Dann gilt der Vorschlag.
create or replace function public.ki_auszaehlen(p_bet uuid)
returns void language plpgsql security definer set search_path = public as $$
declare a public.ki_antraege;
begin
  select * into a from public.ki_antraege where bet_id = p_bet and status = 'offen';
  if not found then return; end if;
  if exists (
    select 1 from public.members m where m.bet_id = p_bet
      and not exists (select 1 from public.ki_stimmen s where s.antrag_id = a.id and s.user_id = m.user_id)
  ) then return; end if;
  update public.ki_antraege set status = 'angenommen' where id = a.id;
  perform public.ki_uebernehmen(p_bet, a.plan);
  insert into public.ki_chat (bet_id, von, text) values (p_bet, 'info',
    case when (select count(*) from public.members where bet_id = p_bet) = 1 then 'Die neuen Regeln gelten.' else 'Alle haben zugestimmt. Die neuen Regeln gelten.' end);
end $$;

-- ---------------------------------------------------------------- Nur für den Dienst (service_role)

-- Obergrenzen. Liefert null, wenn die Anfrage in Ordnung ist, sonst den Grund.
create or replace function public.ki_zaehlen(p_user uuid, p_art text, p_gesamt int)
returns text language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext('ki_nutzung'));
  delete from public.ki_nutzung where created_at < now() - interval '30 days';
  select count(*) into n from public.ki_nutzung where created_at > now() - interval '1 day';
  if n >= p_gesamt then return 'Die KI hat für heute genug gebaut. Morgen geht es weiter.'; end if;
  select count(*) into n from public.ki_nutzung where user_id = p_user and created_at > now() - interval '1 minute';
  if n >= 5 then return 'Das ging etwas schnell. Warte bitte eine Minute.'; end if;
  select count(*) into n from public.ki_nutzung where user_id = p_user and art = p_art and created_at > now() - interval '1 day';
  if n >= (case p_art when 'bauen' then 10 else 40 end) then return 'Du hast dein Tageslimit für die KI erreicht. Morgen geht es weiter.'; end if;
  insert into public.ki_nutzung (user_id, art) values (p_user, p_art);
  return null;
end $$;

create or replace function public.ki_anlegen(p_user uuid, p_satz text, p_plan jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Bitte zuerst einen Namen festlegen'; end if;
  if (select count(*) from public.bets where creator = p_user and plan is not null and created_at > now() - interval '1 day') >= 30 then
    raise exception 'Heute hast du schon sehr viele Challenges angelegt. Morgen geht es weiter.';
  end if;
  insert into public.bets (template, title, mode, unit, end_date, stake, creator, satz)
    values ('ki', 'Challenge', 'gruppe', 'Punkte', public.ki_heute(), 'Ehre', p_user, left(p_satz, 600)) returning id into v;
  perform public.ki_uebernehmen(v, p_plan);
  return v;
end $$;

-- Alles zu einer Challenge, unverdeckt. Nur wenn p_user dabei ist.
create or replace function public.ki_laden(p_user uuid, p_bet uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.members where bet_id = p_bet and user_id = p_user) then raise exception 'Keine Berechtigung'; end if;
  return (select jsonb_build_object(
    'status', b.status, 'plan', b.plan, 'satz', b.satz, 'start_date', b.start_date, 'end_date', b.end_date, 'stand', b.ki_stand, 'creator', b.creator,
    'mitglieder', (select jsonb_agg(jsonb_build_object('id', m.user_id, 'basis', m.base, 'termin', m.termin) order by m.joined_at, m.user_id) from public.members m where m.bet_id = b.id),
    'eintraege', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'p', e.user_id, 'art', e.art, 'tag', e.tag, 'fuer', e.fuer, 'werte', e.werte, 'status', e.status, 'zeit', e.created_at) || coalesce(e.spiel, '{}') order by e.id) from public.ki_eintraege e where e.bet_id = b.id), '[]'),
    'chat', coalesce((select jsonb_agg(x.j order by x.id) from (select c.id, jsonb_build_object('von', c.von, 'user', c.user_id, 'text', c.text) as j from public.ki_chat c where c.bet_id = b.id order by c.id desc limit 12) x), '[]'),
    'antrag', (select a.plan from public.ki_antraege a where a.bet_id = b.id and a.status = 'offen')
  ) from public.bets b where b.id = p_bet and b.plan is not null);
end $$;

-- Nachricht, Antwort der KI und, falls vorhanden, ihr Vorschlag
create or replace function public.ki_chat_schreiben(p_user uuid, p_bet uuid, p_stand int, p_text text, p_antwort text, p_plan jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets; v bigint;
begin
  select * into b from public.bets where id = p_bet and plan is not null for update;
  if not found or not exists (select 1 from public.members where bet_id = p_bet and user_id = p_user) then raise exception 'Keine Berechtigung'; end if;
  if b.status <> 'offen' then raise exception 'Seit dem Start stehen die Regeln fest'; end if;
  insert into public.ki_chat (bet_id, user_id, von, text) values (p_bet, p_user, 'mensch', left(p_text, 400));
  if p_plan is not null and b.ki_stand <> p_stand then
    insert into public.ki_chat (bet_id, von, text) values (p_bet, 'ki', 'Während ich überlegt habe, hat sich bei den Regeln etwas geändert. Schreib deinen Wunsch bitte noch einmal.');
    return;
  end if;
  insert into public.ki_chat (bet_id, von, text) values (p_bet, 'ki', left(p_antwort, 800));
  if p_plan is null then return; end if;
  update public.ki_antraege set status = 'ersetzt' where bet_id = p_bet and status = 'offen';
  insert into public.ki_antraege (bet_id, user_id, plan) values (p_bet, p_user, p_plan) returning id into v;
  insert into public.ki_stimmen (antrag_id, user_id) values (v, p_user);
  update public.bets set ki_stand = ki_stand + 1 where id = p_bet;
  perform public.ki_auszaehlen(p_bet);
end $$;

-- Geprüften Eintrag speichern. false heißt: Stand ist veraltet, bitte neu laden und prüfen.
create or replace function public.ki_eintragen(p_user uuid, p_bet uuid, p_stand int, p_e jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare b public.bets;
begin
  select * into b from public.bets where id = p_bet and plan is not null for update;
  if not found or not exists (select 1 from public.members where bet_id = p_bet and user_id = p_user) then raise exception 'Keine Berechtigung'; end if;
  if b.status <> 'aktiv' then raise exception 'Diese Challenge läuft gerade nicht'; end if;
  if b.ki_stand <> p_stand then return false; end if;
  insert into public.ki_eintraege (bet_id, user_id, art, tag, runde, fuer, werte, spiel, status)
    values (p_bet, p_user, p_e->>'art', (p_e->>'tag')::int, (p_e->>'runde')::int, (p_e->>'fuer')::uuid, p_e->'werte',
      case when p_e->>'art' = 'spiel' then jsonb_build_object('key', p_e->'key', 'a', p_e->'a', 'b', p_e->'b', 'ta', p_e->'ta', 'tb', p_e->'tb') end,
      case when p_e->>'art' = 'eintrag' and b.plan->'nachweis'->>'pruefung' = 'bestaetigung' then 'offen' else 'ok' end);
  update public.bets set ki_stand = ki_stand + 1 where id = p_bet;
  return true;
end $$;

-- Ergebnis festschreiben. Ein Einsatz wird nur bei genau einem Sieger als Schuld notiert.
create or replace function public.ki_abschliessen(p_user uuid, p_bet uuid, p_stand int, p_plaetze jsonb, p_sieger uuid[], p_zahler uuid[])
returns boolean language plpgsql security definer set search_path = public as $$
declare b public.bets;
begin
  select * into b from public.bets where id = p_bet and plan is not null for update;
  if not found or not exists (select 1 from public.members where bet_id = p_bet and user_id = p_user) then raise exception 'Keine Berechtigung'; end if;
  if b.status <> 'aktiv' then raise exception 'Diese Challenge ist nicht aktiv'; end if;
  if b.ki_stand <> p_stand then return false; end if;
  update public.members set place = (p_plaetze->>(user_id::text))::int where bet_id = p_bet;
  if cardinality(p_sieger) = 1 then
    insert into public.debts (bet_id, from_user, to_user, what)
      select p_bet, z, p_sieger[1], b.stake from unnest(p_zahler) z where z <> p_sieger[1];
  end if;
  update public.bets set status = 'beendet', sieger = p_sieger, winner = case when cardinality(p_sieger) = 1 then p_sieger[1] end,
    settled_at = now(), ki_stand = ki_stand + 1 where id = p_bet;
  return true;
end $$;

-- ---------------------------------------------------------------- Für die App

-- Einträge, Chat und offener Vorschlag. Fremde Tipps und Noten bleiben verdeckt, bis sie zählen.
create or replace function public.ki_ansicht(p_bet uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b public.bets; n int; alle boolean;
begin
  if not public.is_member(p_bet) then raise exception 'Keine Berechtigung'; end if;
  select * into b from public.bets where id = p_bet;
  select count(*) into n from public.members where bet_id = p_bet;
  alle := b.status = 'beendet' or (select count(*) from public.ki_eintraege where bet_id = p_bet and art = 'bewertung') >= n * (n - 1);
  return jsonb_build_object(
    'heute', public.ki_heute(),
    'eintraege', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'p', e.user_id, 'art', e.art, 'tag', e.tag, 'fuer', e.fuer, 'status', e.status, 'geprueft_von', e.geprueft_von, 'zeit', e.created_at,
          'zu', x.zu, 'werte', case when x.zu then '{}'::jsonb else e.werte end) || coalesce(e.spiel, '{}') order by e.id)
      from public.ki_eintraege e
      cross join lateral (select e.user_id <> auth.uid() and (
        (e.art = 'bewertung' and not alle)
        or (e.art = 'tipp' and b.status <> 'beendet' and not exists (select 1 from public.ki_eintraege g where g.bet_id = p_bet and g.art = 'ergebnis' and g.runde = e.runde))
      ) as zu) x
      where e.bet_id = p_bet), '[]'),
    'chat', coalesce((select jsonb_agg(c.j order by c.id) from (
      select id, jsonb_build_object('von', von, 'user', user_id, 'text', text) as j from public.ki_chat where bet_id = p_bet order by id desc limit 60) c), '[]'),
    'antrag', (select jsonb_build_object('id', a.id, 'user', a.user_id, 'plan', a.plan, 'ja', (select jsonb_agg(s.user_id) from public.ki_stimmen s where s.antrag_id = a.id))
      from public.ki_antraege a where a.bet_id = p_bet and a.status = 'offen')
  );
end $$;

create or replace function public.ki_stimme(p_antrag bigint, p_ja boolean)
returns void language plpgsql security definer set search_path = public as $$
declare a public.ki_antraege; b public.bets; wer text;
begin
  select * into a from public.ki_antraege where id = p_antrag;
  if not found or not public.is_member(a.bet_id) then raise exception 'Keine Berechtigung'; end if;
  select * into b from public.bets where id = a.bet_id for update;
  if b.status <> 'offen' then raise exception 'Seit dem Start stehen die Regeln fest'; end if;
  if not exists (select 1 from public.ki_antraege where id = p_antrag and status = 'offen') then raise exception 'Über diesen Vorschlag ist schon entschieden'; end if;
  if p_ja then
    insert into public.ki_stimmen (antrag_id, user_id) values (p_antrag, auth.uid()) on conflict do nothing;
    perform public.ki_auszaehlen(a.bet_id);
  else
    select name into wer from public.profiles where id = auth.uid();
    update public.ki_antraege set status = 'abgelehnt' where id = p_antrag;
    update public.bets set ki_stand = ki_stand + 1 where id = a.bet_id;
    insert into public.ki_chat (bet_id, von, text) values (a.bet_id, 'info',
      wer || case when a.user_id = auth.uid() then ' hat den Vorschlag zurückgezogen.' else ' ist dagegen.' end || ' Es bleibt bei den bisherigen Regeln.');
  end if;
end $$;

-- Eigener Normalwert fürs Handicap, nur vor dem Start
create or replace function public.ki_basis(p_bet uuid, p_base numeric)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets;
begin
  select * into b from public.bets where id = p_bet and plan is not null for update;
  if not found or not public.is_member(p_bet) then raise exception 'Keine Berechtigung'; end if;
  if b.status <> 'offen' then raise exception 'Seit dem Start stehen die Normalwerte fest'; end if;
  if coalesce(p_base, 0) <= 0 then raise exception 'Bitte einen Wert größer als 0 angeben'; end if;
  update public.members set base = p_base where bet_id = p_bet and user_id = auth.uid();
end $$;

-- Termin verschieben: den eigenen, oder wer die Challenge angelegt hat, jeden. Liegt er später, verlängert sich die Challenge.
create or replace function public.ki_termin(p_bet uuid, p_user uuid, p_datum date)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets;
begin
  select * into b from public.bets where id = p_bet and plan->>'ablauf' = 'bewerten' for update;
  if not found or not public.is_member(p_bet) then raise exception 'Keine Berechtigung'; end if;
  if b.status <> 'aktiv' then raise exception 'Termine gibt es erst nach dem Start'; end if;
  if p_datum is null or p_datum < public.ki_heute() or p_datum > public.ki_heute() + 365 then raise exception 'Bitte einen Tag ab heute wählen'; end if;
  if b.plan->'bewertung'->>'modus' = 'gemeinsam' then
    if auth.uid() <> b.creator then raise exception 'Den gemeinsamen Termin verschiebt, wer die Challenge angelegt hat'; end if;
    if exists (select 1 from public.ki_eintraege where bet_id = p_bet) then raise exception 'Es wurde schon bewertet'; end if;
    update public.members set termin = p_datum where bet_id = p_bet;
  elsif b.plan->'bewertung'->>'modus' = 'reihum' then
    if auth.uid() not in (p_user, b.creator) then raise exception 'Du kannst nur deinen eigenen Termin verschieben'; end if;
    if exists (select 1 from public.ki_eintraege where bet_id = p_bet and fuer = p_user) then raise exception 'Dieser Termin wurde schon bewertet'; end if;
    update public.members set termin = p_datum where bet_id = p_bet and user_id = p_user;
    if not found then raise exception 'Keine Berechtigung'; end if;
  else raise exception 'Diese Challenge hat keine Termine';
  end if;
  update public.bets set end_date = greatest(end_date, p_datum), ki_stand = ki_stand + 1 where id = p_bet;
end $$;

-- Bestätigen oder anzweifeln, nie den eigenen Eintrag. Zweifel nimmt nur zurück, wer gezweifelt hat.
create or replace function public.ki_eintrag_status(p_id bigint, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare e public.ki_eintraege; v uuid;
begin
  select bet_id into v from public.ki_eintraege where id = p_id;
  if v is null or not public.is_member(v) then raise exception 'Keine Berechtigung'; end if;
  perform 1 from public.bets where id = v and status = 'aktiv' for update;
  if not found then raise exception 'Diese Challenge läuft nicht mehr'; end if;
  select * into e from public.ki_eintraege where id = p_id;
  if not found then raise exception 'Diesen Eintrag gibt es nicht mehr'; end if;
  if e.art <> 'eintrag' or e.user_id = auth.uid() or p_status not in ('ok', 'bestritten') then raise exception 'Das geht bei diesem Eintrag nicht'; end if;
  if e.status = 'bestritten' and e.geprueft_von is distinct from auth.uid() then raise exception 'Den Zweifel kann nur zurücknehmen, wer ihn geäußert hat'; end if;
  update public.ki_eintraege set status = p_status, geprueft_von = auth.uid() where id = p_id;
  update public.bets set ki_stand = ki_stand + 1 where id = v;
end $$;

-- Eigenen Eintrag zurücknehmen. Noten und Tipps bleiben, sonst könnte man sie nachträglich anpassen.
create or replace function public.ki_eintrag_loeschen(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  select bet_id into v from public.ki_eintraege where id = p_id and user_id = auth.uid();
  if v is null then raise exception 'Keine Berechtigung'; end if;
  perform 1 from public.bets where id = v and status = 'aktiv' and public.ki_heute() <= end_date + 1 for update;
  if not found then raise exception 'Dafür ist es zu spät'; end if;
  delete from public.ki_eintraege where id = p_id and art in ('eintrag', 'ergebnis', 'spiel');
  if not found then raise exception 'Tipps und Bewertungen lassen sich nicht zurücknehmen'; end if;
  update public.bets set ki_stand = ki_stand + 1 where id = v;
end $$;

-- ---------------------------------------------------------------- Vorhandene Funktionen erweitern

drop function if exists public.get_invite(text);
create function public.get_invite(p_code text)
returns table (
  id uuid, title text, mode text, unit text, target numeric, end_date date,
  stake text, rules text[], proof text, hc_type text, base_creator numeric,
  base_opponent numeric, solo_side text, status text, creator uuid, creator_name text,
  payer text, member_count int, joined boolean, plan jsonb
)
language sql stable security definer set search_path = public as $$
  select b.id, b.title, b.mode, b.unit, b.target, b.end_date, b.stake, b.rules, b.proof,
         b.hc_type, b.base_creator, b.base_opponent, b.solo_side, b.status, b.creator, p.name,
         b.payer, (select count(*)::int from public.members m where m.bet_id = b.id), public.is_member(b.id), b.plan
  from public.bets b join public.profiles p on p.id = b.creator
  where b.invite_code = p_code;
$$;

create or replace function public.join_group(p_code text, p_base numeric default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare b public.bets; hoechstens int;
begin
  if auth.uid() is null then raise exception 'Bitte zuerst anmelden'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Bitte zuerst einen Namen festlegen';
  end if;
  select * into b from public.bets where invite_code = p_code and mode = 'gruppe' for update;
  if not found then raise exception 'Diese Einladung ist nicht mehr gültig'; end if;
  if exists (select 1 from public.members where bet_id = b.id and user_id = auth.uid()) then return b.id; end if;
  if b.status <> 'offen' then raise exception 'Diese Gruppe ist schon gestartet'; end if;
  hoechstens := coalesce((b.plan->'personen'->>'max')::int, 10);
  if (select count(*) from public.members where bet_id = b.id) >= hoechstens then
    raise exception 'Diese Gruppe ist voll (höchstens % Personen)', hoechstens;
  end if;
  if b.hc_type = 'prozent' and coalesce(p_base, 0) <= 0 then raise exception 'Bitte deinen Schnitt angeben'; end if;
  insert into public.members (bet_id, user_id, base)
    values (b.id, auth.uid(), case when b.hc_type = 'prozent' then p_base end);
  return b.id;
end $$;

create or replace function public.leave_group(p_bet uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets;
begin
  select * into b from public.bets where id = p_bet and mode = 'gruppe' for update;
  if not found or auth.uid() is null or auth.uid() not in (p_user, b.creator) then raise exception 'Keine Berechtigung'; end if;
  if b.status <> 'offen' then raise exception 'Nach dem Start kann niemand mehr aussteigen'; end if;
  if p_user = b.creator then raise exception 'Zieh stattdessen die Challenge zurück'; end if;
  delete from public.members where bet_id = b.id and user_id = p_user;
  -- Fehlte nur noch diese Stimme, gilt der Vorschlag der Übrigen
  if b.plan is not null then perform public.ki_auszaehlen(b.id); end if;
end $$;

create or replace function public.start_group(p_bet uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets; n int;
begin
  select * into b from public.bets where id = p_bet and mode = 'gruppe' for update;
  if not found or auth.uid() is null or b.creator <> auth.uid() then raise exception 'Keine Berechtigung'; end if;
  if b.status <> 'offen' then raise exception 'Diese Gruppe ist schon gestartet'; end if;
  select count(*) into n from public.members where bet_id = b.id;
  if b.plan is not null then
    if n < (b.plan->'personen'->>'min')::int then raise exception 'Es braucht mindestens % Personen', b.plan->'personen'->>'min'; end if;
    if n > (b.plan->'personen'->>'max')::int then raise exception 'Nach den Regeln sind höchstens % Personen dabei', b.plan->'personen'->>'max'; end if;
    if exists (select 1 from public.ki_antraege where bet_id = b.id and status = 'offen') then raise exception 'Stimmt zuerst über den offenen Vorschlag ab'; end if;
    if jsonb_typeof(b.plan->'handicap') = 'object' and exists (select 1 from public.members where bet_id = b.id and base is null) then
      raise exception 'Es fehlen noch Normalwerte für das Handicap';
    end if;
    update public.bets set status = 'aktiv', start_date = public.ki_heute(),
      end_date = public.ki_heute() + (b.plan->>'dauer_tage')::int - 1, ki_stand = ki_stand + 1 where id = b.id;
    return;
  end if;
  if b.end_date < current_date then raise exception 'Das Enddatum ist schon vorbei'; end if;
  if n < 3 then raise exception 'Es braucht mindestens 3 Personen'; end if;
  update public.bets set status = 'aktiv' where id = b.id;
end $$;

-- settle_group zählt nur die alten Einträge. Für Baupläne rechnet der Dienst ab, deshalb hier sperren.
create or replace function public.nur_dienst_rechnet_ab()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.plan is not null and new.status = 'beendet' and old.status = 'aktiv' and new.sieger is null then
    raise exception 'Diese Challenge rechnet der KI-Dienst ab';
  end if;
  return new;
end $$;
drop trigger if exists ki_abrechnung on public.bets;
create trigger ki_abrechnung before update on public.bets
  for each row execute function public.nur_dienst_rechnet_ab();

-- ---------------------------------------------------------------- Rechte

revoke all on function public.ki_heute(), public.hat_bauplan(uuid), public.ki_uebernehmen(uuid, jsonb), public.ki_auszaehlen(uuid),
  public.ki_zaehlen(uuid, text, int), public.ki_anlegen(uuid, text, jsonb), public.ki_laden(uuid, uuid),
  public.ki_chat_schreiben(uuid, uuid, int, text, text, jsonb), public.ki_eintragen(uuid, uuid, int, jsonb),
  public.ki_abschliessen(uuid, uuid, int, jsonb, uuid[], uuid[]), public.ki_ansicht(uuid), public.ki_stimme(bigint, boolean),
  public.ki_basis(uuid, numeric), public.ki_termin(uuid, uuid, date), public.ki_eintrag_status(bigint, text), public.ki_eintrag_loeschen(bigint),
  public.get_invite(text), public.join_group(text, numeric), public.leave_group(uuid, uuid), public.start_group(uuid), public.nur_dienst_rechnet_ab()
  from public, anon, authenticated;
grant execute on function public.ki_zaehlen(uuid, text, int), public.ki_anlegen(uuid, text, jsonb), public.ki_laden(uuid, uuid),
  public.ki_chat_schreiben(uuid, uuid, int, text, text, jsonb), public.ki_eintragen(uuid, uuid, int, jsonb),
  public.ki_abschliessen(uuid, uuid, int, jsonb, uuid[], uuid[]) to service_role;
grant execute on function public.get_invite(text) to anon, authenticated;
grant execute on function public.hat_bauplan(uuid), public.ki_ansicht(uuid), public.ki_stimme(bigint, boolean), public.ki_basis(uuid, numeric),
  public.ki_termin(uuid, uuid, date), public.ki_eintrag_status(bigint, text), public.ki_eintrag_loeschen(bigint),
  public.join_group(text, numeric), public.leave_group(uuid, uuid), public.start_group(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
