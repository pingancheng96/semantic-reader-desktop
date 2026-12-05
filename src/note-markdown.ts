import {Marked} from 'marked';
function escape(text:string){return text.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));}
export function safeNoteLink(value:string):string|null{
 try{const url=new URL(value);if(value.length>4096||url.username||url.password||!['http:','https:','mailto:'].includes(url.protocol))return null;if(url.protocol==='mailto:'?!url.pathname:!url.hostname)return null;return url.href;}catch{return null;}
}
export function renderNoteMarkdown(text:string,images:Record<string,string>={}){
const parser=new Marked({gfm:true,breaks:true,renderer:{
 html({text}){return escape(text);},
 link({href,title,tokens}){const label=this.parser.parseInline(tokens);const url=safeNoteLink(href);return url?`<a href="${escape(url)}"${title?` title="${escape(title)}"`:''} rel="noopener noreferrer">${label}</a>`:label;},
 image({href,text,title}){let url:string|null=null;if(/^note-image:[0-9a-f-]{36}$/.test(href))url=images[href.slice(11)]||null;else{const safe=safeNoteLink(href);if(safe&&/^https?:/.test(safe))url=safe;}return url?`<img src="${escape(url)}" alt="${escape(text)}"${title?` title="${escape(title)}"`:''} loading="lazy" decoding="async" referrerpolicy="no-referrer">`:`<span class="muted">${escape('图片：'+text+'（未加载）')}</span>`;}
}});
try{return parser.parse(text,{async:false});}catch{return '<p>'+escape(text).replace(/\n/g,'<br>')+'</p>';}}
