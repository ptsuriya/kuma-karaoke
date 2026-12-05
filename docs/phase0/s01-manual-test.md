# S01 manual test (no Supabase CLI available in this environment)

This environment has no `supabase` CLI and no local `psql`/Postgres, so
`supabase db reset` / pgTAP could not be run automatically. Once Postgres
(local Supabase stack or any Postgres 14+) is available, run the migration
in [`supabase/migrations/20261205120000_s01_public_relay.sql`](../../supabase/migrations/20261205120000_s01_public_relay.sql)
then verify the two required properties manually:

## 1. Idempotency: calling `submit_request` twice with the same key returns the same row, no duplicate

```sql
select * from karaoke.submit_request(
  '11111111-1111-1111-1111-111111111111'::uuid, -- sessionId
  '22222222-2222-2222-2222-222222222222'::uuid, -- guestId
  'Nong A', 'song-001', 'midi', 0, 1.0, 'idem-key-1'
);
-- note the returned requestId, call again with the identical arguments:
select * from karaoke.submit_request(
  '11111111-1111-1111-1111-111111111111'::uuid,
  '22222222-2222-2222-2222-222222222222'::uuid,
  'Nong A', 'song-001', 'midi', 0, 1.0, 'idem-key-1'
);
-- expected: both calls return the SAME requestId.
select count(*) from karaoke.song_requests
 where "sessionId" = '11111111-1111-1111-1111-111111111111'
   and "idempotencyKey" = 'idem-key-1';
-- expected: 1 (not 2).
select count(*) from karaoke.session_events
 where "sessionId" = '11111111-1111-1111-1111-111111111111'
   and "type" = 'song_request.submitted';
-- expected: 1 (the second, duplicate call appended no event).
```

## 2. `fetch_events_since` only returns events with `seq` greater than given value

```sql
-- insert a second, distinct request to get a second event (seq 2):
select * from karaoke.submit_request(
  '11111111-1111-1111-1111-111111111111'::uuid,
  '22222222-2222-2222-2222-222222222222'::uuid,
  'Nong A', 'song-002', 'local_audio', 2, 1.0, 'idem-key-2'
);

select "seq", "type" from karaoke.fetch_events_since(
  '11111111-1111-1111-1111-111111111111'::uuid, 0
);
-- expected: 2 rows, seq 1 and seq 2, ordered ascending.

select "seq", "type" from karaoke.fetch_events_since(
  '11111111-1111-1111-1111-111111111111'::uuid, 1
);
-- expected: 1 row, only seq 2.
```

## 3. Direct table access is denied (RLS, no policies)

```sql
set role anon; -- or authenticated
select * from karaoke.song_requests;
-- expected: permission denied / empty result (RLS enabled, zero policies).
reset role;
```

Run this once Postgres/Supabase CLI is available on this machine (or run it
against a disposable local Supabase project) before relying on this schema
for the real event.
