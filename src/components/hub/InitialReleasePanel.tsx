"use client";

import {useRef,useState} from 'react';
import {CaseInitialReleaseReview,CaseReleaseConfirmation,type CaseInitialReleaseModel,type CasePreparedRelease} from '@/vendor/zenith-ui/Cases/CaseInitialReleaseReview';
import type {CasesScope} from '@/vendor/zenith-ui/Cases/CasesTypes';
import {ReplacementApprovalPanel,type ReplacementApproval} from './ReplacementApprovalPanel';

type Original=CasePreparedRelease['original'];
type Current={caseVersion:number;requestId:string;requestVersion:number;selectedPlanId:string|null};
type Journal=CasePreparedRelease&{state:string;release?:{planId:string;releaseId:string}};
export type InitialReleaseView=CaseInitialReleaseModel&{current?:Current;review?:Journal|null;replacement?:ReplacementApproval};
type Action={operation:'prepare';reason:string}|{operation:'apply'|'decline';reviewId:string}|{operation:'recover';original:Original};

export function InitialReleasePanel({model,scope,caseId,encodedRef,onRefresh}:{model:InitialReleaseView;scope:CasesScope;
  caseId:string;encodedRef:string;onRefresh:()=>void}){
  const [showForm,setShowForm]=useState(false),[reason,setReason]=useState(''),[busy,setBusy]=useState(false);
  const [reply,setReply]=useState<Journal|null>(null),[message,setMessage]=useState('');
  const inProgress=useRef(false);
  const review=reply??model.review;
  const prepared=review?.state==='prepared'&&review.expiresAt>Date.now()?review:null;
  const action=reply&&['applying','unknown'].includes(reply.state)?{state:'outcome-unknown' as const,original:reply.original}:model.action;

  async function submit(action:Action){
    if(inProgress.current)return;
    inProgress.current=true;
    setBusy(true);
    setMessage('');
    try{
      const response=await fetch('/api/cases/initial-release',{method:'POST',cache:'no-store',
        headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(22000),
        body:JSON.stringify({...action,source:scope.sourceKey,caseId,proposal:encodedRef})});
      const value=await response.json();
      if(!response.ok){
        if(value?.error==='release_review_expired')setReply(null);
        throw Error(typeof value?.error==='string'?value.error:'release_result_unavailable');
      }
      setReply(value);
      if(value.state==='declined')setShowForm(false);
      if(value.state==='complete'||value.state==='unknown')onRefresh();
    }catch(error){
      const code=error instanceof Error?error.message:'';
      setMessage(code==='release_review_expired'?'This review expired. Prepare a new review.':
        code==='release_result_unavailable'?'The original release result is unavailable. Refresh to check its status.':
        'The release action could not be confirmed. Refresh the proposal before continuing.');
      onRefresh();
    }finally{
      inProgress.current=false;
      setBusy(false);
    }
  }

  const complete=review?.state==='complete';
  const confirm=!complete&&action.state==='reviewable'&&(showForm||prepared!==null);
  return <>
    <CaseInitialReleaseReview model={{...model,action:complete?{state:'inspect-only'}:action}} expectedScope={scope} caseId={caseId}
      current={model.current??null} busy={busy} onReviewRelease={confirm||complete?undefined:()=>setShowForm(true)}
      onRecoverResult={original=>void submit({operation:'recover',original:original.original})}/>
    {confirm&&<CaseReleaseConfirmation prepared={prepared} reason={reason} busy={busy} onReasonChange={setReason}
      onPrepare={()=>void submit({operation:'prepare',reason})}
      onApply={()=>{if(prepared)void submit({operation:'apply',reviewId:prepared.reviewId});}}
      onDecline={()=>{if(prepared)void submit({operation:'decline',reviewId:prepared.reviewId});}}/>}
    {complete&&<p role="status">Initial release recorded. Plan {review.release?.planId}.</p>}
    {message&&<p role="alert">{message}</p>}
    {model.replacement&&<ReplacementApprovalPanel model={model.replacement} scope={scope} caseId={caseId} encodedRef={encodedRef} onRefresh={onRefresh}/>}
  </>;
}
