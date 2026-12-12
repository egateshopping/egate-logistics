-- We buy on Amazon with a Prime account: no Amazon shipping on items Amazon ships (marketplace sellers can still charge).
update public.store_shipping set fee_usd = 0, free_over_usd = null,
  note = 'Prime account: free on items shipped by Amazon; some marketplace sellers charge their own shipping',
  checked_at = current_date, updated_at = now()
where host = 'amazon.com';
-- The US warehouse is in Oregon, which has no state sales tax, so the landed price carries no US sales tax.
insert into public.app_settings (key, value) values ('us_warehouse_state', 'OR') on conflict (key) do update set value = excluded.value;
