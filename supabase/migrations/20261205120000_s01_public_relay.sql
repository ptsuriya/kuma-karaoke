-- S01 (revised) -- thin Public Relay schema for the KUMA Karaoke Studio event.
-- Local Supabase CLI only. No production migrations, no remote link/push.
--
-- This schema is intentionally narrow: write-only song-request intake plus
-- an append-only per-session event log that the LAN backend (Laravel on
-- mhee-dev) pulls with fetch_events_since(). Queue/judge/admin live in Laravel.
--
-- Per-session monotonic sequence is assigned by the trigger
-- session_events_assign_seq below (not a Postgres sequence). The trigger takes
-- a transaction-scoped advisory lock keyed on "sessionId" before reading
-- max(seq) + 1, so concurrent inserts for the same session cannot duplicate a
-- seq. UNIQUE ("sessionId", "seq") is the backstop.

create schema if not exists karaoke;

create table if not exists karaoke.song_requests (
  "requestId"      uuid        primary key default gen_random_uuid(),
  "sessionId"      uuid        not null,
  "guestId"        uuid        not null,
  "singerName"     text        not null,
  "songId"         text        not null,
  "mediaSource"    text        not null
                     check ("mediaSource" in ('midi', 'local_audio', 'local_video', 'youtube')),
  "pitchAdj"       integer     not null default 0
                     check ("pitchAdj" between -12 and 12),
  "tempoAdj"       numeric     not null default 1.0
                     check ("tempoAdj" >= 0.5 and "tempoAdj" <= 2.0),
  "requestedAt"    timestamptz not null default now(),
  "idempotencyKey" text        not null,
  "status"         text        not null default 'Pending',
  constraint song_requests_session_idempotency_key_unique
    unique ("sessionId", "idempotencyKey")
);

create table if not exists karaoke.session_events (
  "eventId"   uuid        primary key default gen_random_uuid(),
  "sessionId" uuid        not null,
  "seq"       bigint      not null,
  "type"      text        not null,
  "payload"   jsonb       not null default '{}'::jsonb,
  "createdAt" timestamptz not null default now(),
  constraint session_events_session_seq_unique unique ("sessionId", "seq")
);

create index if not exists session_events_session_seq_idx
  on karaoke.session_events ("sessionId", "seq");

alter table karaoke.song_requests enable row level security;
alter table karaoke.session_events enable row level security;

-- No RLS policies are defined on purpose. Direct table access from anon /
-- authenticated is therefore denied; all access goes through the two
-- SECURITY DEFINER functions below.

create or replace function karaoke.session_events_assign_seq()
returns trigger
language plpgsql
security definer
set search_path = karaoke, pg_temp
as $$
begin
  -- Serialize seq allocation per session for the rest of this transaction.
  perform pg_advisory_xact_lock(hashtextextended(new."sessionId"::text, 0));

  select coalesce(max(e."seq"), 0) + 1
    into new."seq"
    from karaoke.session_events e
   where e."sessionId" = new."sessionId";

  return new;
end;
$$;

drop trigger if exists session_events_assign_seq on karaoke.session_events;
create trigger session_events_assign_seq
  before insert on karaoke.session_events
  for each row
  execute function karaoke.session_events_assign_seq();

-- Write path. Idempotent on ("sessionId", "idempotencyKey"): a retry returns
-- the existing row and does NOT append a second event. A genuine first insert
-- appends exactly one 'song_request.submitted' event carrying the full row.
create or replace function karaoke.submit_request(
  p_session_id      uuid,
  p_guest_id        uuid,
  p_singer_name     text,
  p_song_id         text,
  p_media_source    text,
  p_pitch_adj       integer,
  p_tempo_adj       numeric,
  p_idempotency_key text
)
returns karaoke.song_requests
language plpgsql
security definer
set search_path = karaoke, pg_temp
as $$
declare
  v_request karaoke.song_requests;
begin
  insert into karaoke.song_requests (
    "sessionId",
    "guestId",
    "singerName",
    "songId",
    "mediaSource",
    "pitchAdj",
    "tempoAdj",
    "idempotencyKey"
  )
  values (
    p_session_id,
    p_guest_id,
    p_singer_name,
    p_song_id,
    p_media_source,
    coalesce(p_pitch_adj, 0),
    coalesce(p_tempo_adj, 1.0),
    p_idempotency_key
  )
  on conflict on constraint song_requests_session_idempotency_key_unique do nothing
  returning * into v_request;

  if v_request."requestId" is null then
    select *
      into v_request
      from karaoke.song_requests
     where "sessionId" = p_session_id
       and "idempotencyKey" = p_idempotency_key;

    return v_request;
  end if;

  insert into karaoke.session_events ("sessionId", "type", "payload")
  values (
    p_session_id,
    'song_request.submitted',
    to_jsonb(v_request)
  );

  return v_request;
end;
$$;

-- Read path for the LAN backend only. NOT exposed to anon/public: sessionId
-- alone is not a secret (it rides in the QR join URL), so if PostgREST ever
-- granted anon EXECUTE here, anyone with the QR code could read every event
-- in that session. Only the Laravel backend calls this, authenticated with
-- the project's service_role key held server-side (never in client code or
-- this repo, per AGENTS.md guardrail 2).
create or replace function karaoke.fetch_events_since(
  p_session_id uuid,
  p_since_seq  bigint
)
returns setof karaoke.session_events
language sql
security definer
set search_path = karaoke, pg_temp
as $$
  select *
    from karaoke.session_events
   where "sessionId" = p_session_id
     and "seq" > p_since_seq
   order by "seq" asc;
$$;

-- Lock down the schema and both RPCs: Postgres grants EXECUTE on new
-- functions to PUBLIC by default, which would otherwise make both of these
-- reachable through PostgREST once the schema below is exposed in the API.
revoke all on schema karaoke from public;
grant usage on schema karaoke to anon, authenticated, service_role;

revoke execute on function karaoke.submit_request(
  uuid, uuid, text, text, text, integer, numeric, text
) from public;
grant execute on function karaoke.submit_request(
  uuid, uuid, text, text, text, integer, numeric, text
) to anon, authenticated;

revoke execute on function karaoke.fetch_events_since(uuid, bigint) from public;
revoke execute on function karaoke.fetch_events_since(uuid, bigint) from anon;
revoke execute on function karaoke.fetch_events_since(uuid, bigint) from authenticated;
grant execute on function karaoke.fetch_events_since(uuid, bigint) to service_role;
