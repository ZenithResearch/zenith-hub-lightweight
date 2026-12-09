"use client";
import {useId,useState,type ReactNode} from 'react';
import {HubNavigationLink,type HubNavigate} from '../MainHub/HubNavigation.tsx';
import './ConfigurationOverview.css';

export type ConfigurationTask='receive-requests'|'execute-work';
export type ConfigurationTaskSummary={state:'ready'|'attention'|'unknown';message:string;detail?:string};
export type ConfigurationCheck={
 id?:string;label:string;value:string;detail:string;tone:string;badge?:string;
 actionLabel?:string;actionHref?:string;
};
export type ConfigurationEntry={
 key:string;label:string;kind:string;identity:string;software:string;saved:string;health:string;
 role?:string;use?:string;openHref?:string;addBlocked?:boolean;checks:ConfigurationCheck[];inspectorChecks?:ConfigurationCheck[];
};
export type ConfigurationApp={id:string;label:string;description:string;entries:ConfigurationEntry[]};
export function ConfigurationOverview({
 apps,selectedKey,onSelect,onChoose,onRefresh,refreshing,busy,selectionLocked=false,onNavigate,notices,flowContent,children,
 task='receive-requests',onTaskChange,taskSummary,onCheckAction,
}:{
 apps:ConfigurationApp[];selectedKey?:string;onSelect:(key:string)=>void;onChoose?:(id:string)=>void;
 onRefresh:()=>void;refreshing?:boolean;busy?:boolean;selectionLocked?:boolean;onNavigate?:HubNavigate;notices?:ReactNode;
 flowContent?:ReactNode;children?:ReactNode;task?:ConfigurationTask;onTaskChange?:(task:ConfigurationTask)=>void;
 taskSummary?:ConfigurationTaskSummary;onCheckAction?:(entryKey:string,checkId:string)=>void;
}){
 const app=selectedKey?apps.find(a=>a.entries.some(e=>e.key===selectedKey)):apps.find(a=>a.entries.length>0);
 const entry=app?.entries.find(e=>e.key===selectedKey)||app?.entries[0];
 const [inspection,setInspection]=useState<{entryKey:string;checkId:string}>();
 const panelId=useId();
 const checkId=(c:ConfigurationCheck)=>c.id||c.label;
 const checks=entry?.inspectorChecks||entry?.checks||[];
 const check=checks.find(c=>inspection?.entryKey===entry?.key&&inspection?.checkId===checkId(c))
  ||checks.find(c=>c.tone==='warn')||checks[0];
 const summary=taskSummary||{state:'unknown',message:task==='receive-requests'
  ?'Receiving is reviewed per room inbox.':'Execution needs qualified services and worker admission.'};
 const selectingDisabled=Boolean(flowContent)||selectionLocked;
 return <main id="hub-main" className="zn-configuration">
  <nav className="zn-configuration__sections" aria-label="Configuration pages">
   <HubNavigationLink href="/settings" onNavigate={onNavigate} aria-current="page">Apps &amp; services</HubNavigationLink>
   <HubNavigationLink href="/settings/requests" onNavigate={onNavigate}>Request intake</HubNavigationLink>
   <HubNavigationLink href="/settings/history" onNavigate={onNavigate}>Monitoring history</HubNavigationLink>
  </nav>
  {notices}{flowContent}
  <div className="zn-configuration__frame">
   <div className="zn-configuration__breadcrumb">Settings / Apps &amp; services
    <button type="button" aria-label="Refresh apps and services" title="Refresh apps and services"
     disabled={refreshing||Boolean(flowContent)} aria-busy={refreshing} onClick={onRefresh}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/></svg></button>
   </div>
   <header className="zn-configuration__head">
    <div><h1>Apps &amp; services</h1><p>One app list. Separate checks. Clear next actions.</p></div>
    <label>Use this Hub to<select value={task} disabled={selectingDisabled||!onTaskChange}
     onChange={event=>onTaskChange?.(event.target.value as ConfigurationTask)}>
     <option value="receive-requests">Receive Requests</option><option value="execute-work">Execute work</option>
    </select></label>
   </header>
   <div className="zn-configuration__summary" data-state={summary.state} role="status">
    <span aria-hidden="true">{summary.state==='ready'?'✓':summary.state==='attention'?'!':'○'}</span>
    <span>{summary.message}{summary.detail&&<small>{summary.detail}</small>}</span>
   </div>
   <div className="zn-configuration__split">
    <section className="zn-configuration__inventory" aria-label="Apps and services">
     <table><thead><tr><th>App</th><th>Software</th><th>Setup</th><th>Health</th><th>Use</th></tr></thead>
      <tbody>{apps.map(a=>{
       const e=a.entries.find(e=>e.key===selectedKey)||a.entries[0];
       if(!e)return null;
       const ambiguous=a.entries.length>1&&e.key!==selectedKey;
       const instances=a.entries.filter(e=>e.kind==='instance').length,copies=a.entries.filter(e=>e.kind==='copy').length;
       return <tr key={a.id} className={app?.id===a.id?'is-selected':''}>
        <td><button type="button" disabled={selectingDisabled} onClick={()=>onSelect(e.key)} aria-pressed={app?.id===a.id}>
         <strong>{a.label}</strong><small>{e.role||(e.kind==='available'?'Available app':a.description)}</small>
         {a.entries.length>1&&<small>{instances} saved · {copies} inspected {copies===1?'copy':'copies'}</small>}
        </button></td>
        <td>{ambiguous?'Per identity':e.software}</td>
        <td>{ambiguous?instances+' saved':e.saved}</td>
        <td>{ambiguous?'Per identity':e.health}</td>
        <td>{ambiguous?'Select identity':e.use||'Check separately'}</td>
       </tr>;
      })}</tbody>
     </table>
     <p>{task==='receive-requests'?'Runtime and Frank are optional for receiving Requests.':'Installation and a live API do not establish execution authority.'}</p>
    </section>
    {!entry&&selectedKey&&<aside className="zn-configuration__inspector" aria-label="Selection unavailable"><h2>Choose an app</h2><p>This identity is not in the current view. Choose an app to inspect its saved instances or software copies.</p></aside>}
    {app&&entry&&<aside className="zn-configuration__inspector" aria-label="Selected app checks">
     <header><h2>{app.label}</h2><p>{entry.role||app.description}</p></header>
     {app.entries.length>1&&<label className="zn-configuration__identity">Instance or software copy
      <select disabled={selectingDisabled} value={entry.key} onChange={event=>onSelect(event.target.value)}>
       {app.entries.map(e=><option key={e.key} value={e.key}>{e.label} · {e.kind} · {e.identity}</option>)}
      </select>
     </label>}
     <div className="zn-configuration__checks" aria-label="Setup checks">{checks.map(c=>
      <button type="button" key={checkId(c)} data-tone={c.tone} disabled={selectingDisabled}
       aria-pressed={check===c} aria-controls={panelId}
       onClick={()=>setInspection({entryKey:entry.key,checkId:checkId(c)})}>
       <span className="zn-configuration__check-icon" aria-hidden="true">{c.tone==='good'?'✓':c.tone==='warn'?'!':'·'}</span>
       <span className="zn-configuration__check-label">{c.label}<small>{c.value}</small></span>
       <span className="zn-configuration__check-badge">{c.badge||(c.tone==='good'?'Checked':c.tone==='warn'?'Blocked':'Review')}</span>
      </button>
     )}</div>
     {check&&<section id={panelId} className="zn-configuration__check-detail" aria-label={check.label+' details'}>
      <h3>{check.value}</h3><p>{check.detail}</p>
      {check.actionLabel&&(check.actionHref
       ?<HubNavigationLink className="zn-configuration__primary" href={check.actionHref} onNavigate={onNavigate}>{check.actionLabel}<span aria-hidden="true">↗</span></HubNavigationLink>
       :onCheckAction&&<button className="zn-configuration__primary" type="button" disabled={selectingDisabled}
         onClick={()=>onCheckAction(entry.key,checkId(check))}>{check.actionLabel}<span aria-hidden="true">→</span></button>)}
      {!check.actionLabel&&entry.kind==='available'&&<button className="zn-configuration__primary" type="button"
       disabled={busy||entry.addBlocked} onClick={()=>onChoose?.(app.id)}>Set up {app.label}<span aria-hidden="true">→</span></button>}
      {!check.actionLabel&&entry.kind==='copy'&&app.id!=='frank'&&<button className="zn-configuration__primary" type="button"
       disabled={busy} onClick={()=>onChoose?.(app.id)}>Connect an existing service<span aria-hidden="true">→</span></button>}
      {entry.addBlocked&&<p>Existing software inspection is unavailable. Inspect the current installation before adding a copy.</p>}
     </section>}
     <details className="zn-configuration__evidence"><summary>Evidence &amp; dependencies</summary>
      <dl><dt>{entry.kind==='copy'?'Copy':entry.kind==='instance'?'Instance':'Catalog'}</dt><dd>{entry.identity}</dd>
       <dt>Software</dt><dd>{entry.software}</dd><dt>Saved setup</dt><dd>{entry.saved}</dd><dt>Health</dt><dd>{entry.health}</dd>
      </dl>
      <dl className="zn-configuration__facts">{entry.checks.map(c=><div key={checkId(c)}><dt>{c.label}</dt><dd>{c.value}<p>{c.detail}</p></dd></div>)}</dl>
      {entry.kind==='copy'&&<p>Inspected software does not imply a configured instance or verified worker.</p>}
      {entry.openHref&&<HubNavigationLink href={entry.openHref} target="_blank" rel="noreferrer">Open existing service ↗</HubNavigationLink>}
      {entry.key===selectedKey&&children}
      {app.id==='service-management'&&<HubNavigationLink href="/settings/requests" onNavigate={onNavigate}>Review room inboxes and receiver state →</HubNavigationLink>}
      {entry.kind==='copy'&&<HubNavigationLink href="/help#manual-execution" onNavigate={onNavigate}>Owner configuration and limits →</HubNavigationLink>}
      {app.id==='devgraph'&&<p>Write authorization is a separate scoped decision.</p>}
     </details>
    </aside>}
   </div>
   <footer><span>Existing installations and identities retained</span><HubNavigationLink href="/settings/process-example" onNavigate={onNavigate}>Local process demo →</HubNavigationLink></footer>
  </div>
 </main>;
}
