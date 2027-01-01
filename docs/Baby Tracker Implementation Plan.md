# Baby Tracker: Implementation Plan

Austin · December 27, 2026

Version 1 is a family PWA for logging feedings, diapers and medications, built with React, TypeScript, Vite and Supabase. It follows the five steps of the original build order. Each step ends with a check to pass before moving on.

## Scope

**In version 1:** individual logins, one-tap logging, today’s timeline, editing, live updates, “last fed / last dose” summaries, install to home screen, and data export.

**Not in version 1:** offline saving, push reminders, and the rest of the feature list (see Later phases). The database supports more than one baby, so twins won’t need a schema change.

## Step 1: Database and security rules

1. Create a Supabase project and install the Supabase CLI. Keep all SQL in migration files in your repository.
2. Create the tables and policies below.
3. In the Auth settings, turn off public sign-ups. Create each family member’s account yourself.
4. Add the baby and one `family_members` row per account.

```sql
create table babies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  birth_date date not null
);

create table family_members (
  user_id uuid references auth.users on delete cascade,
  baby_id uuid references babies on delete cascade,
  display_name text not null,
  primary key (user_id, baby_id)
);

create table events (
  id uuid primary key default gen_random_uuid(),
  baby_id uuid not null references babies on delete cascade,
  type text not null check (type in ('feeding','diaper','medication')),
  occurred_at timestamptz not null default now(),
  logged_by uuid not null default auth.uid() references auth.users,
  notes text,
  details jsonb not null default '{}',
  deleted_at timestamptz
);
create index on events (baby_id, type, occurred_at desc);

-- security definer avoids a policy on family_members querying itself
create function is_family(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.family_members
    where baby_id = b and user_id = (select auth.uid())
  );
$$;

alter table babies enable row level security;
alter table family_members enable row level security;
alter table events enable row level security;

grant select on babies, family_members to authenticated;
grant select, insert, update on events to authenticated;

create policy read_babies on babies for select to authenticated
  using (is_family(id));
create policy read_members on family_members for select to authenticated
  using (is_family(baby_id));
create policy read_events on events for select to authenticated
  using (is_family(baby_id));
create policy add_events on events for insert to authenticated
  with check (is_family(baby_id) and logged_by = (select auth.uid()));
create policy edit_events on events for update to authenticated
  using (is_family(baby_id)) with check (is_family(baby_id));

alter publication supabase_realtime add table events;
```

There is no delete policy. “Delete” sets `deleted_at`, so mistakes can be undone and other phones receive the change as an ordinary update.

Suggested contents of `details`:

| Type       | Fields                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------- |
| feeding    | `method` (breast or bottle), `side`, `duration_min`, `amount_ml`, `milk` (breast milk or formula) |
| diaper     | `kind` (wet, dirty, mixed, dry), `rash` (true or false)                                           |
| medication | `name`, `dose`, `unit`                                                                            |

**Done when:** a test account that is not in `family_members` can read and write nothing, and a linked account can do both.

## Step 2: Login

1. Scaffold with `npm create vite@latest` using the React and TypeScript template. Add `@supabase/supabase-js` and a router.
2. Put the project URL and the publishable (anon) key in environment variables. The secret (service role) key must never be in the frontend.
3. Generate TypeScript types from the database with the Supabase CLI.
4. Build a sign-in screen, a protected route, and sign-out. Keep the session saved so nobody has to log in at 3 a.m.
5. After login, load the babies this user can see. Show a switcher only if there is more than one.

**Done when:** each family member can sign in, stays signed in after closing the browser, and sees the baby’s name.

## Step 3: Logging and today’s timeline

1. Home screen: three large buttons (Feed, Diaper, Medication) within thumb reach.
2. Diaper saves in one tap after choosing the kind. Feed and Medication open a short sheet prefilled with the last values used. Time defaults to now and can be changed.
3. Generate each event’s `id` on the phone and reuse it on retry, so a flaky connection can’t create duplicates.
4. Show success only after the server confirms. On failure, show a clear “Not saved” message with a Retry button and keep what was typed.
5. Timeline: today’s events, newest first, showing time, details and who logged it. Work out “today” from the phone’s local midnight.

**Done when:** you can log each type one-handed, and turning on airplane mode produces “Not saved”.

## Step 4: Editing, live updates and summaries

1. Tap a timeline entry to edit its time, details or notes, or to delete it with an Undo option.
2. Subscribe to changes on `events` for the current baby and refresh the list when one arrives.
3. Also refetch whenever the app returns to the foreground, because phones suspend background connections.
4. Summary cards: time since last feed, side that ended the last breastfeed, last diaper, and last dose of each medication with who gave it. Query these separately from today’s list, so they still work just after midnight.

**Medication safety:** a stale screen could lead to a double dose. Show when data was last refreshed, mark it clearly if the refresh fails, and ask for confirmation when the same medication was logged recently. The app records doses and should not be relied on to say when the next one is safe.

**Done when:** an entry made on one phone appears on another without reloading, and edits and deletes do too.

## Step 5: Install, deploy and backup

1. Configure `vite-plugin-pwa` with the app name, icons, theme color and standalone display. Cache the app’s files, not database responses.
2. Show an “Update available” prompt so phones don’t stay on an old version.
3. Connect the repository to Cloudflare Pages, Netlify or Vercel, set the environment variables, and check that reloading a sub-page works.
4. Install on every phone. On iPhone, use Safari, tap Share, then “Add to Home Screen”. Sign in from the installed icon.
5. Add an “Export CSV” button covering all events. Fetch in pages, because Supabase limits how many rows one request returns.
6. Export on a regular schedule. Don’t count on the free tier for backups, and check its current limits on pausing inactive projects.

**Done when:** every family member has the app installed, and an exported file opens correctly in a spreadsheet.

## Testing before relying on it

- Try it on a real iPhone and a real Android phone.
- Log from two phones at the same moment.
- Try an overnight session, a time zone change, and a weak connection.
- Recheck the security rules after any database change.

## Later phases

| Order | Features                                                           | Notes                                                                                                |
| ----- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| 1     | Feeding and pumping timers, sleep, solids                          | Store timer start times in the database so any phone can stop them                                   |
| 2     | Growth with WHO charts, vaccines, doctor notes, milestones, photos | Photos need Supabase Storage with its own access rules                                               |
| 3     | Trends, calendar views, customizable dashboard                     | Builds on the stored events                                                                          |
| 4     | Reminders                                                          | Needs web push and scheduled server code. On iPhone, requires iOS 16.4 or later and an installed app |
| 5     | Pregnancy and postpartum tracking                                  | Maternal records may need narrower access than baby records, such as a parents-only rule             |

Apple Watch support, Lock Screen and Dynamic Island Live Activities, and built-in Siri integration from the feature list are not available to a PWA. They would require a native app, which could reuse the same database and logins.
