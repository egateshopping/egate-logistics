-- More everyday categories, and drop cached guesses (only real readings are cached from now on)
insert into public.category_defaults (category_name, label_en, label_ar, default_weight_lbs, default_length, default_width, default_height, keywords) values
  ('speaker',       'Speaker or smart speaker', 'سماعة أو مكبر صوت', 1.2, 6, 6, 5,   '{speaker,speakers,echo dot,echo pop,homepod,soundbar,bluetooth speaker,jbl}'),
  ('smart_home',    'Smart home device',        'جهاز منزل ذكي',     1.0, 7, 6, 4,   '{smart plug,smart bulb,doorbell,security camera,thermostat,router,mesh wifi,fire tv,chromecast,roku}'),
  ('camera',        'Camera',                   'كاميرا',            2.5, 10, 8, 6,  '{camera,gopro,dslr,mirrorless,lens}'),
  ('gaming',        'Console or controller',    'ألعاب فيديو',        1.5, 9, 7, 4,   '{controller,gamepad,nintendo switch,playstation,xbox,ps5,video game}'),
  ('console',       'Game console',             'جهاز ألعاب',        9.5, 20, 16, 7, '{ps5 console,xbox series,console bundle}'),
  ('book',          'Book',                     'كتاب',              1.3, 10, 7, 2,  '{book,hardcover,paperback,novel}'),
  ('kitchen_small', 'Small kitchen appliance',  'جهاز مطبخ صغير',    7.0, 15, 12, 12,'{blender,air fryer,coffee maker,espresso,toaster,kettle,mixer,instant pot,pressure cooker}'),
  ('charger',       'Charger or cable',         'شاحن أو كيبل',      0.4, 6, 4, 2,   '{charger,cable,power bank,adapter,usb-c,lightning}')
on conflict (category_name) do update set
  label_en = excluded.label_en, label_ar = excluded.label_ar, default_weight_lbs = excluded.default_weight_lbs,
  default_length = excluded.default_length, default_width = excluded.default_width, default_height = excluded.default_height,
  keywords = excluded.keywords;
delete from public.product_cache where source in ('category', 'ai');
