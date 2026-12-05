import { json, err, body, q, verifyAdmin, serviceClient, slugify, audit, corsHeaders } from '../_shared/core.ts';
const BUCKET='music-audio', MAX_BYTES=100*1024*1024;
const AUDIO_TYPES=new Set(['audio/mpeg','audio/mp3','audio/wav','audio/x-wav','audio/wave','audio/vnd.wav','audio/mp4','audio/aac','audio/ogg','audio/flac','audio/x-flac','audio/webm','audio/aiff','audio/x-aiff']);
function bool(v:FormDataEntryValue|null,fallback=false){return v===null?fallback:['true','1','yes','on'].includes(String(v).toLowerCase())}
function num(v:unknown){if(v===null||v===undefined||v==='')return null;const n=Number(v);return Number.isFinite(n)&&n>=0?n:null}
function ext(n:string){const e=n.split('.').pop()?.toLowerCase()||'audio';return /^[a-z0-9]{1,8}$/.test(e)?e:'audio'}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:corsHeaders(req)});
 const sb=serviceClient();
 try{
  const url=new URL(req.url);
  if(req.method==='GET'){
   const admin=url.searchParams.get('all')==='1';
   if(admin){const a=await verifyAdmin(req);if(!a.ok)return err(req,a.status!,a.error!)}
   let fq=sb.from('music_folders').select('id,parent_id,name,slug,description,cover_image_url,sort_order,is_published,sell_as_pack,pack_price,pack_original_price,created_at').order('sort_order').order('name');
   fq=admin?fq: fq.eq('is_published',true);
   const parent=q(req,'parent_id'); fq=parent?fq.eq('parent_id',parent):fq.is('parent_id',null);
   const {data:folders,error:fe}=await fq;if(fe)throw fe;
   let tracks:any[]=[];
   const folder=q(req,'folder_id');
   if(folder){let tq=sb.from('music_tracks').select('id,folder_id,title,artist,genre,description,cover_image_url,mime_type,file_size_bytes,duration_seconds,preview_duration_seconds,preview_storage_path,price,original_price,is_for_sale,is_published,sort_order,created_at').eq('folder_id',folder).order('sort_order').order('title');if(!admin)tq=tq.eq('is_published',true);const {data,error}=await tq;if(error)throw error;tracks=await Promise.all((data||[]).map(async (track:any)=>{if(!track.preview_storage_path)return {...track,preview_url:null};const {data:signed}=await sb.storage.from(BUCKET).createSignedUrl(track.preview_storage_path,300);const {preview_storage_path,...safe}=track;return {...safe,preview_url:signed?.signedUrl||null}}))}
   return json(req,{folders:folders||[],tracks});
  }
  const a=await verifyAdmin(req);if(!a.ok)return err(req,a.status!,a.error!);const actor=a.user?.email||'admin';
  if(req.method==='POST'){
   if((req.headers.get('content-type')||'').includes('multipart/form-data')){
    const f=await req.formData(), file=f.get('file'), previewFile=f.get('preview_file'), folderId=String(f.get('folder_id')||''), title=String(f.get('title')||'').trim();
    if(String(f.get('action')||'')==='upload-artwork'){
     if(!(file instanceof File))return err(req,400,'Artwork file is required');
     if(file.size<1||file.size>6*1024*1024)return err(req,413,'Artwork must be between 1 byte and 6 MB');
     if(!['image/jpeg','image/png','image/webp','image/avif'].includes(file.type))return err(req,415,'Artwork must be JPG, PNG, WEBP or AVIF');
     const path='music-library/'+crypto.randomUUID()+'.'+ext(file.name);
     const {error:ue}=await sb.storage.from('artwork').upload(path,file,{contentType:file.type,upsert:false});if(ue)throw ue;
     const {data:pub}=sb.storage.from('artwork').getPublicUrl(path);
     await audit(actor,'music_artwork_upload','Uploaded music artwork '+path);
     return json(req,{url:pub.publicUrl,path},201);
    }
    if(!(file instanceof File)||!folderId||!title)return err(req,400,'Audio file, folder_id and title are required');
    if(file.size<1||file.size>MAX_BYTES)return err(req,413,'Audio must be between 1 byte and 100 MB');
    if(!AUDIO_TYPES.has(file.type))return err(req,415,'Unsupported audio format');
    const {data:folder,error:fe}=await sb.from('music_folders').select('id').eq('id',folderId).maybeSingle();if(fe)throw fe;if(!folder)return err(req,404,'Folder not found');
    const id=crypto.randomUUID(),path=folderId+'/'+id+'.'+ext(file.name);
    const {error:ue}=await sb.storage.from(BUCKET).upload(path,file,{contentType:file.type,upsert:false});if(ue)throw ue;
    let previewPath:string|null=null;
    if(previewFile instanceof File){if(previewFile.size<1||previewFile.size>15*1024*1024){await sb.storage.from(BUCKET).remove([path]);return err(req,413,'Preview audio must be between 1 byte and 15 MB')}if(!AUDIO_TYPES.has(previewFile.type)){await sb.storage.from(BUCKET).remove([path]);return err(req,415,'Unsupported preview audio format')}previewPath=folderId+'/preview-'+id+'.'+ext(previewFile.name);const {error:pe}=await sb.storage.from(BUCKET).upload(previewPath,previewFile,{contentType:previewFile.type,upsert:false});if(pe){await sb.storage.from(BUCKET).remove([path]);throw pe}}
    const row={id,folder_id:folderId,title,artist:String(f.get('artist')||'').trim(),genre:String(f.get('genre')||'').trim(),description:String(f.get('description')||''),cover_image_url:String(f.get('cover_image_url')||''),storage_path:path,preview_storage_path:previewPath,mime_type:file.type,file_size_bytes:file.size,duration_seconds:num(f.get('duration_seconds')),preview_duration_seconds:Math.min(300,Math.max(0,Number(f.get('preview_duration_seconds')||30))),price:num(f.get('price')),original_price:num(f.get('original_price')),is_for_sale:bool(f.get('is_for_sale')),is_published:bool(f.get('is_published')),sort_order:Number(f.get('sort_order')||0)};
    const {data,error}=await sb.from('music_tracks').insert(row).select('id,folder_id,title,artist,genre,mime_type,file_size_bytes,duration_seconds,preview_duration_seconds,price,original_price,is_for_sale,is_published,sort_order,created_at').single();
    if(error){await sb.storage.from(BUCKET).remove([path,...(previewPath?[previewPath]:[])]);throw error}
    await audit(actor,'music_track_upload','Uploaded track '+id);return json(req,data,201);
   }
   const f=await body(req);
   if(f.action!=='create-folder')return err(req,400,'Use action=create-folder or multipart audio upload');
   const name=String(f.name||'').trim();if(!name)return err(req,400,'Folder name is required');
   const parent=f.parent_id||null;if(parent){const {data,error}=await sb.from('music_folders').select('id').eq('id',parent).maybeSingle();if(error)throw error;if(!data)return err(req,404,'Parent folder not found')}
   const {data,error}=await sb.from('music_folders').insert({name,slug:slugify(name)||crypto.randomUUID(),parent_id:parent,description:String(f.description||''),cover_image_url:String(f.cover_image_url||''),sort_order:Number(f.sort_order||0),is_published:!!f.is_published,sell_as_pack:!!f.sell_as_pack,pack_price:num(f.pack_price),pack_original_price:num(f.pack_original_price)}).select().single();
   if(error)throw error;await audit(actor,'music_folder_create','Created folder '+data.id);return json(req,data,201);
  }
  if(req.method==='PUT'){
   const f=await body(req);
   if(f.type==='folder'){if(!f.id)return err(req,400,'Folder id required');const p:any={};for(const k of ['name','description','cover_image_url','sort_order','is_published','sell_as_pack','pack_price','pack_original_price','parent_id'])if(k in f)p[k]=f[k];if('name'in p)p.slug=slugify(String(p.name))||crypto.randomUUID();const {data,error}=await sb.from('music_folders').update(p).eq('id',f.id).select().single();if(error)throw error;await audit(actor,'music_folder_update','Updated folder '+f.id);return json(req,data)}
   if(f.type==='track'){if(!f.id)return err(req,400,'Track id required');const p:any={};for(const k of ['folder_id','title','artist','genre','description','cover_image_url','duration_seconds','preview_duration_seconds','price','original_price','is_for_sale','is_published','sort_order'])if(k in f)p[k]=f[k];const {data,error}=await sb.from('music_tracks').update(p).eq('id',f.id).select().single();if(error)throw error;await audit(actor,'music_track_update','Updated track '+f.id);return json(req,data)}
   return err(req,400,'type must be folder or track');
  }
  if(req.method==='DELETE'){
   const f=await body(req);
   if(f.type==='track'){const {data:t,error}=await sb.from('music_tracks').select('id,storage_path,preview_storage_path').eq('id',f.id).maybeSingle();if(error)throw error;if(!t)return err(req,404,'Track not found');const paths=[t.storage_path,t.preview_storage_path].filter(Boolean);if(paths.length){const {error:e}=await sb.storage.from(BUCKET).remove(paths);if(e)throw e}const {error:e}=await sb.from('music_tracks').delete().eq('id',f.id);if(e)throw e;await audit(actor,'music_track_delete','Deleted track '+f.id);return json(req,{ok:true})}
   if(f.type==='folder'){const {data:c,error:ce}=await sb.from('music_folders').select('id').eq('parent_id',f.id).limit(1);if(ce)throw ce;const {data:t,error:te}=await sb.from('music_tracks').select('id').eq('folder_id',f.id).limit(1);if(te)throw te;if((c||[]).length||(t||[]).length)return err(req,409,'Folder must be empty before deletion');const {error}=await sb.from('music_folders').delete().eq('id',f.id);if(error)throw error;await audit(actor,'music_folder_delete','Deleted empty folder '+f.id);return json(req,{ok:true})}
   return err(req,400,'type must be folder or track');
  }
  return err(req,405,'Method not allowed');
 }catch(e){console.error('[music-library]',e);return err(req,500,'Music library operation failed')}
});