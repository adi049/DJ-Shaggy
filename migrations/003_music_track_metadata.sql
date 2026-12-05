-- Music Library track metadata.
-- Safe additive migration: existing audio records remain unchanged.
alter table public.music_tracks
  add column if not exists description text not null default '',
  add column if not exists cover_image_url text not null default '';
