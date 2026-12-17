-- Automated shop-level markup pricing, rounding, and per-product custom sell price override
alter table public.shop_profiles
  add column if not exists pricing_markup_multiplier numeric(6,2)
    check (pricing_markup_multiplier is null or pricing_markup_multiplier > 0),
  add column if not exists pricing_rounding text not null default 'none'
    check (pricing_rounding in ('none', '99', '95', 'whole'));

alter table public.source_products
  add column if not exists custom_listing_price text
    check (custom_listing_price is null or char_length(custom_listing_price) <= 64);
