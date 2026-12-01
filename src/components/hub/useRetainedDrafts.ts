"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {browserEncryptedDrafts} from '@/lib/hub/encrypted-drafts.mjs';
const emptyDrafts:Record<string,string>={};
/** Merge restored text under newer edits; controller sessions never share drafts. */
export function useRetainedDrafts(scope:string){
 const [entry,setEntry]=useState<{scope:string;value:Record<string,string>}>({scope:'',value:{}}),[ready,setReady]=useState(''),[persisted,setPersisted]=useState(false);
 const currentScope=useRef(scope);currentScope.current=scope;
 const drafts=entry.scope===scope?entry.value:emptyDrafts;
 const setDrafts=useCallback((update:Record<string,string>|((prior:Record<string,string>)=>Record<string,string>))=>{if(currentScope.current!==scope)return;setPersisted(false);setEntry(old=>{const prior=old.scope===scope?old.value:{};return {scope,value:typeof update==='function'?update(prior):update};});},[scope]);
 useEffect(()=>{let active=true;setReady('');setPersisted(false);if(!scope)return;
  try{void browserEncryptedDrafts().read(scope).then(saved=>{if(active){setEntry(old=>({scope,value:{...saved,...(old.scope===scope?old.value:{})}}));setReady(scope);}}).catch(()=>{if(active)setReady('');});}catch{setReady('');}
  return()=>{active=false;};
 },[scope]);
 useEffect(()=>{let active=true;setPersisted(false);if(!scope||ready!==scope)return;try{void browserEncryptedDrafts().write(scope,drafts).then(()=>{if(active&&currentScope.current===scope)setPersisted(true);}).catch(()=>{});}catch{/* Memory drafts and the unload warning remain when storage is unavailable. */}return()=>{active=false;};},[scope,ready,drafts]);
 return [drafts,setDrafts,persisted] as const;
}
