-- ============================================================
-- Shoe detector — Supabase schema (run once in SQL Editor)
-- Tables: profiles, detections, feedback   |  Row Level Security ON
-- Safe to re-run.
-- ============================================================

-- 1) PROFILES (one row per account; role = 'user' | 'admin') ---------------
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  email      text not null,
  full_name  text not null default '',
  role       text not null default 'user' check (role in ('user','admin')),
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

-- helper functions used by the policies (SECURITY DEFINER avoids policy recursion)
create or replace function public.is_admin() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.profiles p
                 where p.id = auth.uid() and p.role = 'admin' and p.is_active);
$$;

create or replace function public.is_active_user() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active);
$$;

-- create the profile automatically when someone registers
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2) DETECTIONS (one row per saved detection run) -------------------------
create table if not exists public.detections (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  model_id     text not null check (model_id in ('sneaker','boots','sandal','all')),
  source       text not null check (source in ('upload','batch','camera')),
  image_name   text,
  threshold    numeric not null check (threshold >= 0 and threshold <= 1),
  img_w        int,
  img_h        int,
  counts       jsonb not null default '{}'::jsonb,   -- {"sneaker":2}
  total        int  not null default 0,
  detections   jsonb not null default '[]'::jsonb,   -- [{label,score,box:[x1,y1,x2,y2]}]
  inference_ms numeric,
  thumb        text,                                  -- small JPEG data URL of the image
  created_at   timestamptz not null default now()
);
create index if not exists detections_user_created on public.detections (user_id, created_at desc);

-- 3) FEEDBACK (incorrect label / false detection / missed object) ---------
create table if not exists public.feedback (
  id           uuid primary key default gen_random_uuid(),
  detection_id uuid not null references public.detections(id) on delete cascade,
  user_id      uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind         text not null check (kind in ('incorrect_label','false_detection','missed_object')),
  comment      text not null default '',
  created_at   timestamptz not null default now()
);
create index if not exists feedback_detection on public.feedback (detection_id);

-- 4) ROW LEVEL SECURITY ---------------------------------------------------
alter table public.profiles   enable row level security;
alter table public.detections enable row level security;
alter table public.feedback   enable row level security;

drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles for select
  using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles_admin_update" on public.profiles;
create policy "profiles_admin_update" on public.profiles for update
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "detections_select" on public.detections;
create policy "detections_select" on public.detections for select
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "detections_insert" on public.detections;
create policy "detections_insert" on public.detections for insert
  with check (user_id = auth.uid() and public.is_active_user());

drop policy if exists "detections_delete" on public.detections;
create policy "detections_delete" on public.detections for delete
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "feedback_select" on public.feedback;
create policy "feedback_select" on public.feedback for select
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "feedback_insert" on public.feedback;
create policy "feedback_insert" on public.feedback for insert
  with check (
    user_id = auth.uid() and public.is_active_user()
    and exists (select 1 from public.detections d where d.id = detection_id and d.user_id = auth.uid())
  );

drop policy if exists "feedback_delete" on public.feedback;
create policy "feedback_delete" on public.feedback for delete
  using (user_id = auth.uid() or public.is_admin());

-- 5) PERMISSIONS (Supabase roles) ------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, update on public.profiles   to authenticated;
grant select, insert, delete on public.detections to authenticated;
grant select, insert, delete on public.feedback   to authenticated;

-- ============================================================
-- AFTER you register your own account in the website, make it the admin:
--   update public.profiles set role = 'admin' where email = 'YOUR_EMAIL_HERE';
-- ============================================================
