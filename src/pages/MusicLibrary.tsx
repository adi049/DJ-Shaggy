import { useEffect, useState } from 'react';
import { ArrowLeft, FolderOpen, Music2 } from 'lucide-react';
import { useSEO } from '../hooks/useSEO';
import { PageHeader, Loader, EmptyState } from '../components/UI';
import { getPublicMusicFolders, getPublicMusicTracks, type MusicFolder, type MusicTrack } from '../lib/musicLibrary';

export default function MusicLibrary() {
  useSEO('Music Library', 'Explore DJ SHAGGY music categories, curated folders and track previews.');
  const [categories,setCategories]=useState<MusicFolder[]>([]);
  const [folders,setFolders]=useState<MusicFolder[]>([]);
  const [tracks,setTracks]=useState<MusicTrack[]>([]);
  const [category,setCategory]=useState<MusicFolder|null>(null);
  const [folder,setFolder]=useState<MusicFolder|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const loadRoot=async()=>{setLoading(true);setError('');try{setCategories((await getPublicMusicFolders()).folders)}catch(e:any){setError(e.message)}finally{setLoading(false)}};
  const openCategory=async(item:MusicFolder)=>{setCategory(item);setFolder(null);setTracks([]);setLoading(true);setError('');try{setFolders((await getPublicMusicFolders(item.id)).folders)}catch(e:any){setError(e.message)}finally{setLoading(false)}};
  const openFolder=async(item:MusicFolder)=>{setFolder(item);setLoading(true);setError('');try{setTracks((await getPublicMusicTracks(item.id)).tracks)}catch(e:any){setError(e.message)}finally{setLoading(false)}};
  useEffect(()=>{void loadRoot()},[]);
  return <div>
    <PageHeader eyebrow="DJ SHAGGY MUSIC" title="Music Library" sub="Explore published categories, browse folders and listen to track previews."/>
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">
        <button onClick={()=>{setCategory(null);setFolder(null);setTracks([]);void loadRoot()}} className="text-gold hover:underline">All categories</button>
        {category&&<><span className="text-muted">/</span><button onClick={()=>{setFolder(null);setTracks([]);void openCategory(category)}} className="text-gold hover:underline">{category.name}</button></>}
        {folder&&<><span className="text-muted">/</span><span className="text-silver">{folder.name}</span></>}
        {(category||folder)&&<button onClick={()=>{if(folder){setFolder(null);setTracks([]);void openCategory(category!)}else{setCategory(null);void loadRoot()}}} className="ml-auto inline-flex items-center gap-1 text-xs text-muted"><ArrowLeft size={14}/> Back</button>}
      </div>
      {error&&<div role="alert" className="mb-4 rounded-lg border border-crimson/40 bg-crimson/10 p-3 text-sm text-crimson">{error}</div>}
      {loading?<Loader/>:!category?
        (categories.length?<div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{categories.map(c=><button key={c.id} onClick={()=>openCategory(c)} className="group overflow-hidden rounded-2xl border border-line bg-panel text-left transition hover:border-gold/50">
          <div className="aspect-[16/9] bg-panel2">{c.cover_image_url&&<img src={c.cover_image_url} alt="" className="h-full w-full object-cover transition group-hover:scale-[1.02]"/>}</div>
          <div className="p-4"><h2 className="font-display text-lg font-bold group-hover:text-gold">{c.name}</h2><p className="mt-1 text-sm text-muted">{c.description}</p></div>
        </button>)}</div>:<EmptyState title="No music categories published yet"/>) :
        !folder ?
        (folders.length?<div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{folders.map(f=><button key={f.id} onClick={()=>openFolder(f)} className="group overflow-hidden rounded-2xl border border-line bg-panel text-left transition hover:border-gold/50">
          <div className="aspect-[16/9] bg-panel2">{f.cover_image_url&&<img src={f.cover_image_url} alt="" className="h-full w-full object-cover"/>}</div>
          <div className="p-4"><h2 className="font-display text-lg font-bold group-hover:text-gold">{f.name}</h2><p className="mt-1 text-sm text-muted">{f.description}</p></div>
        </button>)}</div>:<EmptyState title="No published folders in this category"/>) :
        (tracks.length?<div className="space-y-3">{tracks.map(t=><article key={t.id} className="flex flex-wrap items-center gap-4 rounded-xl border border-line bg-panel p-4">
          {t.cover_image_url?<img src={t.cover_image_url} alt="" className="h-14 w-14 rounded-lg object-cover"/>:<div className="grid h-14 w-14 place-items-center rounded-lg bg-panel2"><Music2 size={20}/></div>}
          <div className="min-w-0 flex-1"><h3 className="font-semibold">{t.title}</h3><p className="text-xs text-muted">{t.artist||'DJ SHAGGY'}{t.genre?' · '+t.genre:''}</p>{t.description&&<p className="mt-1 text-sm text-muted">{t.description}</p>}</div>
          {t.preview_url?<audio controls preload="none" className="h-9 max-w-full" src={t.preview_url}>Your browser does not support audio playback.</audio>:<span className="text-xs text-muted">Preview not uploaded</span>}
        </article>)}</div>:<EmptyState title="No published tracks in this folder"/>)
      }
    </div>
  </div>;
}
