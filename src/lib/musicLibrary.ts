import supabase from './supabase';

export interface MusicFolder {
  id: string; parent_id: string | null; name: string; slug: string;
  description: string; cover_image_url: string; sort_order: number;
  is_published: boolean; sell_as_pack: boolean; pack_price: number | null;
  pack_original_price: number | null; created_at?: string;
}
export interface MusicTrack {
  id: string; folder_id: string; title: string; artist: string; genre: string;
  description: string; cover_image_url: string; mime_type: string;
  file_size_bytes: number; duration_seconds: number | null;
  preview_duration_seconds: number; preview_url?: string;
  price: number | null; original_price: number | null;
  is_for_sale: boolean; is_published: boolean; sort_order: number;
  created_at?: string;
}
const env = import.meta.env as Record<string, string | undefined>;
const base = (env.VITE_API_BASE || (env.VITE_SUPABASE_URL ? env.VITE_SUPABASE_URL + '/functions/v1' : '')).replace(/\/$/, '');
const endpoint = base + '/music-library';

async function request<T>(path = '', init: RequestInit = {}, admin = true): Promise<T> {
  if (!base) throw new Error('VITE_API_BASE or VITE_SUPABASE_URL is not configured.');
  const { data } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  headers.set('apikey', env.VITE_SUPABASE_ANON_KEY || '');
  if (data.session?.access_token) headers.set('Authorization', 'Bearer ' + data.session.access_token);
  else if (admin) throw new Error('Admin session missing. Please sign in again.');
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(endpoint + path, { ...init, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || 'Music library request failed (' + response.status + ')');
  return payload as T;
}

export function getMusicFolders(parentId: string | null = null) {
  const q = new URLSearchParams({ all: '1' });
  if (parentId) q.set('parent_id', parentId);
  return request<{ folders: MusicFolder[]; tracks: MusicTrack[] }>('?' + q.toString());
}
export function getMusicTracks(folderId: string) {
  return request<{ folders: MusicFolder[]; tracks: MusicTrack[] }>('?all=1&folder_id=' + encodeURIComponent(folderId));
}
export function getPublicMusicFolders(parentId: string | null = null) {
  const q = new URLSearchParams();
  if (parentId) q.set('parent_id', parentId);
  return request<{ folders: MusicFolder[]; tracks: MusicTrack[] }>(q.toString() ? '?' + q.toString() : '', {}, false);
}
export function getPublicMusicTracks(folderId: string) {
  return request<{ folders: MusicFolder[]; tracks: MusicTrack[] }>('?folder_id=' + encodeURIComponent(folderId), {}, false);
}
export function createMusicFolder(input: Partial<MusicFolder> & { name: string; parent_id?: string | null }) {
  return request<MusicFolder>('', { method: 'POST', body: JSON.stringify({ action: 'create-folder', ...input }) });
}
export function updateMusicFolder(input: Partial<MusicFolder> & { id: string }) {
  return request<MusicFolder>('', { method: 'PUT', body: JSON.stringify({ type: 'folder', ...input }) });
}
export function updateMusicTrack(input: Partial<MusicTrack> & { id: string }) {
  return request<MusicTrack>('', { method: 'PUT', body: JSON.stringify({ type: 'track', ...input }) });
}
export function uploadMusicTrack(form: FormData) {
  return request<MusicTrack>('', { method: 'POST', body: form });
}
export function uploadMusicArtwork(file: File) {
  const form = new FormData();
  form.set('action', 'upload-artwork');
  form.set('file', file);
  return request<{ url: string; path: string }>('', { method: 'POST', body: form });
}
export function deleteMusicItem(type: 'folder' | 'track', id: string) {
  return request<{ ok: boolean }>('', { method: 'DELETE', body: JSON.stringify({ type, id }) });
}
