"use client";
import "./ProcessExample.css";
import {ResourceCanvas} from "../YourHub/YourHub.tsx";
export type Action = {id:string; caseId:string; stage:string; runId?:string; error?:string;
  timeline:{stage:string; at:number}[]; closure?:{caseState:string;resolution:string}; closeReview?:{receiptId:string;resolution:string;expires:number};
  result?:{output:{text:string}; receiptId:string; actorId:string; handoffId:string; projection:string}};
export type Workspace = {installed:boolean; actions:Action[]; software?:{root:string;fingerprint:string;components:Record<string,{version:string;sha256:string}>}; installationError?:string};
export type Review = {id:string;destination:string;bytes:number} & (
  {reuse:true;software:NonNullable<Workspace["software"]>} |
  {reuse?:false;source:string;offline:boolean;bundleSha256:string;components:Record<string,{version:string;source_commit:string}>}
);

export function ProcessExample({state,plan,busy,verified,error,act,onCancel}:{state?:Workspace;plan?:Review;busy:boolean;verified:string;error:string;act:(op:string,key?:string)=>void;onCancel:()=>void}) {
  const current = state?.actions[0];
  return <ResourceCanvas paused><main id="hub-main" className="zn-process-example">
    <a href="/settings">← Settings</a>
    <h1>Local requests</h1>
    <p>Service Management creates a Case, Process Runtime starts its run, and Frank uppercases “hello hub”. The example uses private databases and development authority on this Mac.</p>
    {state?.software && <section><h2>Reused software</h2><p><code>{state.software.root}</code></p><p>Service Management, Process Runtime and Frank use this existing software copy with private test databases. No additional software installation is created. Other running services are unchanged.</p>{state.installationError && <p role="alert">{state.installationError}</p>}</section>}
    {error && <p role="alert">{error}</p>}
    {!state && !error && <p role="status">Reading the example workspace…</p>}
    {state && !state.installed && !plan && <button disabled={busy} onClick={()=>act('review')}>Review setup</button>}
    {plan && !state?.installed && <section><h2>Review local installation</h2>
      {plan.reuse ? <><p>Reuse the verified existing installation. Download: 0 bytes. No pip, virtual environment or software copy will be created.</p><p><code>{plan.software?.root}</code></p><ul>{Object.entries(plan.software?.components||{}).map(([name,v])=><li key={name}>{name} {v.version} · SHA-256 <code>{v.sha256}</code></li>)}</ul><p>Starts temporary loopback services using private development databases at the destination below. The production Runtime and Devgraph are untouched.</p></> : <>
      <ul>{Object.entries(plan.components).map(([k,v])=><li key={k}>{k} {v.version} · <code>{v.source_commit.slice(0,12)}</code></li>)}</ul>
      <p>{plan.offline?'Offline bundle':'Download'} · {plan.source}</p>
      <p>Archive size {plan.bytes.toLocaleString()} bytes. Bundle SHA-256 <code>{plan.bundleSha256}</code></p>
      </>}<p>Destination <code>{plan.destination}</code></p>
      <button disabled={busy} onClick={()=>act('apply',plan.id)}>Apply</button>{' '}
      <button disabled={busy} onClick={()=>onCancel()}>Cancel</button>
    </section>}
    {busy && <p role="status">{plan ? 'Preparing the reviewed example…' : 'Waiting for the local operation…'}</p>}
    {current && <button disabled={busy} onClick={()=>act(current.result?'new':'run',current.id)}>
      {current.result?'Run new example':current.stage==='Ready'?'Run example':'Retry example'}</button>}
    {state?.actions.map(a=><section key={a.id}><h2>{a.stage}</h2><p>Action <code>{a.id}</code></p>
      {a.error && <p role="alert">{a.error}</p>}
      {a.runId && <p>Case <code>{a.caseId}</code> · Run <code>{a.runId}</code></p>}
      {a.closure && <p role="status">Case closed · {a.closure.resolution}</p>}
      {a.result && <><p>Frank actor <code>{a.result.actorId}</code> · Service projection at completion {a.result.projection}</p>
        <p>Committed output <output>{JSON.stringify(a.result.output)}</output></p>
        <p>Handoff <code>{a.result.handoffId}</code> · Runtime receipt <code>{a.result.receiptId}</code></p>
        <button disabled={busy} onClick={()=>act('verify',a.id)}>Verify receipt</button>
        {!a.closure && <button disabled={busy} onClick={()=>act("review-close",a.id)}>Review Case closure</button>}
        {a.closeReview && !a.closure && <section aria-label="Review Case closure"><h3>Review Case closure</h3><p>Committed output: {JSON.stringify(a.result.output)}</p><p>Verified receipt: <code>{a.closeReview.receiptId}</code></p><p>{a.closeReview.resolution}</p><p>Review expires {new Date(a.closeReview.expires*1000).toLocaleTimeString()}.</p><button disabled={busy} onClick={()=>act("close",a.id)}>Close Case</button></section>}
        {verified===a.result.receiptId && <p role="status">Receipt verified. <a href="/settings/history">Monitoring history</a></p>}</>}
      {!!a.timeline.length && <details><summary>Step history</summary><ol>{a.timeline.map((v,i)=><li key={i}>{new Date(v.at*1000).toLocaleTimeString()} · {v.stage}</li>)}</ol></details>}
    </section>)}
  </main></ResourceCanvas>;
}
