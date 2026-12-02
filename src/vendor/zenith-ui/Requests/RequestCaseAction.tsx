"use client";
import {useState} from "react";
import type {InboxAction,RequestRow} from "./RequestsTypes.ts";

/** A Case is an explicit obligation; no workflow or execution is inferred. */
export function RequestCaseAction({row,busy,onAction}:{row:RequestRow;busy:boolean;onAction:(action:InboxAction)=>void}) {
 const [qualification,setQualification]=useState("");
 const [acceptance,setAcceptance]=useState("");
 const [obligation,setObligation]=useState("");
 const action=row.caseAction,status=row.status;
 if(action?.state==="complete")return <section aria-label="Linked Case" className="zn-requests__case"><h3>Case created</h3><p>{action.obligation}</p><p>The retained receipt records an open Case without a process plan. This is its creation receipt, not a live Case status check.</p><details><summary>Case reference</summary><dl><dt>Service Case</dt><dd>{action.caseId}</dd><dt>Stored object</dt><dd>{action.objectVersion?.objectId} · Revision {action.objectVersion?.objectRevision}</dd></dl></details></section>;
 if(action)return <section aria-label="Case conversion needs review" className="zn-requests__case"><h3>Check original conversion</h3><p>{action.completedSteps} of {action.totalSteps} command receipts retained. Its outcome must be reconciled using the original command IDs.</p><button type="button" disabled={busy} onClick={()=>onAction({operation:"review-case-retry",id:row.id})}>Review original conversion</button></section>;
 if(!row.inboxId||!status||status.case_id||!["intake","qualified","accepted"].includes(status.request_state))return null;
 const qualify=status.request_state==="intake",accept=["intake","qualified"].includes(status.request_state);
 return <details className="zn-requests__case"><summary>Create a Case</summary><form onSubmit={event=>{event.preventDefault();onAction({operation:"review-case",id:row.id,qualification:qualify?qualification:"Already qualified in Service",acceptance:accept?acceptance:"Already accepted in Service",obligation});}}>
  <p>Review and accept the request as an obligation. No SOP, Runtime or Frank is required.</p>
  {qualify&&<label>Why this request is suitable<textarea value={qualification} onChange={e=>setQualification(e.target.value)} required maxLength={4096} disabled={busy}/></label>}
  {accept&&<label>Acceptance decision<textarea value={acceptance} onChange={e=>setAcceptance(e.target.value)} required maxLength={4096} disabled={busy}/></label>}
  <label>Case obligation<textarea value={obligation} onChange={e=>setObligation(e.target.value)} required maxLength={4096} disabled={busy}/></label>
  <button type="submit" disabled={busy||!obligation.trim()||qualify&&!qualification.trim()||accept&&!acceptance.trim()}>Review Case creation</button>
 </form></details>;
}
