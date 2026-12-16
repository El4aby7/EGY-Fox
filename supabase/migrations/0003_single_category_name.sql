-- Categories need one name only (no Arabic/English pair). Keep the English seed names.
alter table public.categories add column name text;
update public.categories set name = coalesce(nullif(trim(name_en), ''), name_ar);
alter table public.categories
  alter column name set not null,
  add constraint categories_name_not_blank check (length(trim(name)) > 0),
  drop column name_ar,
  drop column name_en;
