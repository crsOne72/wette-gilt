-- Wette gilt. – Datenbank-Schema für Supabase
-- Einmal komplett im Supabase SQL Editor ausführen.
-- Alle Tabellen sind per Row Level Security geschützt: Jeder sieht nur Wetten,
-- an denen er selbst beteiligt ist. Abrechnen, Annehmen und "bezahlt" laufen
-- über Server-Funktionen, damit niemand Ergebnisse manipulieren kann.

-- ---------------------------------------------------------------- Tabellen

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);

create table if not exists public.bets (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null unique default substr(md5(random()::text || clock_timestamp()::text), 1, 10),
  template text,
  title text not null check (char_length(title) between 1 and 120),
  mode text not null check (mode in ('duell', 'solo')),
  unit text not null check (char_length(unit) between 1 and 30),
  target numeric check (target is null or target > 0),
  end_date date not null,
  proof text check (char_length(proof) <= 80),
  stake text not null check (char_length(stake) between 1 and 80),
  rules text[] not null default '{}',
  solo_side text check (solo_side in ('creator', 'opponent')),
  hc_type text not null default 'keine' check (hc_type in ('keine', 'prozent')),
  base_creator numeric check (base_creator is null or base_creator > 0),
  base_opponent numeric check (base_opponent is null or base_opponent > 0),
  creator uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  opponent uuid references public.profiles(id) on delete set null,
  status text not null default 'offen' check (status in ('offen', 'aktiv', 'beendet', 'abgelehnt')),
  winner uuid references public.profiles(id) on delete set null,
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  check (mode = 'duell' or (solo_side is not null and target is not null)),
  check (hc_type = 'keine' or (base_creator is not null and base_opponent is not null))
);

create table if not exists public.entries (
  id bigint generated always as identity primary key,
  bet_id uuid not null references public.bets(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null default 'fortschritt' check (kind in ('fortschritt', 'spruch')),
  amount numeric check (amount is null or (amount > 0 and amount < 1000000)),
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now()
);

create table if not exists public.debts (
  id bigint generated always as identity primary key,
  bet_id uuid references public.bets(id) on delete cascade,
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  what text not null,
  paid boolean not null default false,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists bets_creator_idx on public.bets(creator);
create index if not exists bets_opponent_idx on public.bets(opponent);
create index if not exists entries_bet_idx on public.entries(bet_id);
create index if not exists debts_from_idx on public.debts(from_user);
create index if not exists debts_to_idx on public.debts(to_user);

-- ---------------------------------------------------------------- Sicherheit (RLS)

alter table public.profiles enable row level security;
alter table public.bets enable row level security;
alter table public.entries enable row level security;
alter table public.debts enable row level security;

-- Profile: das eigene und die von Leuten, mit denen man eine Wette hat
drop policy if exists "Profile lesen" on public.profiles;
create policy "Profile lesen" on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or exists (
      select 1 from public.bets b
      where (b.creator = auth.uid() and b.opponent = profiles.id)
         or (b.opponent = auth.uid() and b.creator = profiles.id)
    )
  );
drop policy if exists "Eigenes Profil anlegen" on public.profiles;
create policy "Eigenes Profil anlegen" on public.profiles for insert to authenticated
  with check (id = auth.uid());
drop policy if exists "Eigenes Profil ändern" on public.profiles;
create policy "Eigenes Profil ändern" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Wetten: nur Beteiligte lesen; anlegen nur als offene Wette für sich selbst
drop policy if exists "Eigene Wetten lesen" on public.bets;
create policy "Eigene Wetten lesen" on public.bets for select to authenticated
  using (auth.uid() in (creator, opponent));
drop policy if exists "Wette anlegen" on public.bets;
create policy "Wette anlegen" on public.bets for insert to authenticated
  with check (creator = auth.uid() and status = 'offen' and opponent is null and winner is null and settled_at is null);
drop policy if exists "Offene Wette zurückziehen" on public.bets;
create policy "Offene Wette zurückziehen" on public.bets for delete to authenticated
  using (creator = auth.uid() and status in ('offen', 'abgelehnt'));
-- Keine update-Policy: Änderungen am Status laufen nur über die Funktionen unten.

-- Einträge: Beteiligte lesen; eigene Einträge nur in aktiven Wetten
drop policy if exists "Einträge lesen" on public.entries;
create policy "Einträge lesen" on public.entries for select to authenticated
  using (exists (select 1 from public.bets b where b.id = entries.bet_id and auth.uid() in (b.creator, b.opponent)));
drop policy if exists "Eintrag schreiben" on public.entries;
create policy "Eintrag schreiben" on public.entries for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.bets b
      where b.id = entries.bet_id
        and b.status = 'aktiv'
        and auth.uid() in (b.creator, b.opponent)
        and (
          (entries.kind = 'spruch' and entries.amount is null and char_length(coalesce(entries.note, '')) > 0)
          or (
            entries.kind = 'fortschritt' and entries.amount is not null
            and (
              b.mode = 'duell'
              or (b.solo_side = 'creator' and b.creator = auth.uid())
              or (b.solo_side = 'opponent' and b.opponent = auth.uid())
            )
          )
        )
    )
  );
drop policy if exists "Eigenen Eintrag löschen" on public.entries;
create policy "Eigenen Eintrag löschen" on public.entries for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (select 1 from public.bets b where b.id = entries.bet_id and b.status = 'aktiv')
  );

-- Schulden: nur die beiden Beteiligten lesen; anlegen und ändern nur per Funktion
drop policy if exists "Schulden lesen" on public.debts;
create policy "Schulden lesen" on public.debts for select to authenticated
  using (auth.uid() in (from_user, to_user));

-- ---------------------------------------------------------------- Funktionen

-- Einladung ansehen (auch ohne Anmeldung, wer den Code kennt)
create or replace function public.get_invite(p_code text)
returns table (
  id uuid, title text, mode text, unit text, target numeric, end_date date,
  stake text, rules text[], proof text, hc_type text, base_creator numeric,
  base_opponent numeric, solo_side text, status text, creator uuid, creator_name text
)
language sql stable security definer set search_path = public as $$
  select b.id, b.title, b.mode, b.unit, b.target, b.end_date, b.stake, b.rules, b.proof,
         b.hc_type, b.base_creator, b.base_opponent, b.solo_side, b.status, b.creator, p.name
  from public.bets b join public.profiles p on p.id = b.creator
  where b.invite_code = p_code;
$$;

-- Einladung annehmen
create or replace function public.join_bet(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'Bitte zuerst anmelden'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Bitte zuerst einen Namen festlegen';
  end if;
  update public.bets set opponent = auth.uid(), status = 'aktiv'
    where invite_code = p_code and status = 'offen' and creator <> auth.uid()
    returning bets.id into v;
  if v is null then raise exception 'Diese Einladung ist nicht mehr gültig'; end if;
  return v;
end $$;

-- Einladung ablehnen
create or replace function public.decline_bet(p_code text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Bitte zuerst anmelden'; end if;
  update public.bets set status = 'abgelehnt'
    where invite_code = p_code and status = 'offen' and creator <> auth.uid();
end $$;

-- Abrechnen: Gewinner wird auf dem Server aus den Einträgen berechnet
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

-- Einsatz als eingelöst markieren
create or replace function public.mark_paid(p_debt bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.debts set paid = true, paid_at = now()
    where id = p_debt and auth.uid() in (from_user, to_user) and not paid;
  if not found then raise exception 'Nicht gefunden oder schon eingelöst'; end if;
end $$;

revoke all on function public.get_invite(text) from public;
revoke all on function public.join_bet(text) from public;
revoke all on function public.decline_bet(text) from public;
revoke all on function public.settle_bet(uuid) from public;
revoke all on function public.mark_paid(bigint) from public;
grant execute on function public.get_invite(text) to anon, authenticated;
grant execute on function public.join_bet(text) to authenticated;
grant execute on function public.decline_bet(text) to authenticated;
grant execute on function public.settle_bet(uuid) to authenticated;
grant execute on function public.mark_paid(bigint) to authenticated;
