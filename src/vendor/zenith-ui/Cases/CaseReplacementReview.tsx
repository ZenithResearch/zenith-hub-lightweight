"use client";

import type {CasesScope} from "./CasesTypes.ts";
import {sameCasesScope} from "./CaseGraphTypes.ts";
import "./CaseInitialReleaseReview.css";

export type ReplacementDisposition = "after_terminal"|"cancel_then_replace"|"retire_unadmitted";
export type ReplacementIntentDecision = "reauthorize"|"abandon";
export type CaseReplacementIntentReview = {
  action:ReplacementIntentDecision;intentId:string;intentVersion:number;reason:string;expiresAt:number;
  oldRunVersion?:number|null;
  original:{requestId:string;commandDigest:string};
};
export type CaseReplacementModel = {
  scope:CasesScope;caseId:string;oldReleaseId:string;oldPlanId:string;oldRunId:string|null;
  intent:null|{id:string;state:string;disposition:ReplacementDisposition;uncertain:boolean;
    retirement:null|"retired"|"admitted";settlement:null|{complete:boolean;settled:boolean;effects:number}};
  dispositions:ReplacementDisposition[];
};

const dispositions:Record<ReplacementDisposition,string> = {
  after_terminal:"Wait for the previous run and its effects to settle",
  cancel_then_replace:"Cancel the previous run, then wait for its effects to settle",
  retire_unadmitted:"Retire the previous handoff if Runtime has not admitted it",
};
const intentStates:Record<string,string> = {
  prepared:"Replacement approved", retirement_pending:"Waiting for retirement", retirement_uncertain:"Retirement outcome unknown",
  needs_disposition:"Previous run requires a new disposition", cancellation_pending:"Waiting for cancellation",
  cancellation_conflict:"Run version changed during cancellation", cancellation_uncertain:"Cancellation outcome unknown",
  waiting_terminal:"Waiting for the previous run to stop", blocked_effects:"Previous effects remain unresolved",
  blocked_carry:"Carried output could not be verified", settled:"Settlement verified", retired:"Previous handoff retired",
  released:"Replacement released", expired:"Replacement approval expired", invalidated:"Replacement approval invalidated",
};

export function CaseReplacementReview({model,scope,caseId,selected,onSelect,onReview}: {
  model:CaseReplacementModel;scope:CasesScope;caseId:string;selected?:ReplacementDisposition;
  onSelect?:(disposition:ReplacementDisposition)=>void;onReview?:()=>void;
}) {
  if(model.caseId!==caseId||!sameCasesScope(model.scope,scope))return null;
  const {intent,oldReleaseId,oldPlanId,oldRunId}=model;
  const options=model.dispositions.filter(option=>Object.hasOwn(dispositions,option));
  const mayReview=selected!==undefined&&options.includes(selected)&&!intent?.uncertain;
  return <section className="zn-case-release zn-casecontent" aria-label="Replacement review">
    <h3>Replacement review</h3>
    <dl className="zn-case-release__facts">
      <dt>Previous release</dt><dd>{oldReleaseId}</dd>
      <dt>Previous plan</dt><dd>{oldPlanId}</dd>
      <dt>Previous run</dt><dd>{oldRunId??'No admitted run observed'}</dd>
      {intent&&<>
        <dt>Replacement intent</dt><dd>{intent.id}</dd>
        <dt>Disposition</dt><dd>{dispositions[intent.disposition]}</dd>
        <dt>Status</dt><dd>{intentStates[intent.state]??'Waiting for an owner observation'}</dd>
        <dt>Effect settlement</dt><dd>{intent.settlement?.complete&&intent.settlement.settled?'Verified':
          intent.retirement==='retired'?'Handoff retired before admission':'Pending verification'}</dd>
      </>}
    </dl>
    {intent?.uncertain&&<p role="status">Recover the original replacement result before making another decision.</p>}
    {options.length>0&&onSelect&&onReview&&<>
      <label>Disposition for the previous run<select value={selected??''} onChange={event=>{
        const value=event.target.value as ReplacementDisposition;
        if(options.includes(value))onSelect(value);
      }}>
        <option value="">Select a disposition</option>
        {options.map(option=><option key={option} value={option}>{dispositions[option]}</option>)}
      </select></label>
      <div className="zn-case-release__actions"><button type="button" disabled={!mayReview} onClick={()=>{if(mayReview)onReview();}}>Review replacement</button></div>
    </>}
  </section>;
}

const decisions:Record<ReplacementIntentDecision,{review:string;apply:string;reason:string}> = {
  reauthorize:{review:"Review reauthorization",apply:"Apply reauthorization",reason:"Reason for reauthorization"},
  abandon:{review:"Review abandonment",apply:"Abandon replacement intent",reason:"Reason for abandonment"},
};

export function CaseReplacementIntentActions({actions,busy,onReview}:{
  actions:ReplacementIntentDecision[];busy:boolean;onReview:(action:ReplacementIntentDecision)=>void;
}) {
  return <div className="zn-case-release__actions">
    {actions.filter(action=>Object.hasOwn(decisions,action)).map(action=><button key={action} type="button"
      disabled={busy} onClick={()=>onReview(action)}>{decisions[action].review}</button>)}
  </div>;
}

export function CaseReplacementIntentConfirmation({action,intentId,intentVersion,review,reason,busy,onReasonChange,
  onPrepare,onApply,onDiscard}:{
  action:ReplacementIntentDecision;intentId:string;intentVersion:number;review:CaseReplacementIntentReview|null;
  reason:string;busy:boolean;onReasonChange:(value:string)=>void;onPrepare:()=>void;onApply:()=>void;onDiscard:()=>void;
}) {
  const labels=decisions[action];
  if(!labels||review&&(review.action!==action||review.intentId!==intentId||review.intentVersion!==intentVersion))return null;
  return <section className="zn-case-release zn-casecontent" aria-label={labels.review} aria-busy={busy}>
    <h3>{labels.review}</h3>
    <dl className="zn-case-release__facts">
      <dt>Replacement intent</dt><dd>{intentId} · version {intentVersion}</dd>
      {review&&<>
        {action==="reauthorize"&&<>
          <dt>Previous run version</dt><dd>{review.oldRunVersion??"No admitted run observed"}</dd>
        </>}
        <dt>Review expires</dt><dd><time dateTime={new Date(review.expiresAt).toISOString()}>{new Date(review.expiresAt).toLocaleString()}</time></dd>
        <dt>Original command</dt><dd><code>{review.original.requestId}</code></dd>
        <dt>Command digest</dt><dd><code>{review.original.commandDigest}</code></dd>
      </>}
    </dl>
    {review?<p>{review.reason}</p>:<label>{labels.reason}
      <textarea rows={3} maxLength={4096} value={reason} disabled={busy} onChange={event=>onReasonChange(event.target.value)}/>
    </label>}
    <div className="zn-case-release__actions">
      {review?<button type="button" disabled={busy} onClick={onApply}>{labels.apply}</button>:
        <button type="button" disabled={busy||!reason.trim()} onClick={onPrepare}>Prepare review</button>}
      <button type="button" disabled={busy} onClick={onDiscard}>Discard local review</button>
    </div>
  </section>;
}
