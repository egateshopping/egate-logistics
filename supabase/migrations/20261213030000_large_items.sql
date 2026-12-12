-- Large electronics, which weigh far more than a laptop
insert into public.category_defaults (category_name, label_en, label_ar, default_weight_lbs, default_length, default_width, default_height, keywords) values
  ('monitor', 'Computer monitor', 'شاشة كمبيوتر', 14, 30, 19, 7, '{monitor,display,gaming monitor}'),
  ('tv',      'Television',       'تلفاز',        35, 50, 31, 7, '{tv,television,smart tv,oled tv,qled}')
on conflict (category_name) do update set
  label_en = excluded.label_en, label_ar = excluded.label_ar, default_weight_lbs = excluded.default_weight_lbs,
  default_length = excluded.default_length, default_width = excluded.default_width, default_height = excluded.default_height,
  keywords = excluded.keywords;
