import { getToken } from './api';

const MAX_PREVIEW_AUDIO_BYTES = 50 * 1024 * 1024;
const CHUNK_SIZE = 6 * 1024 * 1024;
const RETRY_DELAYS = [0, 1500, 3000, 6000, 10000];

type SignedUpload = { path: string; token: string; publicUrl: string; maxBytes: number };
export type UploadedPreviewAudio = { name: string; url: string; size: number; path?: string };

function encodeMetadata(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function xhrRequest(
  method: string,
  url: string,
  headers: Record<string, string>,
  body: Document | XMLHttpRequestBodyInit | null,
  onProgress?: (loaded: number) => void,
): Promise<{ status: number; header: (name: string) => string | null; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));
    if (onProgress && xhr.upload) xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded);
    };
    xhr.onload = () => resolve({
      status: xhr.status,
      header: (name) => xhr.getResponseHeader(name),
      text: xhr.responseText || '',
    });
    xhr.onerror = () => reject(new Error('Network error during resumable audio upload.'));
    xhr.ontimeout = () => reject(new Error('Audio upload timed out. Please retry.'));
    xhr.timeout = 120000;
    xhr.send(body);
  });
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function readOffset(uploadUrl: string, headers: Record<string, string>) {
  const response = await xhrRequest('HEAD', uploadUrl, {
    ...headers,
    'Tus-Resumable': '1.0.0',
  }, null);
  if (response.status !== 200 && response.status !== 204) {
    throw new Error(`Could not resume upload (HTTP ${response.status}).`);
  }
  return Number(response.header('Upload-Offset') || 0);
}

/**
 * Admin-only signed TUS upload. Files go directly to Supabase Storage,
 * avoiding Vercel's small JSON/base64 request-body limit.
 */
export async function uploadPreviewAudio(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<UploadedPreviewAudio> {
  if (!file || file.size <= 0) throw new Error('Choose a non-empty audio file.');
  if (file.size > MAX_PREVIEW_AUDIO_BYTES) throw new Error('Each preview audio can be up to 50 MB.');
  const allowed = new Set([
    'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav',
    'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/flac',
  ]);
  const extension = file.name.split('.').pop()?.toLowerCase() || '';
  const inferredMime: Record<string, string> = {
    mp3: 'audio/mpeg', wav: 'audio/wav', wave: 'audio/wav', m4a: 'audio/mp4',
    aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac',
  };
  const mime = (file.type || inferredMime[extension] || '').toLowerCase();
  if (!allowed.has(mime)) throw new Error('Unsupported format. Use MP3, WAV, M4A, AAC, OGG or FLAC.');

  const token = await getToken();
  if (!token) throw new Error('Admin session expired. Please sign in again.');

  const signResponse = await fetch('/api/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ kind: 'preview-audio-sign', fileName: file.name, contentType: mime, fileSize: file.size }),
  });
  const signed = await signResponse.json().catch(() => ({})) as SignedUpload & { error?: string };
  if (!signResponse.ok || !signed.token || !signed.path || !signed.publicUrl) {
    throw new Error(signed.error || `Could not prepare upload (HTTP ${signResponse.status}).`);
  }

  const supabaseUrl = new URL(import.meta.env.VITE_SUPABASE_URL as string);
  const projectRef = supabaseUrl.hostname.split('.')[0];
  const endpoint = `https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`;
  const apiKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
  if (!apiKey) throw new Error('Supabase public key is not configured in this build.');

  const headers = {
    apikey: apiKey,
    'x-signature': signed.token,
  };
  const metadata = [
    ['bucketName', 'media'],
    ['objectName', signed.path],
    ['contentType', mime],
    ['cacheControl', '3600'],
  ].map(([key, value]) => `${key} ${encodeMetadata(value)}`).join(',');

  const created = await xhrRequest('POST', endpoint, {
    ...headers,
    'Tus-Resumable': '1.0.0',
    'Upload-Length': String(file.size),
    'Upload-Metadata': metadata,
  }, null);
  if (created.status !== 201) {
    throw new Error(`Storage could not start the upload (HTTP ${created.status}): ${created.text.slice(0, 220)}`);
  }
  const location = created.header('Location');
  if (!location) throw new Error('Storage started the upload but did not return its upload URL.');
  const uploadUrl = new URL(location, endpoint).toString();

  let offset = 0;
  let retries = 0;
  onProgress?.(0);
  while (offset < file.size) {
    const chunk = file.slice(offset, Math.min(offset + CHUNK_SIZE, file.size));
    try {
      const response = await xhrRequest('PATCH', uploadUrl, {
        ...headers,
        'Tus-Resumable': '1.0.0',
        'Upload-Offset': String(offset),
        'Content-Type': 'application/offset+octet-stream',
      }, chunk, (loaded) => onProgress?.(Math.min(99, Math.round(((offset + loaded) / file.size) * 100))));
      if (response.status !== 204) throw new Error(`Storage chunk failed (HTTP ${response.status}).`);
      const nextOffset = Number(response.header('Upload-Offset'));
      offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : offset + chunk.size;
      retries = 0;
      onProgress?.(Math.min(99, Math.round((offset / file.size) * 100)));
    } catch (error) {
      if (retries >= RETRY_DELAYS.length) throw error;
      await sleep(RETRY_DELAYS[retries++]);
      offset = await readOffset(uploadUrl, headers);
    }
  }

  onProgress?.(100);
  return { name: file.name, url: signed.publicUrl, size: file.size, path: signed.path };
}
