// Share an in-flight preparation with playback; keep only a few recent decoded answers.
export class AsyncAudioCache<T>{
 private entries=new Map<string,{promise:Promise<T>;ready:boolean}>();
 constructor(private limit=3){}
 get(key:string,create:(current:()=>boolean)=>Promise<T>):Promise<T>{
  const saved=this.entries.get(key);
  if(saved){this.entries.delete(key);this.entries.set(key,saved);return saved.promise;}
  const entry={promise:undefined as unknown as Promise<T>,ready:false};
  this.entries.set(key,entry);
  while(this.entries.size>this.limit)this.entries.delete(this.entries.keys().next().value!);
  entry.promise=Promise.resolve().then(()=>create(()=>this.entries.get(key)===entry)).then(value=>{entry.ready=true;return value;},error=>{if(this.entries.get(key)===entry)this.entries.delete(key);throw error;});
  return entry.promise;
 }
 cancelPending(key:string){const entry=this.entries.get(key);if(entry&&!entry.ready)this.entries.delete(key);}
}
