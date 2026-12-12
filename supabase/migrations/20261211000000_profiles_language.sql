alter table public.ayn_profiles drop constraint if exists ayn_profiles_language_check;
alter table public.ayn_profiles add constraint ayn_profiles_language_check check (language in ('es','en','pt','fr'));
