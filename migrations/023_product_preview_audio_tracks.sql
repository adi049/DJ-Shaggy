-- DJ SHAGGY: multiple public preview audio tracks per single product.
-- Additive only; keep preview_audio_url for backward compatibility.
alter table public.product_meta
  add column if not exists preview_audio_tracks jsonb not null default '[]'::jsonb;

update public.product_meta
set preview_audio_tracks = jsonb_build_array(
  jsonb_build_object('name', 'Preview audio', 'url', preview_audio_url, 'size', 0)
)
where coalesce(preview_audio_url, '') <> ''
  and (preview_audio_tracks is null or preview_audio_tracks = '[]'::jsonb);
