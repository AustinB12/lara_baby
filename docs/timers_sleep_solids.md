# Timers, sleep, and solids

## Shared timer foundation

Build sleep first to prove that timers work across phones before adding breastfeeding segments or two-sided pumping.

- Keep baby-specific logs in `events`; add `sleep` and `solid` to the allowed types as those features roll out. Use `occurred_at` as the timer start and add `ended_at`, a nullable `timer_state` (`running`, `paused`, or `completed`), and a `timer_revision`. Existing entries keep a null timer state. A completed timer has an end at or after its start; active timers have no end yet.
- Use a partial unique index on `(baby_id, type)` for non-deleted rows in `running` or `paused` state. A paused breastfeed still holds the active slot. Bottle entries don't use that slot. If two caregivers start at once, show the timer the database accepted.
- Use server timestamps for live actions. Stop, pause, and side-switch must update the timer and any affected segments together, only if the state and revision still match what the caregiver saw. Increment the revision on each change. If another caregiver acted first, reload and show the saved state instead of overwriting it.
- Calculate elapsed time from saved timestamps, not a counter. On signed-in screens, show the selected baby's active timers and let any authorized caregiver stop them. Use Realtime and refetch on reconnect or foregrounding. Query active timers separately from today's timeline so a timer from yesterday still appears.
- Show success only after the server confirms. If a connection drops during a write, show that it wasn't confirmed and check the saved state before retrying. Reuse the original event ID when retrying a start. Offline writes are out of scope. Prompt caregivers to check the times on an unusually long timer; don't stop it automatically.

To enable the shared timers, apply the [event timers and sleep migration](../supabase/migrations/20261227231000_event_timers_and_sleep.sql) and deploy a compatible build to all caregivers first. Then set `VITE_ENABLE_SHARED_TIMERS=true` and rebuild. This enables live "Asleep" / "Awake" controls and segmented breastfeeding with pause, resume, side-switch, and finish controls. Leave `VITE_ENABLE_SLEEP_TIMERS` unset to keep completed sleep entries read-only and sleep reports hidden. With both flags off, existing logging still works against V1.

## Sleep and wake windows

- Offer one-tap "Asleep" and "Awake", plus manual start and end times for missed entries. Default to nap or night based on the start time, but let caregivers change it.
- Use a shared household time zone for day boundaries. Keep one sleep record, show it on every day it overlaps, and count only the minutes inside each day. For example, 11:30 p.m. to 1:00 a.m. counts as 30 minutes on the first day and 60 on the next. Use the same split for totals and the seven-day chart.
- Show time awake since the last completed sleep ended, even if it ended yesterday. Hide the counter while the baby is asleep or if no sleep end is recorded. Leave alerts for the reminders phase.

## Breastfeeding and bottles

- Offer large Left and Right buttons, with pause and side-switch controls. Save each stretch in `details` with its side, start, and end. Sum stretches per side without counting paused time.
- Show the final side of the most recent completed breastfeed near the start buttons. Keep existing manual feeds readable and editable using their `side` and `duration_min` fields when there are no segments.
- Keep bottles a quick entry: time, amount, and breast milk or formula. Offer mL or oz but store mL.

The enabled shared-timer build adds a quick Bottle action beside manual feeding. Amounts may be entered in mL or US fluid ounces; the app converts ounces to mL before saving.

## Pumping

- Use parent-owned sessions with independent left and right timers, not baby-specific `events` rows. Allow one active timer per parent per side. "Start both" starts only the missing side or sides together without restarting a side that's already running.
- In the first release, only the parent who owns the session can view or change it. Enter the amount for each side when stopping or add it later. Show the parent's daily total in mL once, regardless of how many babies they track.

To enable pumping, apply the [parent pumping migration](../supabase/migrations/20261227231100_parent_pumping.sql) if it is not already applied, then rebuild with `VITE_ENABLE_PUMPING=true`. Pumping is independent of the sleep flags. In the three-dot menu, **Settings → Show Pumping** controls dashboard visibility for the current account on that device. Hiding Pumping does not stop timers or delete records. The dashboard counts each side's volume on the device-local date it stopped, regardless of the selected baby. On the Activity tab, the Pump card shows any running side and today's total. Its **+** button reveals the start controls, which stay visible while a side is running. **Show more** opens the Pumping page (`/pumping`), where opening a history row adds or edits its amount later.

## Solid foods

- Offer a short preloaded list and remember custom foods. Log one food per entry with its preparation, amount eaten, and reaction notes.
- Provide a history for each food. Derive "first tried" from the earliest non-deleted entry for that baby and food, so backdated entries, edits, and deletions update it.

To enable solid foods, apply the [solid foods migration](../supabase/migrations/20261227231200_solid_foods.sql), deploy a compatible build to all caregivers, then set `VITE_ENABLE_SOLID_FOODS=true` and rebuild. Custom foods are remembered from the baby's saved non-deleted entries.

## Database migrations

Apply these in order to a database with the [V1 tables, policies, and Realtime publication](./Baby%20Tracker%20Implementation%20Plan.md#step-1-database-and-security-rules) already in place. Enable each feature's writes only after its compatible app update is in use.

1. [Event timers and sleep](../supabase/migrations/20261227231000_event_timers_and_sleep.sql): adds timer fields and a time zone to each baby. Set `babies.time_zone` to the household's IANA zone (for example, `America/New_York`) for each child before using local-day reports; the migration defaults to `UTC`.
2. [Parent pumping](../supabase/migrations/20261227231100_parent_pumping.sql): adds owner-only pumping sides. Rows with the same `parent_id` and `session_id` belong to the same session.
3. [Solid foods](../supabase/migrations/20261227231200_solid_foods.sql): enables `solid` events. Keep a stable `details.food_key` for each food, separate from `details.food_name`. To find the first entry, filter by baby, food key, and `deleted_at is null`, then take the first row ordered by `occurred_at, id`.
4. [Family settings](../supabase/migrations/20261228213000_family_settings.sql): lets authorized caregivers update the baby's household time zone and configurable night-sleep start/end hours.
5. [Profiles](../supabase/migrations/20261228235000_profiles.sql): moves each person's name from `family_members` to one `profiles` row. The old `family_members.display_name` column stays until every device runs a build that reads `profiles`; then drop it with `alter table public.family_members drop column display_name;`.
6. [Profile photos](../supabase/migrations/20261229001500_profile_avatars.sql): adds `profiles.avatar_path` and creates or converts `avatars` to a **private** bucket. Apply before deploying the Profile update. Existing public URLs for this bucket should no longer be used; previously downloaded or cached images cannot be recalled. Users can choose, preview, replace, and remove their own photo from Profile. Photos are not shared on the Family tab. If account deletion is added, delete the user's avatar objects through the Storage API as part of that flow.
7. [Diaper photos](../supabase/migrations/20261229003000_diaper_photos.sql): creates the private `event-photos` bucket and family-scoped storage policies. Photo paths are stored in the diaper event's `details.photo_paths`.
8. [History avatars](../supabase/migrations/20261229004000_history_avatars.sql): lets caregivers with a shared baby view one another's current profile photos on History. The bucket remains private, and replacement and deletion remain owner-only.

### Daily sleep report setup

The V1 schema does not have `babies.time_zone` or `events.ended_at`, and its event type constraint does not allow `sleep`. Before running the report, apply the **entire** [event timers and sleep migration](../supabase/migrations/20261227231000_event_timers_and_sleep.sql) to the same Supabase database. If using the SQL Editor, run the migration file first as a separate transaction (`begin;` before its contents and `commit;` after). Do not run it again if it has already been applied. The pumping and solids migrations are not required for this report.

After migrating, set the baby's household time zone in the SQL Editor. Replace the example UUID and time zone with the actual values:

```sql
update public.babies
set time_zone = 'America/New_York'
where id = '00000000-0000-0000-0000-000000000001'::uuid
returning id, time_zone;
```

Use `start_event_timer` for live sleep and breastfeeding. Pass `p_sleep_kind` (`nap` or `night`) for sleep or `p_side` (`left` or `right`) for breastfeeding. A retry uses the same event ID; a competing start may return a different ID for the existing timer. Use `change_event_timer` with the last-read state and revision for `stop`, `pause`, `resume`, or `switch`. On SQLSTATE `40001`, refetch instead of replaying the stale action. For a manual sleep entry, insert `type = 'sleep'`, `timer_state = 'completed'`, both timestamps, and `details.kind`.

The report builds the two local midnights separately, so it also works on days when clocks change. Replace the example UUID and local report date in `report_input`, then run the query in the SQL Editor. Repeat it for each date in the seven-day chart:

```sql
with report_input (baby_id, report_date) as (
  values ('00000000-0000-0000-0000-000000000001'::uuid, date '2026-12-27')
), day_bounds as (
  select b.id as baby_id,
         i.report_date::timestamp at time zone b.time_zone as day_start,
         (i.report_date + 1)::timestamp at time zone b.time_zone as day_end
  from report_input i
  join public.babies b on b.id = i.baby_id
), blocks as (
  select e.id,
         greatest(e.occurred_at, d.day_start) as block_start,
         least(coalesce(e.ended_at, statement_timestamp()), d.day_end) as block_end
  from public.events e
  join day_bounds d on e.baby_id = d.baby_id
  where e.type = 'sleep' and e.deleted_at is null
)
select id, block_start, block_end, extract(epoch from block_end - block_start) / 60 as minutes
from blocks
where block_start < block_end
order by block_start, id;
```

### Pumping operations

For pumping, call `start_pumping` with a session ID and `left`, `right`, or `both`. Keep the returned session ID for each side: an already-running side retains its original ID and start time. Use `stop_pumping_side` to end that side and optionally save its mL amount. The parent can add or edit the amount after stopping.

## Rollout and release checks

- Regenerate the database types from the migrated schema when integrating each feature. Update the timeline, editor, and feeding summary to handle the new record shapes while preserving old entries. Before enabling new writes, verify that older installed PWAs have updated or are blocked from reading or editing the new shapes: an old build can label unfamiliar events as medication or overwrite a segmented feed.
- **Sleep release gate:** On two phones, verify that a timer started on one can be stopped on the other with the correct duration. Simultaneous starts must leave one active row, and simultaneous stops must preserve the first saved end. Drop the connection during a write, then reconnect and verify that the banner, saved state, and duration agree. Verify the overnight split and that 1:30 a.m. to 3:30 a.m. counts as 60 minutes on a day when clocks jump from 2:00 a.m. to 3:00 a.m.
- **Later releases:** Verify that pausing and switching sides preserves each breastfeeding segment, "Start both" leaves an active pumping side unchanged, another caregiver cannot read or edit the parent's pumping session, and editing or deleting the earliest solid-food entry updates "first tried".
- **CSV export is a separate follow-up, not a timer release gate.** Include start and end times, breastfeeding segments, per-side pumping amounts, and solid-food details. Export an overnight sleep session once, even if it appears on two days in the timeline.

## Suggested order

1. Shared timer foundation, sleep logging, and daily sleep totals.
2. Breastfeeding and bottles, then parent-owned pumping.
3. Solid foods.
4. Seven-day sleep chart.
