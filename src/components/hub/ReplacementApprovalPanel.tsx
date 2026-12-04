"use client";

import {useRef,useState} from 'react';
import {CaseReplacementReview,type ReplacementDisposition} from '@/vendor/zenith-ui/Cases/CaseReplacementReview';
import {CaseReleaseConfirmation,type CasePreparedRelease} from '@/vendor/zenith-ui/Cases/CaseInitialReleaseReview';
import type {CasesScope} from '@/vendor/zenith-ui/Cases/CasesTypes';

type Original=CasePreparedRelease['original'];
type Review=CasePreparedRelease&{state:string;disposition?:ReplacementDisposition;carryTargets?:string[];replacement?:{intentId:string}};
type CarryOption={target:string;step:string;output:string;receipt:string};
export type ReplacementApproval={releaseId?:string;planId?:string;runId?:string|null;dispositions?:ReplacementDisposition[];
  carryOptions?:CarryOption[];review?:Review|null};
type Action={operation:'prepare';reason:string;disposition:ReplacementDisposition;carryTargets:string[]}
  |{operation:'apply'|'decline';reviewId:string}|{operation:'recover';original:Original};

export function ReplacementApprovalPanel({model,scope,caseId,encodedRef,onRefresh}:{model:ReplacementApproval;scope:CasesScope;
  caseId:string;encodedRef:string;onRefresh:()=>void}){
  const [disposition,setDisposition]=useState<ReplacementDisposition|undefined>(),[reason,setReason]=useState('');
  const [carryTargets,setCarryTargets]=useState<string[]>([]);
  const [showForm,setShowForm]=useState(false),[reply,setReply]=useState<Review|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const inProgress=useRef(false);
  const review=reply??model.review;
  const prepared=review?.state==='prepared'&&review.expiresAt>Date.now()?review:null;
  const unknown=review&&['applying','unknown'].includes(review.state);
  const complete=review?.state==='complete';
  const options=model.dispositions??[];
  const reviewing=!unknown&&!complete&&(prepared||showForm&&disposition);

  async function submit(action:Action){
    if(inProgress.current)return;
    inProgress.current=true;
    setBusy(true);
    setMessage('');
    try{
      const response=await fetch('/api/cases/replacement',{method:'POST',cache:'no-store',
        headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(22000),
        body:JSON.stringify({...action,source:scope.sourceKey,caseId,proposal:encodedRef})});
      const value=await response.json();
      if(!response.ok)throw Error(typeof value?.error==='string'?value.error:'release_result_unavailable');
      setReply(value);
      if(value.state==='declined')setShowForm(false);
      if(value.state==='complete'||value.state==='unknown')onRefresh();
    }catch(error){
      if(error instanceof Error&&error.message==='release_review_expired')setReply(null);
      setMessage('The replacement action could not be confirmed. Refresh to check the original decision.');
      onRefresh();
    }finally{inProgress.current=false;setBusy(false);}
  }

  return <>
    {model.releaseId&&model.planId&&<CaseReplacementReview scope={scope} caseId={caseId}
      model={{scope,caseId,oldReleaseId:model.releaseId,oldPlanId:model.planId,oldRunId:model.runId??null,
        intent:null,dispositions:options}} selected={prepared?.disposition??disposition}
      onSelect={prepared||busy||unknown||complete?undefined:value=>{setDisposition(value);if(value==='retire_unadmitted')setCarryTargets([]);}}
      onReview={prepared||busy||unknown||complete?undefined:()=>setShowForm(true)}/>}
    {reviewing&&(prepared?.disposition??disposition)!=='retire_unadmitted'&&Boolean(model.carryOptions?.length)&&<fieldset disabled={busy||!!prepared}>
      <legend>Outputs to carry forward</legend>
      {model.carryOptions?.map(option=><label key={option.target}>
        <input type="checkbox" checked={(prepared?.carryTargets??carryTargets).includes(option.target)} onChange={event=>{
          const selected=event.target.checked;
          setCarryTargets(prior=>selected?[...prior,option.target]:prior.filter(value=>value!==option.target));
        }}/>{option.step} / {option.output} → {option.target} · receipt {option.receipt}
      </label>)}
    </fieldset>}
    {reviewing&&<CaseReleaseConfirmation replacement prepared={prepared} reason={reason}
      busy={busy} onReasonChange={setReason}
      onPrepare={()=>{if(disposition)void submit({operation:'prepare',reason,disposition,carryTargets});}}
      onApply={()=>{if(prepared)void submit({operation:'apply',reviewId:prepared.reviewId});}}
      onDecline={()=>{if(prepared)void submit({operation:'decline',reviewId:prepared.reviewId});}}/>}
    {unknown&&<div aria-label="Recover original replacement result"><p role="status">The original replacement outcome is unknown.</p>
      <p><code>{review.original.requestId}</code> · <code>{review.original.commandDigest}</code></p>
      <button type="button" disabled={busy} onClick={()=>void submit({operation:'recover',original:review.original})}>Recover original replacement result</button></div>}
    {complete&&<p role="status">Replacement decision recorded. Intent {review.replacement?.intentId}.</p>}
    {message&&<p role="alert">{message}</p>}
  </>;
}
