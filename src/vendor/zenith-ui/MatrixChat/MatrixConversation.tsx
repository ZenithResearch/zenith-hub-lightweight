"use client";
import {SubmittedMessage} from "../Requests/RequestSections.tsx";
import {RequestCard,type RequestCardModel} from "../Requests/RequestCard.tsx";
import type {HubNavigate} from "../MainHub/HubNavigation.tsx";
import {useEffect,useRef} from "react";
export type MatrixConversationMessage={id:string;sender:string;mine:boolean;at:number;body:string;kind:"text"|"encrypted"|"notice";requestCard?:RequestCardModel};
export type MatrixConversationModel={accountKey:string;room:{id:string;name:string;topic:string;encrypted:boolean};state:"loading"|"ready"|"unavailable";messages:MatrixConversationMessage[];unavailableHistoryCount?:number;canSend:boolean;notice:string;error:string;sendState:"idle"|"sending"|"uncertain"};
export function MatrixConversation({model,draft,onDraftChange,onSend,onRetry,onRefresh,onBack,showComposer=true,onClearUnavailableHistory,onNavigate}:{onNavigate?:HubNavigate;onClearUnavailableHistory?:()=>void;showComposer?:boolean;model:MatrixConversationModel;draft:string;onDraftChange?:(text:string)=>void;onSend?:()=>void;onRetry?:()=>void;onRefresh?:()=>void;onBack:()=>void}){
 const timeline=useRef<HTMLDivElement>(null),atEnd=useRef(true);
 const signature=model.messages.map(m=>m.id+":"+m.body).join("|");
 useEffect(()=>{if(atEnd.current&&timeline.current)timeline.current.scrollTop=timeline.current.scrollHeight;},[signature]);
 return <div className="zn-matrix-conversation">
  <div className="zn-matrix-conversation__toolbar"><button type="button" onClick={onBack} aria-label="Back to rooms">‹ Rooms</button><span title={model.room.topic||model.room.name}>{model.room.name}</span>{model.room.encrypted&&<small>Encrypted</small>}</div>
  {model.notice&&<div className="zn-matrix-conversation__notice" role="status"><span>{model.notice}</span>{!!model.unavailableHistoryCount&&model.canSend&&onClearUnavailableHistory&&<button type="button" onClick={onClearUnavailableHistory}>Clear unavailable history</button>}</div>}
  <div ref={timeline} className="zn-matrix-conversation__timeline" role="log" aria-label={model.room.name+" messages"} aria-live="polite" aria-relevant="additions text" onScroll={()=>{const n=timeline.current;if(n)atEnd.current=n.scrollHeight-n.scrollTop-n.clientHeight<40;}}>
   {model.state==="loading"&&!model.messages.length?<p className="zn-matrix-conversation__empty">Opening conversation…</p>:!model.messages.length?<p className="zn-matrix-conversation__empty">{model.state==="ready"?"No messages yet. Say hello.":"Messages could not be loaded. Your draft stays here."}</p>:model.messages.map(message=><article key={message.id} className={"zn-matrix-conversation__message"+(message.mine?" is-own":"")+(message.kind!=="text"?" is-notice":"")+(message.requestCard?" has-request":"")}><div><strong title={message.sender}>{message.mine?"You":message.sender.split(":")[0].replace(/^@/,"")}</strong><time dateTime={new Date(message.at).toISOString()}>{new Date(message.at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}</time></div>{message.kind==="text"&&message.requestCard?<RequestCard compact request={message.requestCard} href={"/hub/requests?request="+encodeURIComponent(message.requestCard.id)} onNavigate={onNavigate}/>:message.kind==="text"?<SubmittedMessage compact body={message.body}/>:<p>{message.body}</p>}</article>)}
  </div>
  {model.error&&<div className="zn-matrix-conversation__error" role="status"><span>{model.error}</span>{model.sendState==="uncertain"&&<button type="button" onClick={onRetry}>Retry same message</button>}</div>}
  {showComposer&&<MatrixMessageBar draft={draft} onDraftChange={onDraftChange} onSend={onSend} canSend={model.canSend} sendState={model.sendState} encrypted={model.room.encrypted}/>}

 </div>;
}

/** One composer stays mounted while switching between the directory and a conversation. */
export function MatrixMessageBar({draft,onDraftChange,onSend,canSend=false,sendState="idle",encrypted=false,rooms,roomId,showRoomPicker=false,onRoomChange}:{draft:string;onDraftChange?:(text:string)=>void;onSend?:()=>void;canSend?:boolean;sendState?:"idle"|"sending"|"uncertain";encrypted?:boolean;rooms?:{id:string;name:string}[];roomId?:string|null;showRoomPicker?:boolean;onRoomChange?:(id:string|null)=>void}){
 const locked=sendState!=="idle",ready=canSend&&!!draft.trim()&&!locked&&!!onSend;
 return <form className="zn-matrix-conversation__composer" aria-label="Matrix message bar" onSubmit={event=>{event.preventDefault();if(ready)onSend?.();}}>

  <textarea aria-label="Message this Matrix room" placeholder="Type a message…" value={draft} maxLength={4000} rows={2} disabled={locked} onChange={event=>onDraftChange?.(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();if(ready)onSend?.();}}}/>
  <div><span>{sendState==="sending"?"Sending…":sendState==="uncertain"?"Check the previous message before sending again":rooms&&!roomId?"":!canSend?"Checking conversation before sending…":encrypted?"Encrypted conversation":"Enter to send · Shift+Enter for a new line"}</span><span className="zn-matrix-conversation__send-controls">{rooms&&showRoomPicker&&<select className="zn-matrix-conversation__room-picker" aria-label="Message room" title="Choose a room" disabled={!onRoomChange||!rooms.length} value={roomId||""} onChange={event=>onRoomChange?.(event.target.value||null)}><option value="">Room…</option>{rooms.map(room=><option key={room.id} value={room.id}>{room.name}</option>)}</select>}<button type="submit" disabled={!ready}>Send</button></span></div>
 </form>;
}
