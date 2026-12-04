"use client";

import {useRef,useState} from 'react';
import {CaseReplacementIntentActions,CaseReplacementIntentConfirmation,type CaseReplacementIntentReview,
  type ReplacementIntentDecision} from '@/vendor/zenith-ui/Cases/CaseReplacementReview';
import type {CasesScope} from '@/vendor/zenith-ui/Cases/CasesTypes';
import {sameCasesScope} from '@/vendor/zenith-ui/Cases/CaseGraphTypes';

type Original=CaseReplacementIntentReview['original'];
type Selection={scope:CasesScope;caseId:string;intentId:string;intentVersion:number;action:ReplacementIntentDecision};
type Review={reviewId:string;state:'prepared'|'declined'|'applying'|'unknown'|'complete';expiresAt:number;
  reason?:string;oldRunVersion?:number|null;selection:Selection;original:Original;intent?:{id:string;version:number;state:string}};
export type ReplacementDispositionModel={intentId:string;intentVersion:number;actions:ReplacementIntentDecision[];review:Review|null};
type Action={operation:'prepare-disposition';reason:string}|{operation:'apply-disposition'|'decline-disposition';reviewId:string}
  |{operation:'recover-disposition';original:Original};

export function ReplacementDispositionPanel({model,scope,caseId,onRefresh}:{model:ReplacementDispositionModel;
  scope:CasesScope;caseId:string;onRefresh:()=>void}){
  const [draft,setDraft]=useState<Selection|null>(null),[reason,setReason]=useState('');
  const [reply,setReply]=useState<Review|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const inProgress=useRef(false);
  const displayed=reply?.selection.intentId===model.intentId&&reply.selection.intentVersion>=model.intentVersion?reply:model.review;
  const pending=displayed?.state==='applying'||displayed?.state==='unknown'?displayed:null;
  const prepared=displayed?.state==='prepared'&&displayed.selection.intentId===model.intentId
    &&displayed.selection.intentVersion===model.intentVersion&&displayed.expiresAt>Date.now()?displayed:null;
  const active=prepared?.selection??(draft?.intentId===model.intentId&&draft.intentVersion===model.intentVersion
    &&model.actions.includes(draft.action)?draft:null);

  async function submit(selection:Selection,action:Action){
    if(inProgress.current||selection.caseId!==caseId||!sameCasesScope(selection.scope,scope))return;
    inProgress.current=true;setBusy(true);setMessage('');
    try{
      const response=await fetch('/api/cases/replacement',{method:'POST',cache:'no-store',
        headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(22000),
        body:JSON.stringify({...action,source:scope.sourceKey,caseId,intentId:selection.intentId,
          intentVersion:selection.intentVersion,decision:selection.action})});
      const value:Review=await response.json();
      if(!response.ok||value.selection?.caseId!==caseId||!sameCasesScope(value.selection.scope,scope)
        ||value.selection.intentId!==selection.intentId||value.selection.intentVersion!==selection.intentVersion
        ||value.selection.action!==selection.action)throw Error('replacement_review_unavailable');
      setReply(value);
      if(value.state==='complete'||value.state==='declined'){setDraft(null);setReason('');}
      if(value.state!=='prepared')onRefresh();
    }catch{
      setMessage('The replacement decision could not be confirmed. Refresh to check its current status.');
      onRefresh();
    }finally{inProgress.current=false;setBusy(false);}
  }

  return <>
    {!pending&&!active&&model.actions.length>0&&<CaseReplacementIntentActions actions={model.actions} busy={busy} onReview={action=>{
      setMessage('');setReason('');setDraft({scope,caseId,intentId:model.intentId,intentVersion:model.intentVersion,action});
    }}/>}
    {!pending&&active&&<CaseReplacementIntentConfirmation action={active.action} intentId={active.intentId}
      intentVersion={active.intentVersion} reason={reason} busy={busy} onReasonChange={setReason}
      review={prepared?{...prepared,...prepared.selection,reason:prepared.reason??''}:null}
      onPrepare={()=>void submit(active,{operation:'prepare-disposition',reason})}
      onApply={()=>{if(prepared)void submit(active,{operation:'apply-disposition',reviewId:prepared.reviewId});}}
      onDiscard={()=>{if(prepared)void submit(active,{operation:'decline-disposition',reviewId:prepared.reviewId});else{setDraft(null);setReason('');}}}/>}
    {pending&&<div aria-label="Recover original replacement decision">
      <p role="status">The original replacement decision has an unknown outcome.</p>
      <p><code>{pending.original.requestId}</code> · <code>{pending.original.commandDigest}</code></p>
      <button type="button" disabled={busy} onClick={()=>void submit(pending.selection,{operation:'recover-disposition',original:pending.original})}>
        Recover original decision
      </button>
    </div>}
    {displayed?.state==='complete'&&<p role="status">{displayed.selection.action==='abandon'
      ?'Service recorded the abandonment.':'Service recorded the reauthorization.'}</p>}
    {message&&<p role="alert">{message}</p>}
  </>;
}
