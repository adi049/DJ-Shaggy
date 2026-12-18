import supabase from './db-client.js';
import { setCors, verifyAdmin, rateLimit, logApi, audit } from './_utils.js';
import crypto from 'crypto';

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const AUDIO_TYPES = new Set([
  'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav',
  'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/flac',
]);

export default async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const admin = await verifyAdmin(req);
    if (!admin.ok) return res.status(admin.status).json({ error: admin.error });

    const limit = rateLimit(req, { key: 'preview-audio-sign', limit: 60, windowMs: 60000 });
    if (limit.limited) return res.status(429).json({ error: `Too many uploads — retry in ${limit.retryAfter}s` });

    const { fileName, contentType, fileSize } = req.body || {};
    const size = Number(fileSize);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_AUDIO_BYTES) {
      return res.status(400).json({ error: 'Each preview audio must be between 1 byte and 100 MB.' });
    }
    const mime = String(contentType || '').toLowerCase().split(';')[0].trim();
    if (!AUDIO_TYPES.has(mime)) {
      return res.status(400).json({ error: 'Unsupported audio format. Upload MP3, WAV, M4A, AAC, OGG or FLAC.' });
    }

    const original = String(fileName || 'preview-audio').slice(0, 180);
    const extMatch = original.match(/\.([a-z0-9]{2,5})$/i);
    const ext = (extMatch?.[1] || (mime.includes('wav') ? 'wav' : mime.includes('mp4') || mime.includes('m4a') ? 'm4a' : mime.split('/')[1] || 'mp3')).toLowerCase();
    const safe = original.replace(/\.[a-z0-9]+$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'preview';
    const path = `preview-audio/${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safe}.${ext}`;

    const { data, error } = await supabase.storage.from('media').createSignedUploadUrl(path, { upsert: false });
    if (error) throw error;
    const { data: publicData } = supabase.storage.from('media').getPublicUrl(path);
    await audit(admin.user.email, 'preview_audio.upload_token', original);

    return res.status(200).json({
      path,
      token: data.token,
      publicUrl: publicData.publicUrl,
      bucket: 'media',
      maxBytes: MAX_AUDIO_BYTES,
    });
  } catch (err) {
    logApi('preview-audio-upload', req, 500, err?.message || 'unknown error');
    return res.status(500).json({ error: err?.message || 'Could not prepare the audio upload.' });
  }
}
