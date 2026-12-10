create table if not exists public.ayn_virtual_cards (
  user_id uuid primary key references auth.users(id) on delete cascade,
  public_id text not null unique default (
    'AYN-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20))
  ) check (public_id ~ '^AYN-[0-9A-F]{20}$'),
  wallet_address text not null check (wallet_address ~ '^G[A-Z2-7]{55}$'),
  network text not null default 'testnet' check (network = 'testnet'),
  issued_at timestamptz not null default now()
);

alter table public.ayn_virtual_cards enable row level security;

revoke all on public.ayn_virtual_cards from public, anon, authenticated;
grant select on public.ayn_virtual_cards to authenticated;
grant insert (user_id, wallet_address) on public.ayn_virtual_cards to authenticated;

create policy ayn_virtual_card_owner_read
  on public.ayn_virtual_cards for select to authenticated
  using ((select auth.uid()) = user_id);

create policy ayn_virtual_card_issue_once
  on public.ayn_virtual_cards for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.ayn_wallets w
      where w.user_id = (select auth.uid())
        and w.public_key = wallet_address
        and w.network = 'testnet'
    )
  );

create or replace function public.resolve_ayn_virtual_card(p_public_id text)
returns table (public_id text, wallet_address text, network text)
language sql stable security definer
set search_path = ''
as $$
  select c.public_id, c.wallet_address, c.network
  from public.ayn_virtual_cards c
  where p_public_id ~ '^AYN-[0-9A-F]{20}$'
    and c.public_id = p_public_id
    and c.network = 'testnet'
  limit 1
$$;

revoke all on function public.resolve_ayn_virtual_card(text) from public, anon, authenticated;
grant execute on function public.resolve_ayn_virtual_card(text) to anon, authenticated;
