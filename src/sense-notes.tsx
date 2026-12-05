import {renderNoteMarkdown,safeNoteLink} from './note-markdown.js';
import {entryPosLabel} from './sense-reuse.js';
import {React,call} from './runtime.js';
import {languageKey,currentLanguage} from './languages.js';
const {useState,useEffect,useRef,useMemo}=React;
type NoteImage={id:string;mime:string;data:string};
type Member={id:string;lemma:string;meaning:string;entry_part_of_speech?:string|null};
type Note={id:string;body:string;revision:number;created_at:number;updated_at:number;members:Member[]};
function broadcast(){window.dispatchEvent(new Event('shared-notes-updated'));}
function NoteSearch({exclude,disabled,choose}:{exclude:string[];disabled:boolean;choose:(member:Member)=>void}){
 const [query,setQuery]=useState(''),[rows,setRows]=useState<Member[]>([]),[error,setError]=useState('');
 useEffect(()=>{let active=true;const timer=setTimeout(()=>{void call<Member[]>('relation_search',{q:query}).then(rows=>{if(active){setRows(rows);setError('');}},e=>{if(active)setError(String(e));});},200);return()=>{active=false;clearTimeout(timer);};},[query]);
 return <div className="sense-search"><input type="search" autoFocus aria-label="搜索要关联的义项" placeholder="搜索词条或释义" value={query} maxLength={200} disabled={disabled} onChange={event=>{setRows([]);setError('');setQuery(event.target.value);}} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();const first=rows.find(row=>!exclude.includes(row.id));if(first&&!disabled)choose(first);}}}/><div className="sense-search-results">{rows.filter(row=>!exclude.includes(row.id)).map(row=><button type="button" key={row.id} disabled={disabled} onClick={()=>choose(row)}><b lang={currentLanguage().code}>{row.lemma}</b> · {entryPosLabel(row.entry_part_of_speech)||row.entry_part_of_speech||'词性未设置'} · {row.meaning}</button>)}</div>{error&&<small role="alert">{error}</small>}</div>;
}
function readDraft(id:string){try{return JSON.parse(localStorage.getItem(languageKey('sharedNoteDraft:'+id))||'null') as {body:string;revision:number;previous:string}|null;}catch{return null;}}
function NoteCard({note,senseId,fresh,changed}:{note:Note;senseId:string;fresh:boolean;changed:(note:Note|null,id:string)=>void}){
 const cached=useRef(readDraft(note.id));
 const valid=cached.current&&typeof cached.current.body==='string'&&typeof cached.current.previous==='string'&&Number.isSafeInteger(cached.current.revision)&&cached.current.body!==note.body?cached.current:null;
 const base=useRef<Note>(valid?{...note,body:valid.previous,revision:valid.revision}:note);
 const editor=useRef<HTMLTextAreaElement|null>(null),fileInput=useRef<HTMLInputElement|null>(null);const [images,setImages]=useState<Record<string,string>>({}),[uploading,setUploading]=useState(false);const uploadingRef=useRef(false);
 const [draft,setDraft]=useState(valid?.body??note.body);const [editing,setEditing]=useState(Boolean(fresh||valid||!note.body.trim()));const html=useMemo(()=>editing?'':renderNoteMarkdown(draft,images),[draft,editing,images]);const text=useRef(draft);const saved=useRef<Promise<Note>|null>(null);
 const [status,setStatus]=useState(valid?'有未保存的草稿':''),[error,setError]=useState(''),[linking,setLinking]=useState(false),[confirm,setConfirm]=useState(false),[mutating,setMutating]=useState(false);
 const mounted=useRef(true),operation=useRef(false);const key=languageKey('sharedNoteDraft:'+note.id);
 useEffect(()=>{let active=true;if(!editing&&/note-image:/.test(draft))void call<NoteImage[]>('shared_note_images',{id:note.id}).then(rows=>{if(active)setImages(Object.fromEntries(rows.map(row=>[row.id,`data:${row.mime};base64,${row.data}`])));},e=>{if(active)setError(String(e));});return()=>{active=false;};},[editing,draft,note.id]);
 async function addImages(files:(File|string)[]){
  if(uploadingRef.current||!files.length)return;uploadingRef.current=true;setUploading(true);setError('');
  const area=editor.current,start=area?.selectionStart??text.current.length,end=area?.selectionEnd??start,before=text.current;const snippets:string[]=[];
  try{for(const file of files){let row:NoteImage;if(typeof file==='string'){row=await call<NoteImage>('shared_note_image_path',{id:note.id,path:file});}else{
   if(!['image/png','image/jpeg','image/gif','image/webp'].includes(file.type))throw new Error('仅支持 PNG、JPEG、GIF、WebP 图片');if(file.size>10*1024*1024)throw new Error('图片不能超过 10 MB');
   const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
   row=await call<NoteImage>('shared_note_image_add',{id:note.id,mime:file.type,data:btoa(binary)});}
   if(!mounted.current)return;
   setImages(old=>({...old,[row.id]:`data:${row.mime};base64,${row.data}`}));snippets.push(`![图片](note-image:${row.id})`);
  }}catch(e){if(mounted.current)setError(String(e));}finally{uploadingRef.current=false;if(mounted.current){if(snippets.length){const insert='\n'+snippets.join('\n')+'\n',same=text.current===before;const at=same?start:text.current.length;const next=text.current.slice(0,at)+insert+text.current.slice(same?end:at);if(next.length<=20000){text.current=next;setDraft(next);setStatus('待保存');cache();requestAnimationFrame(()=>{editor.current?.focus();editor.current?.setSelectionRange(at+insert.length,at+insert.length);});}else setError('笔记已超过 20000 字符，请缩短文字后再插入图片');}setUploading(false);}}
 }
 useEffect(()=>{const area=editor.current;if(!area)return;const drop=(event:Event)=>{void addImages((event as CustomEvent<string[]>).detail);};area.addEventListener('note-image-drop',drop);return()=>area.removeEventListener('note-image-drop',drop);},[editing]);
 function cache(){try{localStorage.setItem(key,JSON.stringify({body:text.current,previous:base.current.body,revision:base.current.revision}));}catch{}}
 function discard(){base.current=note;text.current=note.body;setDraft(note.body);setError('');setStatus('已载入保存的版本');try{localStorage.removeItem(key);}catch{}}
 useEffect(()=>{if(note.revision>base.current.revision){if(text.current===base.current.body){base.current=note;text.current=note.body;setDraft(note.body);}else setError('其他位置已更新此笔记；你的草稿已保留，请复制需要的文字后载入保存的版本。');}},[note.revision]);
 async function save():Promise<Note>{
  if(saved.current){await saved.current;return save();}
  if(text.current===base.current.body)return base.current;
  const body=text.current,revision=base.current.revision;if(mounted.current){setStatus('正在保存…');setError('');}
  const request=call<Note>('shared_note_save',{id:note.id,revision,body}).then(value=>{base.current=value;if(text.current===body){try{localStorage.removeItem(key);}catch{}}else cache();changed(value,note.id);if(mounted.current)setStatus(text.current===body?'已保存':'待保存');return value;},reason=>{cache();if(mounted.current){setError(String(reason));setStatus('尚未保存，草稿已保留');}throw reason;});
  saved.current=request;try{return await request;}finally{saved.current=null;}
 }
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;void save().catch(()=>{});};},[]);
 useEffect(()=>{if(draft===base.current.body)return;const timer=setTimeout(()=>{void save().catch(()=>{});},900);return()=>clearTimeout(timer);},[draft]);
 async function act(op:string,payload:object){if(operation.current)return;operation.current=true;setMutating(true);setError('');try{const current=await save();const value=await call<Note|null>(op,{id:note.id,revision:current.revision,...payload});if(value)base.current=value;else{try{localStorage.removeItem(key);}catch{}}changed(value,note.id);if(mounted.current){setLinking(false);setConfirm(false);}}catch(e){if(mounted.current)setError(String(e));}finally{operation.current=false;if(mounted.current)setMutating(false);}}
 return <article className="shared-note"><div className="row shared-note-members">{note.members.map(member=><span className="sil-membership" key={member.id}><button type="button" className="quiet" title={`${entryPosLabel(member.entry_part_of_speech)||member.entry_part_of_speech||''} · ${member.meaning}`} onClick={()=>window.dispatchEvent(new CustomEvent('shared-note-open-sense',{detail:member.id}))}>{member.lemma}{note.members.filter(row=>row.lemma===member.lemma).length>1?' · '+member.meaning.slice(0,12)+(member.meaning.length>12?'…':''):''} ↗</button><button type="button" className="quiet" disabled={mutating||note.members.length<2} title={note.members.length<2?'唯一关联：可删除整条笔记':'仅解除与此义项的关联'} aria-label={`解除与 ${member.lemma} 的关联`} onClick={()=>void act('shared_note_unlink',{sense_id:member.id})}>×</button></span>)}<button type="button" className="quiet" disabled={mutating} onClick={()=>setLinking(!linking)}>＋关联义项</button></div>
 {linking&&<NoteSearch exclude={note.members.map(row=>row.id)} disabled={mutating} choose={member=>void act('shared_note_link',{target_id:member.id})}/>}
 <div className="row shared-note-modes"><button type="button" className="quiet" disabled={mutating} aria-pressed={editing} onClick={()=>setEditing(true)}>编辑</button><button type="button" className="quiet" disabled={mutating} aria-pressed={!editing} onClick={()=>{setEditing(false);void save().catch(()=>{});}}>预览</button>{editing&&<><button type="button" className="quiet" disabled={mutating||uploading} onClick={()=>fileInput.current?.click()}>{uploading?'正在添加图片…':'＋图片'}</button><input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={event=>{void addImages(Array.from(event.target.files||[]));event.target.value='';}}/><small className="muted">支持 Markdown，可粘贴或拖入图片</small></>}</div>
 {editing?<textarea data-note-image-drop="true" ref={editor} onPaste={event=>{const files=Array.from(event.clipboardData.files).filter(file=>file.type.startsWith('image/'));if(files.length){event.preventDefault();event.stopPropagation();void addImages(files);}}} onDragOver={event=>{if(event.dataTransfer.types.includes('Files')){event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';}}} onDrop={event=>{if(event.dataTransfer.files.length){event.preventDefault();event.stopPropagation();void addImages(Array.from(event.dataTransfer.files));}}} aria-label="共享笔记正文（Markdown）" placeholder="支持 Markdown：**加粗**、列表、引用、代码块…" value={draft} maxLength={20000} autoFocus disabled={mutating} onChange={event=>{text.current=event.target.value;setDraft(event.target.value);setStatus('待保存');cache();}} onBlur={()=>{void save().catch(()=>{});}} onKeyDown={event=>{if((event.metaKey||event.ctrlKey)&&event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();void save().catch(()=>{});}}}/>:<div className="note-markdown" aria-label="笔记 Markdown 预览" onDoubleClick={event=>{if(!(event.target as Element).closest('a'))setEditing(true);}} onClick={event=>{const anchor=(event.target as Element).closest<HTMLAnchorElement>('a');if(!anchor)return;event.preventDefault();const url=safeNoteLink(anchor.getAttribute('href')||'');if(url)void call('note_open_link',{url}).catch(error=>setError(String(error)));}} dangerouslySetInnerHTML={{__html:html}}/>}
 <div className="row"><small className="muted" role="status">{status}</small>{note.members.length>1&&<button type="button" className="quiet" disabled={mutating} onClick={()=>void act('shared_note_unlink',{sense_id:senseId})}>从当前义项移除</button>}<button type="button" className="quiet delete-document" disabled={mutating} onClick={()=>setConfirm(!confirm)}>删除笔记</button></div>
 {confirm&&<div className="delete-confirm"><p>这条笔记将从全部 {note.members.length} 个关联义项下删除。</p><button type="button" disabled={mutating} onClick={()=>void act('shared_note_delete',{confirm:true})}>确认删除整条笔记</button><button type="button" className="quiet" disabled={mutating} onClick={()=>setConfirm(false)}>取消</button></div>}
 {error&&<><p role="alert">{error}</p><button type="button" className="quiet" disabled={mutating} onClick={discard}>放弃草稿，载入保存的版本</button></>}
 </article>;
}
function SenseNotesPanel({id}:{id:string}){
 const panel=useRef<HTMLElement|null>(null),alive=useRef(true),loaded=useRef(false),request=useRef(0),creating=useRef(false);
 const [notes,setNotes]=useState<Note[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[fresh,setFresh]=useState('');
 async function load(){const token=++request.current;try{const rows=await call<Note[]>('shared_notes_list',{sense_id:id});if(alive.current&&token===request.current){setNotes(rows);setError('');loaded.current=true;}}catch(e){if(alive.current)setError(String(e));}}
 function changed(value:Note|null,noteId:string){if(alive.current)setNotes(old=>{const rows=(old??[]).filter(row=>row.id!==noteId);return value&&value.members.some(row=>row.id===id)?[...rows,value].sort((a,b)=>b.created_at-a.created_at||b.id.localeCompare(a.id)):rows;});broadcast();}
 useEffect(()=>{alive.current=true;loaded.current=false;setNotes(null);let observer:IntersectionObserver|undefined;
  if('IntersectionObserver' in window&&panel.current){observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){observer?.disconnect();void load();}});observer.observe(panel.current);}else void load();
  const update=()=>{if(loaded.current)void load();};window.addEventListener('shared-notes-updated',update);window.addEventListener('sense-merged',update);window.addEventListener('sense-pos-updated',update);
  return()=>{alive.current=false;request.current++;observer?.disconnect();window.removeEventListener('shared-notes-updated',update);window.removeEventListener('sense-merged',update);window.removeEventListener('sense-pos-updated',update);};
 },[id]);
 return <section className="sense-notes" ref={panel} aria-label="我的共享笔记"><div className="row"><h3>我的笔记</h3><button type="button" className="quiet" disabled={busy} onClick={()=>void (async()=>{if(creating.current)return;creating.current=true;setBusy(true);setError('');try{const note=await call<Note>('shared_note_create',{sense_id:id});if(alive.current){setFresh(note.id);loaded.current=true;changed(note,note.id);}}catch(e){if(alive.current)setError(String(e));}finally{creating.current=false;if(alive.current)setBusy(false);}})()}>＋笔记</button></div>
 {notes?.map(note=><NoteCard key={note.id} note={note} senseId={id} fresh={fresh===note.id} changed={changed}/>)}
 {notes?.length===0&&<small className="muted">可关联多个义项，共享同一份内容。文字自动保存，⌘ / Ctrl + Enter 可立即保存。</small>}
 {error&&<p role="alert">{error}</p>}
 </section>;
}

export function SenseNotes({id}:{id:string}){return <SenseNotesPanel key={id} id={id}/>;}
