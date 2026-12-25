-- 20270101000005_order_fulfilment.sql
-- Фотографии готового изделия (минимальный производственный сценарий): кондитер прикладывает
-- снимки при переводе заказа в «ready»; покупатель видит их до подтверждения передачи.
-- Хранятся как ссылки на собственные загрузки (/api/media/) — только факт передачи, не рекламный контент.
alter table public.orders add column if not exists fulfilment_photos jsonb not null default '[]'::jsonb;
comment on column public.orders.fulfilment_photos is 'Фото готового изделия: [{url, alt}] — прикладывает кондитер при status=ready (до 3 снимков)';
