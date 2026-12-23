-- Wette gilt. – Gruppen-Challenge (3 bis 10 Personen)
-- Nach schema.sql einmal komplett im Supabase SQL Editor ausführen.
-- Bestehende Wetten bleiben unverändert. Mehrfaches Ausführen schadet nicht.
-- schema.sql danach nicht noch einmal ausführen, sonst fehlen die Gruppen-Regeln wieder.

begin;

-- ---------------------------------------------------------------- Tabellen

-- Alte Prüfregeln für Wett-Art und Handicap durch benannte ersetzen, die Gruppen kennen
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.bets'::regclass and contype = 'c'
      and (pg_get_constraintdef(oid) like '%mode%' or pg_get_constraintdef(oid) like '%hc_type%')
  loop
    execute format('alter table public.bets drop constraint %I', c.conname);
  end loop;
end $$;

-- Wer löst den Einsatz ein? Nur für Gruppen: der Letzte oder alle außer dem Sieger
alter table public.bets add column if not exists payer text not null default 'letzter';
alter table public.bets drop constraint if exists bets_payer_ok;
alter table public.bets add constraint bets_payer_ok check (payer in ('letzter', 'alle'));

alter table public.bets add constraint bets_mode_ok check (mode in ('duell', 'solo', 'gruppe'));
alter table public.bets add constraint bets_solo_ok check (mode <> 'solo' or (solo_side is not null and target is not null));
alter table public.bets add constraint bets_hc_type_ok check (hc_type in ('keine', 'prozent'));
alter table public.bets add constraint bets_hc_base_ok check (
  hc_type = 'keine' or (base_creator is not null and (mode = 'gruppe' or base_opponent is not null))
);

create table if not exists public.members (
  bet_id uuid not null references public.bets(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  base numeric check (base is null or base > 0),
  place int,
  joined_at timestamptz not null default now(),
  primary key (bet_id, user_id)
);
create index if not exists members_user_idx on public.members(user_id);
alter table public.members enable row level security;

-- ---------------------------------------------------------------- Hilfsfunktionen
-- security definer, damit die Sicherheitsregeln sich nicht gegenseitig aufrufen

create or replace function public.is_member(p_bet uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where bet_id = p_bet and user_id = auth.uid());
$$;

create or replace function public.shares_group(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.members a join public.members b on b.bet_id = a.bet_id
    where a.user_id = auth.uid() and b.user_id = p_user
  );
$$;

-- Wer eine Gruppe anlegt, ist automatisch dabei
create or replace function public.add_creator_to_group()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.mode = 'gruppe' then
    insert into public.members (bet_id, user_id, base)
      values (new.id, new.creator, case when new.hc_type = 'prozent' then new.base_creator end);
  end if;
  return new;
end $$;
drop trigger if exists group_creator_joins on public.bets;
create trigger group_creator_joins after insert on public.bets
  for each row execute function public.add_creator_to_group();

-- Bei Gleichstand zählt der frühere Eintrag, also vergibt der Server die Uhrzeit
create or replace function public.stamp_entry()
returns trigger language plpgsql set search_path = public as $$
begin
  new.created_at := now();
  return new;
end $$;
drop trigger if exists entry_time on public.entries;
create trigger entry_time before insert on public.entries
  for each row execute function public.stamp_entry();

-- ---------------------------------------------------------------- Sicherheit (RLS)

-- Keine insert-, update- oder delete-Policy: Beitreten und Verlassen laufen über Funktionen
drop policy if exists "Gruppe lesen" on public.members;
create policy "Gruppe lesen" on public.members for select to authenticated
  using (public.is_member(bet_id));

drop policy if exists "Profile aus Gruppen lesen" on public.profiles;
create policy "Profile aus Gruppen lesen" on public.profiles for select to authenticated
  using (public.shares_group(id));

drop policy if exists "Gruppen-Wetten lesen" on public.bets;
create policy "Gruppen-Wetten lesen" on public.bets for select to authenticated
  using (mode = 'gruppe' and public.is_member(id));

drop policy if exists "Gruppen-Einträge lesen" on public.entries;
create policy "Gruppen-Einträge lesen" on public.entries for select to authenticated
  using (public.is_member(bet_id));

drop policy if exists "Gruppen-Eintrag schreiben" on public.entries;
create policy "Gruppen-Eintrag schreiben" on public.entries for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.is_member(bet_id)
    and exists (select 1 from public.bets b where b.id = entries.bet_id and b.mode = 'gruppe' and b.status = 'aktiv')
    and (
      (kind = 'spruch' and amount is null and char_length(coalesce(note, '')) > 0)
      or (kind = 'fortschritt' and amount is not null)
    )
  );

-- Fortschritt in Gruppen nur bis einen Tag nach dem Ende eintragen oder löschen.
-- "restrictive": gilt zusätzlich zu allen anderen Regeln, auch denen aus schema.sql.
create or replace function public.tracking_open(p_bet uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from public.bets where id = p_bet and mode = 'gruppe' and current_date > end_date + 1
  );
$$;
drop policy if exists "Nachtragefrist eintragen" on public.entries;
create policy "Nachtragefrist eintragen" on public.entries as restrictive for insert to authenticated
  with check (kind = 'spruch' or public.tracking_open(bet_id));
drop policy if exists "Nachtragefrist löschen" on public.entries;
create policy "Nachtragefrist löschen" on public.entries as restrictive for delete to authenticated
  using (kind = 'spruch' or public.tracking_open(bet_id));

-- ---------------------------------------------------------------- Einladung und Duell-Funktionen

drop function if exists public.get_invite(text);
create function public.get_invite(p_code text)
returns table (
  id uuid, title text, mode text, unit text, target numeric, end_date date,
  stake text, rules text[], proof text, hc_type text, base_creator numeric,
  base_opponent numeric, solo_side text, status text, creator uuid, creator_name text,
  payer text, member_count int, joined boolean
)
language sql stable security definer set search_path = public as $$
  select b.id, b.title, b.mode, b.unit, b.target, b.end_date, b.stake, b.rules, b.proof,
         b.hc_type, b.base_creator, b.base_opponent, b.solo_side, b.status, b.creator, p.name,
         b.payer, (select count(*)::int from public.members m where m.bet_id = b.id), public.is_member(b.id)
  from public.bets b join public.profiles p on p.id = b.creator
  where b.invite_code = p_code;
$$;

-- Wie bisher, aber nicht für Gruppen
create or replace function public.join_bet(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'Bitte zuerst anmelden'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Bitte zuerst einen Namen festlegen';
  end if;
  update public.bets set opponent = auth.uid(), status = 'aktiv'
    where invite_code = p_code and status = 'offen' and mode <> 'gruppe' and creator <> auth.uid()
    returning bets.id into v;
  if v is null then raise exception 'Diese Einladung ist nicht mehr gültig'; end if;
  return v;
end $$;

-- Wie bisher, aber nicht für Gruppen: Eine einzelne Absage beendet keine Gruppe
create or replace function public.decline_bet(p_code text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Bitte zuerst anmelden'; end if;
  update public.bets set status = 'abgelehnt'
    where invite_code = p_code and status = 'offen' and mode <> 'gruppe' and creator <> auth.uid();
end $$;

-- Wie bisher, aber nicht für Gruppen: Die rechnet settle_group ab
create or replace function public.settle_bet(p_bet uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  b public.bets;
  s_c numeric;
  s_o numeric;
  reached boolean;
  w uuid;
begin
  select * into b from public.bets where id = p_bet for update;
  if not found or auth.uid() is null or auth.uid() not in (b.creator, coalesce(b.opponent, b.creator)) then
    raise exception 'Keine Berechtigung';
  end if;
  if b.mode = 'gruppe' then raise exception 'Gruppen werden mit settle_group abgerechnet'; end if;
  if b.status <> 'aktiv' then raise exception 'Diese Wette ist nicht aktiv'; end if;

  select coalesce(sum(amount), 0) into s_c from public.entries
    where bet_id = b.id and kind = 'fortschritt' and user_id = b.creator;
  select coalesce(sum(amount), 0) into s_o from public.entries
    where bet_id = b.id and kind = 'fortschritt' and user_id = b.opponent;

  if b.mode = 'solo' then
    reached := case when b.solo_side = 'creator' then s_c >= b.target else s_o >= b.target end;
    if not reached and current_date <= b.end_date then
      raise exception 'Abrechnen geht erst nach dem Enddatum oder sobald das Ziel erreicht ist';
    end if;
    w := case when (b.solo_side = 'creator') = reached then b.creator else b.opponent end;
  else
    if current_date <= b.end_date then
      raise exception 'Abrechnen geht erst nach dem Enddatum';
    end if;
    if b.hc_type = 'prozent' then
      s_c := s_c / b.base_creator;
      s_o := s_o / b.base_opponent;
    end if;
    w := case when s_c > s_o then b.creator when s_o > s_c then b.opponent else null end;
  end if;

  update public.bets set status = 'beendet', winner = w, settled_at = now() where id = b.id;
  if w is not null then
    insert into public.debts (bet_id, from_user, to_user, what)
      values (b.id, case when w = b.creator then b.opponent else b.creator end, w, b.stake);
  end if;
  return w;
end $$;

-- ---------------------------------------------------------------- Gruppen-Funktionen

create or replace function public.join_group(p_code text, p_base numeric default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare b public.bets;
begin
  if auth.uid() is null then raise exception 'Bitte zuerst anmelden'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Bitte zuerst einen Namen festlegen';
  end if;
  select * into b from public.bets where invite_code = p_code and mode = 'gruppe' for update;
  if not found then raise exception 'Diese Einladung ist nicht mehr gültig'; end if;
  if exists (select 1 from public.members where bet_id = b.id and user_id = auth.uid()) then return b.id; end if;
  if b.status <> 'offen' then raise exception 'Diese Gruppe ist schon gestartet'; end if;
  if (select count(*) from public.members where bet_id = b.id) >= 10 then
    raise exception 'Diese Gruppe ist voll (höchstens 10 Personen)';
  end if;
  if b.hc_type = 'prozent' and coalesce(p_base, 0) <= 0 then raise exception 'Bitte deinen Schnitt angeben'; end if;
  insert into public.members (bet_id, user_id, base)
    values (b.id, auth.uid(), case when b.hc_type = 'prozent' then p_base end);
  return b.id;
end $$;

-- Vor dem Start: selbst gehen, oder wer die Gruppe angelegt hat, entfernt jemanden
create or replace function public.leave_group(p_bet uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets;
begin
  select * into b from public.bets where id = p_bet and mode = 'gruppe' for update;
  if not found or auth.uid() is null or auth.uid() not in (p_user, b.creator) then raise exception 'Keine Berechtigung'; end if;
  if b.status <> 'offen' then raise exception 'Nach dem Start kann niemand mehr aussteigen'; end if;
  if p_user = b.creator then raise exception 'Zieh stattdessen die Challenge zurück'; end if;
  delete from public.members where bet_id = b.id and user_id = p_user;
end $$;

create or replace function public.start_group(p_bet uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bets;
begin
  select * into b from public.bets where id = p_bet and mode = 'gruppe' for update;
  if not found or auth.uid() is null or b.creator <> auth.uid() then raise exception 'Keine Berechtigung'; end if;
  if b.status <> 'offen' then raise exception 'Diese Gruppe ist schon gestartet'; end if;
  if b.end_date < current_date then raise exception 'Das Enddatum ist schon vorbei'; end if;
  if (select count(*) from public.members where bet_id = b.id) < 3 then
    raise exception 'Es braucht mindestens 3 Personen';
  end if;
  update public.bets set status = 'aktiv' where id = b.id;
end $$;

-- Abrechnen: Rangliste auf dem Server. Bei Gleichstand liegt vorn, wer seinen Stand zuerst erreicht hat.
-- Der Tag nach dem Enddatum bleibt zum Nachtragen frei.
create or replace function public.settle_group(p_bet uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare b public.bets; w uuid; last_place int;
begin
  select * into b from public.bets where id = p_bet and mode = 'gruppe' for update;
  if not found or not public.is_member(p_bet) then raise exception 'Keine Berechtigung'; end if;
  if b.status <> 'aktiv' then raise exception 'Diese Challenge ist nicht aktiv'; end if;
  if current_date <= b.end_date + 1 then
    raise exception 'Abrechnen geht erst zwei Tage nach dem Enddatum, damit alle nachtragen können';
  end if;

  if exists (select 1 from public.entries where bet_id = b.id and kind = 'fortschritt') then
    with totals as (
      select m.user_id,
             coalesce(sum(e.amount), 0) / (case when b.hc_type = 'prozent' then m.base else 1 end) as score,
             max(e.created_at) as reached
      from public.members m
      left join public.entries e on e.bet_id = m.bet_id and e.user_id = m.user_id and e.kind = 'fortschritt'
      where m.bet_id = b.id group by m.user_id, m.base
    ), ranked as (
      select user_id, rank() over (order by score desc, reached asc nulls last) as r from totals
    )
    update public.members m set place = ranked.r from ranked
      where m.bet_id = b.id and m.user_id = ranked.user_id;
    select user_id into w from public.members where bet_id = b.id and place = 1 limit 1;
    select max(place) into last_place from public.members where bet_id = b.id;
    insert into public.debts (bet_id, from_user, to_user, what)
      select b.id, user_id, w, b.stake from public.members
      where bet_id = b.id and user_id <> w and (b.payer = 'alle' or place = last_place);
  end if;

  update public.bets set status = 'beendet', winner = w, settled_at = now() where id = b.id;
  return w;
end $$;

-- ---------------------------------------------------------------- Rechte
-- Supabase gibt neue Funktionen sonst automatisch auch für "anon" frei

revoke all on function public.is_member(uuid), public.shares_group(uuid), public.get_invite(text),
  public.join_group(text, numeric), public.leave_group(uuid, uuid), public.start_group(uuid),
  public.settle_group(uuid), public.tracking_open(uuid), public.add_creator_to_group(), public.stamp_entry() from public, anon, authenticated;
grant execute on function public.get_invite(text) to anon, authenticated;
grant execute on function public.is_member(uuid), public.shares_group(uuid), public.join_group(text, numeric),
  public.leave_group(uuid, uuid), public.start_group(uuid), public.settle_group(uuid), public.tracking_open(uuid) to authenticated;
grant select on public.members to authenticated;

commit;

-- Der API sofort Bescheid geben, dass es neue Tabellen und Funktionen gibt
notify pgrst, 'reload schema';
