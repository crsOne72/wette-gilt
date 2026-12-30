-- Wette gilt. – Abgeschlossene Challenges archivieren und löschen
-- Nach schema.sql, gruppen.sql und ki.sql einmal komplett im Supabase SQL Editor ausführen.
-- Beim Ausführen wird nichts gelöscht. Mehrfaches Ausführen schadet nicht.
--
-- Archivieren und Löschen gelten nur für die Person, die es tut. Die anderen behalten ihre Ansicht.
-- Erst wenn alle Beteiligten archiviert oder gelöscht haben, räumt der Server auf:
--   * Hat mindestens eine Person archiviert, bleiben Endstand, Einsatz und Bilanz. Einzelne Einträge, Sprüche und Chat gehen weg.
--   * Haben alle gelöscht, verschwindet die Challenge ganz.
-- 90 Tage nach dem Ende kommen abgerechnete Challenges von selbst ins Archiv.

begin;

do $$ begin
  if to_regclass('public.ki_eintraege') is null then raise exception 'Bitte zuerst supabase/ki.sql ausführen'; end if;
end $$;

-- ---------------------------------------------------------------- Tabelle und Felder

create table if not exists public.ablage (
  bet_id uuid not null references public.bets(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  art text not null check (art in ('archiv', 'geloescht')),
  created_at timestamptz not null default now(),
  primary key (bet_id, user_id)
);
create index if not exists ablage_user_idx on public.ablage(user_id);
alter table public.ablage enable row level security;

-- Nach dem Aufräumen: Summe je Person statt einzelner Einträge, zum Beispiel {"<Konto>": 42.7}
alter table public.bets add column if not exists endstand jsonb;
alter table public.bets add column if not exists aufgeraeumt_am timestamptz;

-- ---------------------------------------------------------------- Sicherheit (RLS)

-- Lesen: nur die eigene Ablage. Schreiben läuft nur über die Funktion unten.
revoke all on public.ablage from anon, authenticated;
grant select on public.ablage to authenticated;
drop policy if exists "Eigene Ablage lesen" on public.ablage;
create policy "Eigene Ablage lesen" on public.ablage for select to authenticated using (user_id = auth.uid());

-- "restrictive": gilt zusätzlich zu allen anderen Regeln
drop policy if exists "Gelöschte Wetten ausblenden" on public.bets;
create policy "Gelöschte Wetten ausblenden" on public.bets as restrictive for select to authenticated
  using (not exists (select 1 from public.ablage a where a.bet_id = bets.id and a.user_id = auth.uid() and a.art = 'geloescht'));
drop policy if exists "Gelöschte Schulden ausblenden" on public.debts;
create policy "Gelöschte Schulden ausblenden" on public.debts as restrictive for select to authenticated
  using (not exists (select 1 from public.ablage a where a.bet_id = debts.bet_id and a.user_id = auth.uid() and a.art = 'geloescht'));

-- Niemand kann beim Anlegen einen Endstand vorgeben
drop policy if exists "Endstand nur vom Server" on public.bets;
create policy "Endstand nur vom Server" on public.bets as restrictive for insert to authenticated
  with check (endstand is null and aufgeraeumt_am is null);

-- ---------------------------------------------------------------- Aufräumen

-- Räumt auf, sobald alle Beteiligten archiviert oder gelöscht haben. Nur für die beiden Funktionen darunter.
create or replace function public.wette_aufraeumen(p_bet uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets; textfelder text[];
begin
  select * into b from public.bets where id = p_bet for update;
  -- Fehlt noch jemand? Dann bleibt für alle alles, wie es ist.
  if exists (
    select 1 from (select b.creator as u union select b.opponent union select user_id from public.members where bet_id = p_bet) t
    where t.u is not null and not exists (select 1 from public.ablage a where a.bet_id = p_bet and a.user_id = t.u)
  ) then return; end if;

  if not exists (select 1 from public.ablage where bet_id = p_bet and art = 'archiv') then
    delete from public.bets where id = p_bet; -- nimmt Einträge, Schulden, Mitglieder, Chat und Ablage mit
    return;
  end if;
  if b.aufgeraeumt_am is not null then return; end if;

  if b.plan is null then
    update public.bets set aufgeraeumt_am = now(), endstand = coalesce((
      select jsonb_object_agg(s.user_id, s.summe) from (
        select user_id, sum(amount) as summe from public.entries where bet_id = p_bet and kind = 'fortschritt' group by user_id) s), '{}')
      where id = p_bet;
  else
    -- Frei gebaute Challenges: Aus den gezählten Werten rechnet die App Endstand und Nebenpreise. Nur freie Texte gehen weg.
    select coalesce(array_agg(f->>'id'), '{}') into textfelder from jsonb_array_elements(b.plan->'felder') f where f->>'typ' = 'text';
    update public.ki_eintraege set werte = werte - textfelder where bet_id = p_bet and werte ?| textfelder;
    delete from public.ki_chat where bet_id = p_bet;
    delete from public.ki_antraege where bet_id = p_bet;
    update public.bets set aufgeraeumt_am = now() where id = p_bet;
  end if;
  delete from public.entries where bet_id = p_bet;
end $$;

-- ---------------------------------------------------------------- Ablegen

-- p_art: 'archiv', 'geloescht' oder null (aus dem Archiv zurückholen)
create or replace function public.wette_ablegen(p_bet uuid, p_art text)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets; ich uuid := auth.uid();
begin
  select * into b from public.bets where id = p_bet for update;
  if not found or ich is null
    or not (b.creator = ich or coalesce(b.opponent = ich, false) or public.is_member(p_bet))
    or exists (select 1 from public.ablage where bet_id = p_bet and user_id = ich and art = 'geloescht') then
    raise exception 'Keine Berechtigung';
  end if;
  if b.status <> 'beendet' then raise exception 'Das geht erst, wenn abgerechnet ist'; end if;

  if p_art is null then
    delete from public.ablage where bet_id = p_bet and user_id = ich;
    return;
  end if;
  if p_art not in ('archiv', 'geloescht') then raise exception 'Unbekannte Ablage'; end if;
  if p_art = 'geloescht' and exists (select 1 from public.debts where bet_id = p_bet and not paid and ich in (from_user, to_user)) then
    raise exception 'Der Einsatz ist noch offen. Markiere ihn zuerst in der Bilanz als eingelöst.';
  end if;
  insert into public.ablage (bet_id, user_id, art) values (p_bet, ich, p_art)
    on conflict (bet_id, user_id) do update set art = excluded.art, created_at = now();

  perform public.wette_aufraeumen(p_bet);
end $$;

-- Frist: 90 Tage nach dem Ende kommt eine abgerechnete Challenge für alle ins Archiv, die sie noch nicht abgelegt haben.
-- Wurde später abgerechnet, zählen die 90 Tage ab dem Abrechnen. Offene Einsätze bleiben in der Bilanz.
-- Die App ruft das beim Öffnen auf. Es betrifft alle fälligen Challenges, auch die von anderen.
-- Schon aufgeräumte sind ausgenommen: Wer eine davon zurückholt, behält sie in der Liste.
create or replace function public.archiv_frist()
returns void language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  for v in
    select id from public.bets
    where status = 'beendet' and aufgeraeumt_am is null
      and greatest(end_date, coalesce(settled_at, created_at)::date) + 90 <= current_date
    order by end_date limit 100 for update skip locked
  loop
    insert into public.ablage (bet_id, user_id, art)
      select v, t.u, 'archiv' from (
        select creator as u from public.bets where id = v union select opponent from public.bets where id = v
        union select user_id from public.members where bet_id = v) t
      where t.u is not null
      on conflict (bet_id, user_id) do nothing;
    perform public.wette_aufraeumen(v);
  end loop;
end $$;

revoke all on function public.wette_ablegen(uuid, text), public.wette_aufraeumen(uuid), public.archiv_frist() from public, anon, authenticated;
grant execute on function public.wette_ablegen(uuid, text), public.archiv_frist() to authenticated;

commit;

-- Der API sofort Bescheid geben, dass es neue Tabellen und Funktionen gibt
notify pgrst, 'reload schema';
