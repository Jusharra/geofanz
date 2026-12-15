-- ============================================================
-- Already applied to the live database (Supabase migration
-- 20261114224105, "lock_admin_views_from_anon"). This file mirrors it
-- so the repo matches the DB.
--
-- slot_availability, recent_activity and token_integrity were readable
-- by signed-out visitors: plain views (security_invoker off) plus
-- Supabase's default grants. Never re-grant these to anon or PUBLIC.
-- ============================================================
revoke all on public.slot_availability from anon;
revoke all on public.recent_activity from anon;
revoke all on public.token_integrity from anon;
revoke all on public.slot_availability from public;
revoke all on public.recent_activity from public;
revoke all on public.token_integrity from public;
grant select on public.slot_availability to authenticated;
grant select on public.recent_activity to authenticated;
grant select on public.token_integrity to authenticated;
