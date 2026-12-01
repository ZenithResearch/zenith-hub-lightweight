"use client";
import type {ReactNode} from 'react';
import {HubNavigationLink,type HubNavigate} from '../MainHub/HubNavigation.tsx';
import './ConfigurationOverview.css';
export type ConfigurationEntry={key:string;label:string;kind:string;identity:string;software:string;saved:string;health:string;openHref?:string;addBlocked?:boolean;checks:{label:string;value:string;detail:string;tone:string}[]};
export type ConfigurationApp={id:string;label:string;description:string;entries:ConfigurationEntry[]};
export function ConfigurationOverview({apps,selectedKey,onSelect,onChoose,onRefresh,refreshing,busy,onNavigate,notices,flowContent,children}:{apps:ConfigurationApp[];selectedKey?:string;onSelect:(key:string)=>void;onChoose?:(id:string)=>void;onRefresh:()=>void;refreshing?:boolean;busy?:boolean;onNavigate?:HubNavigate;notices?:ReactNode;flowContent?:ReactNode;children?:ReactNode}){
 const app=apps.find(a=>a.entries.some(e=>e.key===selectedKey))||apps[0],entry=app?.entries.find(e=>e.key===selectedKey)||app?.entries[0];
 return <main id="hub-main" className="zn-configuration">
  <header className="zn-configuration__head"><div><h1>Configuration &amp; settings</h1><p>Apps &amp; services</p></div><button type="button" aria-label="Refresh apps and services" title="Refresh apps and services" disabled={refreshing} aria-busy={refreshing} onClick={onRefresh}>↻</button></header>
  <nav className="zn-configuration__sections" aria-label="Configuration pages"><HubNavigationLink href="/settings" onNavigate={onNavigate} aria-current="page">Apps &amp; services</HubNavigationLink><HubNavigationLink href="/settings/requests" onNavigate={onNavigate}>Request intake</HubNavigationLink><HubNavigationLink href="/settings/history" onNavigate={onNavigate}>Monitoring history</HubNavigationLink></nav>
  {notices}{flowContent}
  <div className="zn-configuration__split"><section className="zn-configuration__inventory" aria-label="Apps and services"><table><thead><tr><th>App</th><th>Software</th><th>Saved setup</th><th>Health</th></tr></thead><tbody>{apps.map(a=>{const e=a.entries.find(e=>e.key===selectedKey)||a.entries[0],instances=a.entries.filter(e=>e.kind==='instance').length,copies=a.entries.filter(e=>e.kind==='copy').length;return <tr key={a.id} className={app?.id===a.id?'is-selected':''}><td><button type="button" disabled={Boolean(flowContent)} onClick={()=>onSelect(e.key)} aria-pressed={app?.id===a.id}><strong>{a.label}</strong><small>{a.entries.length>1?instances+' saved · '+copies+' inspected '+(copies===1?'copy':'copies'):e.kind==='copy'?'Inspected software copy':e.kind==='instance'?e.label:'Available app'}</small></button></td><td>{a.entries.length>1?'Select a copy':e.software}</td><td>{instances>1?instances+' instances':e.saved}</td><td>{a.entries.length>1?'Per instance':e.health}</td></tr>;})}</tbody></table><p>Choose an app, then an exact instance or software copy. Saved setup, liveness and readiness are separate observations.</p></section>
   {app&&entry&&<aside className="zn-configuration__inspector" aria-label="Selected app checks"><header><h2>{app.label}</h2><p>{app.description}</p></header>
    {app.entries.length>1&&<label className="zn-configuration__identity">Instance or software copy<select disabled={Boolean(flowContent)} value={entry.key} onChange={e=>onSelect(e.target.value)}>{app.entries.map(e=><option key={e.key} value={e.key}>{e.label} · {e.kind} · {e.identity}</option>)}</select></label>}
    <p className="zn-configuration__identity">{entry.kind==='copy'?'Copy':entry.kind==='instance'?'Instance':'Catalog'} · {entry.identity}</p>
    <dl className="zn-configuration__checks">{entry.checks.map(c=><div key={c.label} data-tone={c.tone}><dt>{c.label}</dt><dd><strong>{c.value}</strong><p>{c.detail}</p></dd></div>)}</dl>
    {entry.kind==='available'&&<><button type="button" disabled={busy||entry.addBlocked} onClick={()=>onChoose?.(app.id)}>Set up {app.label}</button>{entry.addBlocked&&<p>Existing software inspection is unavailable. Refresh or inspect the current installation before adding a copy.</p>}</>}
    {entry.kind==='copy'&&<><p>This is inspected software, not a configured instance or verified worker.</p>{app.id!=='frank'&&<button type="button" disabled={busy} onClick={()=>onChoose?.(app.id)}>Connect an existing service</button>}<HubNavigationLink href="/help#manual-execution" onNavigate={onNavigate}>Owner configuration and limits →</HubNavigationLink></>}
    {entry.openHref&&<HubNavigationLink href={entry.openHref} target="_blank" rel="noreferrer">Open existing service ↗</HubNavigationLink>}{entry.key===selectedKey&&children}
    {app.id==='service-management'&&<HubNavigationLink href="/settings/requests" onNavigate={onNavigate}>Review room inboxes and receiver state →</HubNavigationLink>}
    {app.id==='devgraph'&&<p>Use the existing service. Write authorization is a separate scoped decision.</p>}
   </aside>}
  </div>
  <footer><HubNavigationLink href="/settings/process-example" onNavigate={onNavigate}>Local process demo →</HubNavigationLink><span>Separate example data; does not configure production execution.</span></footer>
 </main>;
}
