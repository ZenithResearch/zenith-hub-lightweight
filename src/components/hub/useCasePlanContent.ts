"use client";
import {useEffect,useRef,useState} from 'react';
import {casePlanContentBindingKey,createCasePlanContentAccumulator,type CasePlanContentBinding} from '@/lib/cases/content-state.mjs';
import type {CaseContentReadResult} from '@/lib/cases/handling-graph.mjs';
import type {CasePlanContentModel} from '@/vendor/zenith-ui/Cases/CasePlanContentTypes';

type ContentRead=(params:Record<string,string>,signal:AbortSignal)=>Promise<CaseContentReadResult>;
type Session={key:string;binding:CasePlanContentBinding;accumulator:ReturnType<typeof createCasePlanContentAccumulator>;controller:AbortController|null};
function failureState(error:unknown):'invalid'|'unavailable'|'forbidden'{
 const code=error&&typeof error==='object'&&'code' in error?String(error.code):'';
 if(['case_read_forbidden','case_read_access_required','case_read_wrong_origin','forbidden','access_required'].includes(code))return 'forbidden';
 if(code.startsWith('case_content_')||['case_read_scope_changed','case_source_identity_mismatch','case_read_invalid_result','cursor_stale','invalid_case_read'].includes(code))return 'invalid';
 return 'unavailable';
}
/** No prefetch or persistence: each activation admits exactly one content chunk. */
export function useCasePlanContent({binding,enabled=true,read}:{binding:CasePlanContentBinding|null;enabled?:boolean;read:ContentRead}){
 let key='';try{if(enabled&&binding)key=casePlanContentBindingKey(binding);}catch{/* Invalid retained admission never starts a read. */}
 const active=useRef<Session|null>(null),[snapshot,setSnapshot]=useState<{key:string;model:CasePlanContentModel}|null>(null);
 useEffect(()=>{
  const session=key&&binding?{key,binding:structuredClone(binding),accumulator:createCasePlanContentAccumulator(binding),controller:null} as Session:null;
  active.current=session;
  setSnapshot(session?{key,model:session.accumulator.snapshot()}:null);
  return()=>{if(session){session.controller?.abort();session.accumulator.reset();}if(active.current===session)active.current=null;};
 // Exact scope/Case/plan/full-reference equality, not object identity, controls admission.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[key]);
 function perform(cursor:string|null){
  const session=active.current;
  if(!key||!enabled||!session||session.key!==key||session.controller)return;
  const ticket=session.accumulator.begin(cursor);if(!ticket)return;
  const life=new AbortController();session.controller=life;
  setSnapshot({key,model:session.accumulator.snapshot()});
  void (async()=>{
   try{
    const value=await read({source:session.binding.scope.sourceKey,operation:'content',id:session.binding.caseId,plan:session.binding.casePlanId,...(cursor?{cursor}:{})},life.signal);
    if(life.signal.aborted||active.current!==session)return;
    session.accumulator.accept(ticket,value);
   }catch(error){
    if(life.signal.aborted||active.current!==session)return;
    session.accumulator.reject(ticket,failureState(error));
   }finally{
    if(session.controller===life)session.controller=null;
    if(!life.signal.aborted&&active.current===session)setSnapshot({key,model:session.accumulator.snapshot()});
   }
  })();
 }
 return {model:snapshot?.key===key?snapshot.model:null,onRead:()=>perform(null),onReadNextChunk:(cursor:string)=>perform(cursor)};
}
