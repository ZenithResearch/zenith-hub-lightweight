"use client";
import type {ReactNode} from "react";
import {HubNavigationLink, type HubNavigate} from "./HubNavigation.tsx";
import "./HubSidebar.css";
const destinations = [
  {href:"/hub/requests", label:"Requests", icon:"requests"},
  {href:"/hub/cases", label:"Cases", icon:"work"},
  {href:"/workspace/procedures", label:"Procedures", icon:"work"},
  {href:"/settings", label:"Configuration & settings", icon:"settings"},
  {href:"/help",label:"Help",icon:"help"}
];
function Icon({kind}:{kind:string}) { if(kind==="help")return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3v1"/></svg>;return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">{kind==="work"?<><rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V3h8v4M3 12h18M10 12v3h4v-3"/></>:kind==="requests"?<><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 14h5l2 3h4l2-3h5M7 7h10M7 10h7"/></>:<><circle cx="12" cy="12" r="4"/><path d="m10 2-.6 3-2 .9-2.6-1.2-2 3.5 2.3 2v2.6l-2.3 2 2 3.5L7.4 17l2 .9.6 3h4l.6-3 2-.9 2.6 1.2 2-3.5-2.3-2v-2.6l2.3-2-2-3.5-2.6 1.2-2-.9L14 2Z"/></>}</svg>; }
export function HubSidebar({path, children, onNavigate}:{path:string; children:ReactNode; onNavigate:HubNavigate}) {
  return <div className="zn-hub-shell"><a className="zn-hub-shell__skip" href="#hub-page-content">Skip navigation</a>
    <aside className="zn-hub-sidebar"><HubNavigationLink className="zn-hub-sidebar__brand" href="/" onNavigate={onNavigate} aria-label="Zenith welcome"><svg className="zn-hub-sidebar__logo" viewBox="8 6 16 20" fill="currentColor" aria-hidden="true" focusable="false"><path d="M17.0466 8H14.2939L10.206 13.2272V16H14.2939L10.206 21.2273V24H21.794V21.9372H12.3853L17.0466 16H21.794V13.9372H12.3853L17.0466 8Z"/></svg><span>Zenith</span></HubNavigationLink>
      <nav aria-label="Hub">{destinations.map(d=>{const active=path===d.href||path.startsWith(d.href+"/");return <div key={d.href} className="zn-hub-sidebar__group"><HubNavigationLink href={d.href} title={d.label} aria-label={d.icon==="help"?"User manual":d.label} onNavigate={onNavigate} aria-current={active?"page":undefined}><Icon kind={d.icon}/><span>{d.label}</span></HubNavigationLink>{d.icon==="settings"&&path.startsWith('/settings')&&<div className="zn-hub-sidebar__sections" aria-label="Configuration sections"><HubNavigationLink href="/settings" onNavigate={onNavigate}>Apps &amp; services</HubNavigationLink><HubNavigationLink href="/settings/requests" onNavigate={onNavigate}>Request intake</HubNavigationLink><HubNavigationLink href="/settings/history" onNavigate={onNavigate}>Monitoring history</HubNavigationLink></div>}</div>;})}</nav>
    </aside><div id="hub-page-content" tabIndex={-1} className="zn-hub-shell__content">{children}</div>
  </div>;
}
