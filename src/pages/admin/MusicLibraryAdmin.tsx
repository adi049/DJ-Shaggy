import { useEffect, useState } from 'react';
import { ArrowLeft, FolderPlus, Music2, Plus, RefreshCw, Save, Trash2, Upload, Eye, EyeOff } from 'lucide-react';
import { AdminHeader, Field, inputCls } from './AdminLayout';
import { Loader, EmptyState } from '../../components/UI';
import { uploadMusicArtwork } from '../../lib/musicLibrary';
import {
  createMusicFolder, deleteMusicItem, getMusicFolders, getMusicTracks,
  updateMusicFolder, updateMusicTrack, uploadMusicTrack,
  type MusicFolder, type MusicTrack,
} from '../../lib/musicLibrary';

export default function MusicLibraryAdmin() {
  const [categories, setCategories] = useState<MusicFolder[]>([]);
  const [folders, setFolders] = useState<MusicFolder[]>([]);
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [category, setCategory] = useState<MusicFolder | null>(null);
  const [folder, setFolder] = useState<MusicFolder | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [folderDraft, setFolderDraft] = useState({ name: '', description: '', cover_image_url: '', is_published: false });
  const [trackDraft, setTrackDraft] = useState({ title: '', artist: '', genre: '', description: '', cover_image_url: '', price: '0', original_price: '', is_for_sale: true, is_published: false, preview_duration_seconds: '30' });
  const [audio, setAudio] = useState<File | null>(null);
  const [preview, setPreview] = useState<File | null>(null);
  const [showFolderForm, setShowFolderForm] = useState(false);
  const [showTrackForm, setShowTrackForm] = useState(false);

  const loadRoot = async () => {
    setLoading(true); setError('');
    try {
      const result = await getMusicFolders(null);
      setCategories(result.folders);
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  };
  const loadCategory = async (selected: MusicFolder) => {
    setCategory(selected); setFolder(null); setTracks([]);
    setLoading(true); setError('');
    try { setFolders((await getMusicFolders(selected.id)).folders); }
    catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  };
  const loadFolder = async (selected: MusicFolder) => {
    setFolder(selected); setLoading(true); setError('');
    try {
      const result = await getMusicTracks(selected.id);
      setTracks(result.tracks);
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { void loadRoot(); }, []);

  const uploadArtwork = async (file: File, target: 'folder' | 'track') => {
    setBusy(true); setError('');
    try {
      const result = await uploadMusicArtwork(file);
      if (!result.url) throw new Error('Artwork upload returned no URL.');
      if (target === 'folder') setFolderDraft(v => ({ ...v, cover_image_url: result.url! }));
      else setTrackDraft(v => ({ ...v, cover_image_url: result.url! }));
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const saveFolder = async () => {
    if (!folderDraft.name.trim()) return setError('Enter a folder name.');
    setBusy(true); setError('');
    try {
      const created = await createMusicFolder({ ...folderDraft, parent_id: category?.id ?? null });
      setFolderDraft({ name: '', description: '', cover_image_url: '', is_published: false });
      setShowFolderForm(false);
      if (category) await loadCategory(category); else await loadRoot();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const saveTrack = async () => {
    if (!folder) return;
    if (!trackDraft.title.trim() || !audio) return setError('Track title and original audio are required.');
    setBusy(true); setError('');
    try {
      const form = new FormData();
      form.set('folder_id', folder.id); form.set('title', trackDraft.title.trim());
      form.set('artist', trackDraft.artist); form.set('genre', trackDraft.genre);
      form.set('description', trackDraft.description); form.set('cover_image_url', trackDraft.cover_image_url);
      form.set('price', trackDraft.price || '0'); form.set('original_price', trackDraft.original_price);
      form.set('is_for_sale', String(trackDraft.is_for_sale)); form.set('is_published', String(trackDraft.is_published));
      form.set('preview_duration_seconds', trackDraft.preview_duration_seconds);
      form.set('file', audio);
      if (preview) form.set('preview_file', preview);
      await uploadMusicTrack(form);
      setTrackDraft({ title: '', artist: '', genre: '', description: '', cover_image_url: '', price: '0', original_price: '', is_for_sale: true, is_published: false, preview_duration_seconds: '30' });
      setAudio(null); setPreview(null); setShowTrackForm(false);
      await loadFolder(folder);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const toggleFolder = async (item: MusicFolder) => {
    setBusy(true); setError('');
    try {
      await updateMusicFolder({ id: item.id, is_published: !item.is_published });
      if (category) await loadCategory(category); else await loadRoot();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const toggleTrack = async (item: MusicTrack) => {
    setBusy(true); setError('');
    try { await updateMusicTrack({ id: item.id, is_published: !item.is_published }); if (folder) await loadFolder(folder); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const remove = async (type: 'folder' | 'track', id: string) => {
    if (!confirm('Delete this ' + type + '? This action cannot be undone.')) return;
    setBusy(true); setError('');
    try {
      await deleteMusicItem(type, id);
      if (type === 'track' && folder) await loadFolder(folder);
      else if (category) await loadCategory(category);
      else await loadRoot();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  return <div>
    <AdminHeader title="Music Library" sub="Manage categories, folders and tracks. Drafts stay hidden from customers." right={<button onClick={() => folder ? loadFolder(folder) : category ? loadCategory(category) : loadRoot()} className="inline-flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs text-silver"><RefreshCw size={14}/> Refresh</button>} />
    {error && <div role="alert" className="mb-4 rounded-lg border border-crimson/40 bg-crimson/10 p-3 text-sm text-crimson">{error}</div>}
    <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
      <button onClick={() => { setCategory(null); setFolder(null); setTracks([]); void loadRoot(); }} className="text-gold hover:underline">Categories</button>
      {category && <><span className="text-muted">/</span><button onClick={() => { setFolder(null); setTracks([]); void loadCategory(category); }} className="text-gold hover:underline">{category.name}</button></>}
      {folder && <><span className="text-muted">/</span><span className="text-silver">{folder.name}</span></>}
      {(category || folder) && <button onClick={() => { if (folder) { setFolder(null); setTracks([]); void loadCategory(category!); } else { setCategory(null); void loadRoot(); } }} className="ml-auto inline-flex items-center gap-1 text-xs text-muted"><ArrowLeft size={13}/> Back</button>}
    </div>
    {loading ? <Loader/> : !category ? <>
      <div className="mb-4 flex justify-end"><button onClick={() => setShowFolderForm(v=>!v)} className="inline-flex items-center gap-2 rounded-lg bg-gold px-4 py-2 text-xs font-bold text-ink"><Plus size={14}/> Add category</button></div>
      {showFolderForm && <FolderForm draft={folderDraft} setDraft={setFolderDraft} busy={busy} save={saveFolder} upload={f=>uploadArtwork(f,'folder')} label="New category"/>}
      {categories.length ? <div className="grid gap-3 sm:grid-cols-2">{categories.map(c=><FolderCard key={c.id} item={c} open={()=>loadCategory(c)} toggle={()=>toggleFolder(c)} remove={()=>remove('folder',c.id)}/>)}</div> : <EmptyState title="No categories yet" sub="Create your first category to start building the library."/>}
    </> : !folder ? <>
      <div className="mb-4 flex justify-between gap-3"><div><h2 className="font-display text-lg font-bold">{category.name}</h2><p className="text-xs text-muted">{folders.length} folders</p></div><button onClick={()=>setShowFolderForm(v=>!v)} className="inline-flex items-center gap-2 rounded-lg bg-gold px-4 py-2 text-xs font-bold text-ink"><FolderPlus size={14}/> Add folder</button></div>
      {showFolderForm && <FolderForm draft={folderDraft} setDraft={setFolderDraft} busy={busy} save={saveFolder} upload={f=>uploadArtwork(f,'folder')} label="New folder"/>}
      {folders.length ? <div className="grid gap-3 sm:grid-cols-2">{folders.map(f=><FolderCard key={f.id} item={f} open={()=>loadFolder(f)} toggle={()=>toggleFolder(f)} remove={()=>remove('folder',f.id)}/>)}</div> : <EmptyState title="No folders yet" sub="Add folders inside this category."/>}
    </> : <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-display text-lg font-bold">{folder.name}</h2><p className="text-xs text-muted">{tracks.length} tracks</p></div><button onClick={()=>setShowTrackForm(v=>!v)} className="inline-flex items-center gap-2 rounded-lg bg-gold px-4 py-2 text-xs font-bold text-ink"><Plus size={14}/> Add track</button></div>
      {showTrackForm && <TrackForm draft={trackDraft} setDraft={setTrackDraft} audio={audio} setAudio={setAudio} preview={preview} setPreview={setPreview} busy={busy} save={saveTrack} upload={f=>uploadArtwork(f,'track')}/>}
      {tracks.length ? <div className="space-y-3">{tracks.map(t=><div key={t.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel p-3">
        {t.cover_image_url ? <img src={t.cover_image_url} alt="" className="h-12 w-12 rounded-lg object-cover"/> : <div className="grid h-12 w-12 place-items-center rounded-lg bg-panel2"><Music2 size={18}/></div>}
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{t.title}</p><p className="text-xs text-muted">{t.artist || 'Unknown artist'} · {t.is_published ? 'Published' : 'Draft'} · {t.is_for_sale ? 'For sale' : 'Preview only'}</p>{t.preview_url && <audio controls preload="none" className="mt-2 h-8 max-w-xs" src={t.preview_url}/>}</div>
        <button onClick={()=>toggleTrack(t)} title={t.is_published?'Unpublish':'Publish'} className="rounded-lg border border-line p-2 text-muted hover:text-gold">{t.is_published?<EyeOff size={15}/>:<Eye size={15}/>}</button>
        <button onClick={()=>remove('track',t.id)} className="rounded-lg border border-line p-2 text-muted hover:text-crimson"><Trash2 size={15}/></button>
      </div>)}</div> : <EmptyState title="No tracks yet" sub="Upload an original audio file and an optional preview file."/>}
    </>}
  </div>;
}

function FolderForm({draft,setDraft,busy,save,upload,label}:{draft:any;setDraft:(v:any)=>void;busy:boolean;save:()=>void;upload:(f:File)=>void;label:string}) {
  return <div className="mb-5 grid gap-3 rounded-xl border border-gold/30 bg-panel p-4 sm:grid-cols-2">
    <Field label="Name"><input className={inputCls} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})} placeholder={label}/></Field>
    <Field label="Cover image"><input type="file" accept="image/*" onChange={e=>e.target.files?.[0]&&upload(e.target.files[0])} className="block w-full text-xs text-muted"/></Field>
    <Field label="Description"><textarea className={inputCls} rows={2} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></Field>
    <label className="flex items-center gap-2 text-xs text-silver"><input type="checkbox" checked={draft.is_published} onChange={e=>setDraft({...draft,is_published:e.target.checked})}/> Publish immediately</label>
    {draft.cover_image_url && <img src={draft.cover_image_url} alt="" className="h-16 w-16 rounded-lg object-cover"/>}
    <div className="sm:col-span-2"><button disabled={busy} onClick={save} className="inline-flex items-center gap-2 rounded-lg bg-gold px-4 py-2 text-xs font-bold text-ink disabled:opacity-50"><Save size={14}/> Save</button></div>
  </div>;
}
function TrackForm({draft,setDraft,audio,setAudio,preview,setPreview,busy,save,upload}:{draft:any;setDraft:(v:any)=>void;audio:File|null;setAudio:(f:File|null)=>void;preview:File|null;setPreview:(f:File|null)=>void;busy:boolean;save:()=>void;upload:(f:File)=>void}) {
  return <div className="mb-5 grid gap-3 rounded-xl border border-gold/30 bg-panel p-4 sm:grid-cols-2">
    <Field label="Track title"><input className={inputCls} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></Field>
    <Field label="Artist"><input className={inputCls} value={draft.artist} onChange={e=>setDraft({...draft,artist:e.target.value})}/></Field>
    <Field label="Genre / tags"><input className={inputCls} value={draft.genre} onChange={e=>setDraft({...draft,genre:e.target.value})}/></Field>
    <Field label="Price (INR)"><input type="number" min="0" className={inputCls} value={draft.price} onChange={e=>setDraft({...draft,price:e.target.value})}/></Field>
    <Field label="Description"><textarea className={inputCls} rows={2} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></Field>
    <Field label="Track artwork"><input type="file" accept="image/*" onChange={e=>e.target.files?.[0]&&upload(e.target.files[0])} className="block w-full text-xs text-muted"/></Field>
    <Field label="Original audio (required)"><input type="file" accept="audio/*" onChange={e=>setAudio(e.target.files?.[0]||null)} className="block w-full text-xs text-muted"/></Field>
    <Field label="Preview audio (recommended)"><input type="file" accept="audio/*" onChange={e=>setPreview(e.target.files?.[0]||null)} className="block w-full text-xs text-muted"/></Field>
    <label className="flex items-center gap-2 text-xs text-silver"><input type="checkbox" checked={draft.is_for_sale} onChange={e=>setDraft({...draft,is_for_sale:e.target.checked})}/> Available for purchase</label>
    <label className="flex items-center gap-2 text-xs text-silver"><input type="checkbox" checked={draft.is_published} onChange={e=>setDraft({...draft,is_published:e.target.checked})}/> Publish immediately</label>
    <div className="sm:col-span-2"><button disabled={busy||!audio} onClick={save} className="inline-flex items-center gap-2 rounded-lg bg-gold px-4 py-2 text-xs font-bold text-ink disabled:opacity-50"><Upload size={14}/> Upload track</button></div>
  </div>;
}
function FolderCard({item,open,toggle,remove}:{item:MusicFolder;open:()=>void;toggle:()=>void;remove:()=>void}) {
  return <div className="flex items-center gap-3 rounded-xl border border-line bg-panel p-3">
    {item.cover_image_url?<img src={item.cover_image_url} alt="" className="h-14 w-14 rounded-lg object-cover"/>:<div className="grid h-14 w-14 place-items-center rounded-lg bg-panel2"><FolderPlus size={19}/></div>}
    <button onClick={open} className="min-w-0 flex-1 text-left"><p className="truncate text-sm font-semibold">{item.name}</p><p className="line-clamp-1 text-xs text-muted">{item.description||'Open to manage content'}</p></button>
    <button onClick={toggle} title={item.is_published?'Unpublish':'Publish'} className="rounded-lg border border-line p-2 text-muted hover:text-gold">{item.is_published?<EyeOff size={14}/>:<Eye size={14}/>}</button>
    <button onClick={remove} className="rounded-lg border border-line p-2 text-muted hover:text-crimson"><Trash2 size={14}/></button>
  </div>;
}
