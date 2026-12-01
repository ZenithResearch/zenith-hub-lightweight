"use client";
import './SetupDependencies.css';
export type SetupDependencyGraph={nodes:{id:string;componentId?:string;label:string;foundation:boolean;status:string}[];edges:{from:string;to:string;kind:string;label:string;satisfied:boolean}[]};
export function SetupDependencies({graph,onConfigure}:{graph:SetupDependencyGraph;onConfigure?:(id:string)=>void}){
 const node=(id:string)=>graph.nodes.find(n=>n.id===id);
 const label=(id:string)=>node(id)?.label||id;
 const foundationsNeedReview=graph.nodes.some(n=>n.foundation&&n.status!=="Ready");
 const pending=graph.edges.filter(e=>e.kind!=="package"&&!e.satisfied).length;
 return <details className="zn-setup-dependencies" open={foundationsNeedReview}>
  <summary>Setup order &amp; dependencies{pending>0?" · "+pending+" need review":""}</summary>
  <p>Start with Hermes and Matrix. They can be set up independently.</p>
  <div className="zn-setup-dependencies__foundations">{graph.nodes.filter(n=>n.foundation).sort((a,b)=>['hermes','matrix'].indexOf(a.id)-['hermes','matrix'].indexOf(b.id)).map(n=><button type="button" key={n.id} onClick={()=>onConfigure?.(n.componentId||n.id)}><strong>{n.label}</strong><span>{n.status}</span></button>)}</div>
  <ul className="zn-setup-dependencies__edges" aria-label="Dependency graph">{graph.edges.map(e=><li key={e.from+'/'+e.to+'/'+e.kind} className={e.satisfied?'is-satisfied':'is-pending'}>
   <div className="zn-setup-dependencies__link"><span>{label(e.from)}</span><span aria-hidden="true">→</span><strong>{label(e.to)}</strong></div>
   <span>{e.label}</span><small>{e.kind==='package'?'Included in the app’s software bundle':e.satisfied?'Verified':node(e.from)?.status||'Needs verification'}</small>
   {!e.satisfied&&node(e.from)?.componentId&&<button type="button" onClick={()=>onConfigure?.(node(e.from)!.componentId!)}>Review {label(e.from)}</button>}
  </li>)}</ul>
  {graph.nodes.some(n=>!n.foundation&&n.componentId&&!graph.edges.some(e=>e.from===n.id||e.to===n.id))&&<div className="zn-setup-dependencies__independent"><span>Independent connections</span>{graph.nodes.filter(n=>!n.foundation&&n.componentId&&!graph.edges.some(e=>e.from===n.id||e.to===n.id)).map(n=><button type="button" key={n.id} onClick={()=>onConfigure?.(n.componentId!)}>{n.label} · {n.status}</button>)}</div>}
  <p className="zn-setup-dependencies__note">Installation checks run before Apply. A model provider enables Hermes replies; a Matrix account enables rooms and messages. Work execution requires a ready Runtime.</p>
 </details>;
}
