export type ReadingTab={id:string;title:string};
export function openReadingTab(tabs:ReadingTab[],tab:ReadingTab):ReadingTab[]{
 return tabs.some(t=>t.id===tab.id)?tabs.map(t=>t.id===tab.id?tab:t):[...tabs,tab];
}
export function closeReadingTab(tabs:ReadingTab[],active:string,id:string){
 const index=tabs.findIndex(t=>t.id===id);const next=tabs.filter(t=>t.id!==id);
 return {tabs:next,active:active!==id?active:(next[Math.min(index,next.length-1)]?.id??'')};
}
