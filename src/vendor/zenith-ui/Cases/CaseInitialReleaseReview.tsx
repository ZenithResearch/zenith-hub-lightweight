"use client";

import type {CasesScope} from "./CasesTypes.ts";
import {isCaseGraphEvidenceRef,sameCasesScope} from "./CaseGraphTypes.ts";
import type {CaseGraphEvidenceRef} from "./CaseGraphTypes.ts";
import {CasePlanDocument} from "./CasePlanContent.tsx";
import {isCasePlanJsonValue,isHandlingPlanContent} from "./CasePlanContentTypes.ts";
import type {CasePlanJsonValue} from "./CasePlanContentTypes.ts";
import "./CaseInitialReleaseReview.css";

type Proposal = {reference:CaseGraphEvidenceRef;content:CasePlanJsonValue};
type OriginalCommand = {requestId:string;commandDigest:string};
export type CasePreparedRelease = {reviewId:string;expiresAt:number;reason:string;original:OriginalCommand};
type ReleaseConfirmationProps = {
  prepared:CasePreparedRelease|null;reason:string;busy:boolean;
  replacement?:boolean;
  onReasonChange:(reason:string)=>void;onPrepare:()=>void;onApply:()=>void;onDecline:()=>void;
};

export function CaseReleaseConfirmation({prepared,reason,busy,replacement=false,onReasonChange,onPrepare,onApply,onDecline}:ReleaseConfirmationProps) {
  const label=replacement?"Confirm replacement decision":"Confirm initial release";
  return <section className="zn-case-release zn-casecontent" aria-label={label} aria-busy={busy}>
    <h3>{label}</h3>
    {prepared ? <>
      <p>{prepared.reason}</p>
      <dl className="zn-case-release__facts">
        <dt>Review expires</dt><dd><time dateTime={new Date(prepared.expiresAt).toISOString()}>{new Date(prepared.expiresAt).toLocaleString()}</time></dd>
        <dt>Original command</dt><dd><code>{prepared.original.requestId}</code></dd>
        <dt>Command digest</dt><dd><code>{prepared.original.commandDigest}</code></dd>
      </dl>
      <div className="zn-case-release__actions">
        <button type="button" disabled={busy} onClick={onApply}>{replacement?"Apply replacement decision":"Apply initial release"}</button>
        <button type="button" disabled={busy} onClick={onDecline}>Discard review</button>
      </div>
    </> : <>
      <label>{replacement?"Reason for replacement":"Reason for release"}<textarea rows={3} maxLength={4096} value={reason} disabled={busy} onChange={event=>onReasonChange(event.target.value)}/></label>
      <div className="zn-case-release__actions">
        <button type="button" disabled={busy||!reason.trim()} onClick={onPrepare}>Prepare review</button>
      </div>
    </>}
  </section>;
}
export type CaseGeneratedProposal = {
  href:string;reference:CaseGraphEvidenceRef;procedureId:string;processVersion:string;initialReleaseCandidate:boolean;
};
type CaseGeneratedProposalsProps = {
  rows:CaseGeneratedProposal[];selectedSha256?:string;busy:boolean;message?:string;
  onPrevious?:()=>void;onNext?:()=>void;
};

export function CaseGeneratedProposals({rows,selectedSha256,busy,message,onPrevious,onNext}:CaseGeneratedProposalsProps) {
  return <section className="zn-case-release zn-casecontent" aria-label="Generated proposals" aria-busy={busy}>
    <h3>Generated proposals</h3>
    {message&&<p role="status">{message}</p>}
    {busy&&rows.length===0&&<p role="status">Reading generated proposals…</p>}
    {rows.length>0&&<ul>{rows.map(row=><li key={row.href}>
      <a href={row.href} aria-current={row.reference.sha256===selectedSha256?'true':undefined}>
        {row.procedureId} · {row.processVersion}
      </a>
      <div>Proposal <code>{row.reference.sha256.slice(0,12)}</code>{row.initialReleaseCandidate&&' · Ready for release review'}</div>
    </li>)}</ul>}
    {(onPrevious||onNext)&&<div className="zn-case-release__actions">
      {onPrevious&&<button type="button" disabled={busy} onClick={onPrevious}>Previous proposals</button>}
      {onNext&&<button type="button" disabled={busy} onClick={onNext}>Next proposals</button>}
    </div>}
  </section>;
}

type Action =
  | {state:"inspect-only"}
  | {state:"reviewable";policyRef:CaseGraphEvidenceRef;reviewRefs:CaseGraphEvidenceRef[]}
  | {state:"outcome-unknown";original:OriginalCommand};

/** A presentation projection of an already verified, exact retained proposal. */
export type CaseInitialReleaseModel = {scope:CasesScope;caseId:string;proposal:Proposal;action:Action};
type ProposalSelection = {scope:CasesScope;caseId:string;proposalRef:CaseGraphEvidenceRef};
export type CaseInitialReleaseReviewIntent = ProposalSelection & {
  caseVersion:number;requestId:string;requestVersion:number;policyRef:CaseGraphEvidenceRef;reviewRefs:CaseGraphEvidenceRef[];
};
/** The host resolves and verifies the original retained command using this correlation. */
export type CaseInitialReleaseRecoveryIntent = ProposalSelection & {original:OriginalCommand};
export type CaseInitialReleaseReviewProps = {
  model:CaseInitialReleaseModel|null;
  expectedScope:CasesScope|null;
  caseId:string;
  current: {caseVersion:number;requestId:string;requestVersion:number;selectedPlanId:string|null}|null;
  busy?:boolean;
  onReviewRelease?:(intent:CaseInitialReleaseReviewIntent)=>void;
  onReviewDecline?:(intent:CaseInitialReleaseReviewIntent)=>void;
  onRecoverResult?:(intent:CaseInitialReleaseRecoveryIntent)=>void;
};

const ownerSchema = "urn:service-management:";
const objectTypes = "https://zenith-research.ca/ontology/terms/";
const id = (value:unknown):value is string=>typeof value==="string"&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
const digest = (value:unknown)=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);

function snapshot(value:CasePlanJsonValue,kind:"Case"|"Request",storeId:string) {
  if (!value||typeof value!=="object"||Array.isArray(value)||value.schema!=="service.object-ref.v1"||value.object_type!==objectTypes+kind||value.store_id!==storeId) return null;
  const {canonical_id:canonicalId,canonical_version:version}=value;
  return id(canonicalId)&&typeof version==="number"&&Number.isSafeInteger(version)&&version>0 ? {id:canonicalId,version} : null;
}

function originEvidence(proposal:Proposal,scope:CasesScope) {
  const {reference,content}=proposal;
  if (!isCaseGraphEvidenceRef(reference)||reference.storeId!==scope.storeId||reference.schema?.id!==ownerSchema+"case-handling-plan:v1"||!isCasePlanJsonValue(content)||!isHandlingPlanContent(content)) return null;
  const caseSnapshot=snapshot(content.case_ref,"Case",scope.storeId),request=snapshot(content.request_ref,"Request",scope.storeId);
  return caseSnapshot&&request ? {caseSnapshot,request} : null;
}

function Reference({label,value}:{label:string;value:CaseGraphEvidenceRef}) {
  return <details className="zn-case-release__reference">
    <summary>{label} · revision {value.objectRevision}</summary>
    <dl className="zn-case-release__facts">
      <dt>Object</dt><dd><code>{value.objectId}</code></dd>
      <dt>SHA-256</dt><dd><code>{value.sha256}</code></dd>
      <dt>Dataset epoch</dt><dd><code>{value.datasetEpoch}</code></dd>
    </dl>
  </details>;
}

/** Explicit intents only. The host owns current authority, confirmation and original-result recovery. */
export function CaseInitialReleaseReview({model,expectedScope,caseId,current,busy=false,onReviewRelease,onReviewDecline,onRecoverResult}:CaseInitialReleaseReviewProps) {
  if (!model) return null;
  const evidence=model.caseId===caseId&&sameCasesScope(model.scope,expectedScope)&&model.proposal ? originEvidence(model.proposal,model.scope) : null;
  if (!evidence||evidence.caseSnapshot.id!==caseId) return <p role="alert">Proposal evidence is unavailable for this Case and source.</p>;

  const {proposal,scope,action}=model;
  const {caseSnapshot,request}=evidence;
  const selection={scope,caseId,proposalRef:proposal.reference};
  const sameDataset=(reference:unknown):reference is CaseGraphEvidenceRef=>isCaseGraphEvidenceRef(reference)&&reference.storeId===scope.storeId&&reference.datasetEpoch===scope.datasetEpoch;
  const review=action?.state==="reviewable"&&sameDataset(proposal.reference)&&sameDataset(action.policyRef)&&action.policyRef.schema?.id===ownerSchema+"guarded-policy:v1"
    &&Array.isArray(action.reviewRefs)&&action.reviewRefs.every(ref=>sameDataset(ref)&&ref.schema?.id===ownerSchema+"handling-review:v1") ? action : null;
  const currentBasis=current&&current.caseVersion===caseSnapshot.version&&current.requestId===request.id&&current.requestVersion===request.version&&current.selectedPlanId===null;
  const reviewIntent:CaseInitialReleaseReviewIntent|null=review&&currentBasis ? {...selection,caseVersion:caseSnapshot.version,requestId:request.id,requestVersion:request.version,policyRef:review.policyRef,reviewRefs:review.reviewRefs} : null;
  const recovery=action?.state==="outcome-unknown"&&sameDataset(proposal.reference)&&id(action.original?.requestId)&&digest(action.original.commandDigest) ? action.original : null;
  return <section className="zn-case-release zn-casecontent" aria-label="Initial release review" aria-busy={busy}>
    <h3>Initial release review</h3>
    <dl className="zn-case-release__facts">
      <dt>Case snapshot</dt><dd>{caseSnapshot.id} · version {caseSnapshot.version}</dd>
      <dt>Request snapshot</dt><dd>{request.id} · version {request.version}</dd>
    </dl>
    <Reference label="Retained proposal reference" value={proposal.reference}/>
    <details className="zn-case-release__content">
      <summary>Proposal content</summary>
      <CasePlanDocument key={proposal.reference.sha256} content={proposal.content}/>
    </details>
    {review&&<>
      <Reference label="Release policy" value={review.policyRef}/>
      {review.reviewRefs.map(ref=><Reference key={JSON.stringify([ref.objectId,ref.objectRevision,ref.sha256])} label="Retained review" value={ref}/>)}
    </>}
    {reviewIntent&&(onReviewRelease||onReviewDecline)&&<div className="zn-case-release__actions">
      {onReviewRelease&&<button type="button" disabled={busy} onClick={()=>{if(!busy)onReviewRelease(reviewIntent);}}>Review initial release</button>}
      {onReviewDecline&&<button type="button" disabled={busy} onClick={()=>{if(!busy)onReviewDecline(reviewIntent);}}>Review decline</button>}
    </div>}
    {action?.state==="reviewable"&&!reviewIntent&&<p role="status">Initial release review is unavailable for this Case selection.</p>}
    {action?.state==="outcome-unknown"&&<>
      <p role="status">The original release outcome is unknown.</p>
      {recovery&&<>
        <dl className="zn-case-release__facts"><dt>Original command</dt><dd><code>{recovery.requestId}</code></dd><dt>Command digest</dt><dd><code>{recovery.commandDigest}</code></dd></dl>
        {onRecoverResult&&<button type="button" disabled={busy} onClick={()=>{if(!busy)onRecoverResult({...selection,original:recovery});}}>Recover original release result</button>}
      </>}
    </>}
  </section>;
}
