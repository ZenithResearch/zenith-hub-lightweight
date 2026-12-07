"use client";
import type {ReactNode} from 'react';
import {HubNavigationLink,type HubNavigate} from './HubNavigation.tsx';
import {ResourceCanvas} from '../YourHub/YourHub.tsx';
import './HubDashboard.css';
export type DashboardItem={id:string;title:string;href:string;context:string;state:string;at:string};
export type DashboardSection={state:'loading'|'available'|'unavailable'|'access-required';items:DashboardItem[];note?:string};
export function HubDashboard({requests,cases,busy,onRefresh,onNavigate}:{requests:DashboardSection;cases:DashboardSection;busy:boolean;onRefresh:()=>void;onNavigate:HubNavigate}){
 const section=(title:string,href:string,model:DashboardSection)=><section className="zn-dashboard__section" aria-label={title}>
  <div className="zn-dashboard__section-head"><h2>{title}</h2><HubNavigationLink href={href} onNavigate={onNavigate}>View all <span aria-hidden="true">→</span></HubNavigationLink></div>
  {model.state==='loading'?<p className="zn-dashboard__message" role="status">Checking {title.toLowerCase()}…</p>:model.state!=='available'?<div className="zn-dashboard__message" role="status"><p>{model.note||'This view could not be checked.'}</p><HubNavigationLink href={href} onNavigate={onNavigate}>Open {title==='Open Cases'?'Cases':'Requests'} →</HubNavigationLink></div>:model.items.length?<ul className="zn-dashboard__items">{model.items.map(r=><li key={r.id}><HubNavigationLink href={r.href} onNavigate={onNavigate}><div className="zn-dashboard__item-head"><strong>{r.title}</strong><span>{r.state}</span></div><div className="zn-dashboard__item-meta"><span>{r.context}</span><time dateTime={r.at} suppressHydrationWarning>{new Date(r.at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</time></div></HubNavigationLink></li>)}</ul>:<p className="zn-dashboard__message">{model.note||(title==='Open Cases'?'No open Cases in this authorized page.':'No requests received yet.')}</p>}
  {model.state==='available'&&model.items.length>0&&model.note&&<p className="zn-dashboard__coverage">{model.note}</p>}
 </section>;
 return <ResourceCanvas><main className="zn-dashboard"><header className="zn-dashboard__header"><div><p className="zn-dashboard__eyebrow">YOUR HUB</p><h1>Dashboard</h1><p>Requests coming in. Cases moving forward.</p></div><button type="button" onClick={onRefresh} disabled={busy} aria-label="Refresh Dashboard"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/></svg></button></header><div className="zn-dashboard__grid">{section('Recent requests','/hub/requests',requests)}{section('Open Cases','/hub/cases',cases)}</div></main></ResourceCanvas>;
}
/** A destination can be discoverable before its owner-backed work view is available. */
export function HubDestination({title,description,children,onNavigate,views=[]}:{title:string;description:string;children:ReactNode;onNavigate?:HubNavigate;views?:{label:string;href:string;active:boolean}[]}){
 return <ResourceCanvas><main className="zn-dashboard"><header className="zn-dashboard__header"><div><p className="zn-dashboard__eyebrow">YOUR HUB</p><h1>{title}</h1><p>{description}</p></div></header>{views.length>0&&<nav className="zn-destination__tabs" aria-label={title+' views'}>{views.map(v=><HubNavigationLink key={v.href} href={v.href} aria-current={v.active?'page':undefined} onNavigate={onNavigate}>{v.label}</HubNavigationLink>)}</nav>}<section className="zn-dashboard__section zn-destination__body">{children}</section></main></ResourceCanvas>;
}
