alter table public.ayn_virtual_cards
  add column theme text not null default 'original';

alter table public.ayn_virtual_cards
  add constraint ayn_virtual_cards_theme_allowed
  check (theme in ('original', 'ocean', 'pearl', 'aurora', 'onyx', 'emerald'));

grant insert (theme) on public.ayn_virtual_cards to authenticated;
grant update (theme) on public.ayn_virtual_cards to authenticated;

create policy ayn_virtual_card_owner_theme_update
  on public.ayn_virtual_cards
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
