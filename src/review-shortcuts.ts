type Key={key:string;repeat:boolean;isComposing:boolean;ctrlKey:boolean;altKey:boolean;metaKey:boolean;shiftKey:boolean};
type ReviewState={verdict?:string;accepted:boolean;hints:number;revealed?:number;busy:boolean};
export function reviewReturnAction(event:Key,state:ReviewState,interactive:boolean){
 if(event.key!=='Enter'||event.repeat||event.isComposing||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey||interactive||state.busy||!state.verdict)return null;
 return {rating:3,remembered:state.accepted&&state.verdict==='exact'&&state.hints===0&&!state.revealed};
}
