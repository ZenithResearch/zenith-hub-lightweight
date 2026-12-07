"use client";
import {useEffect,useId,useRef,useState,type KeyboardEvent,type ReactNode} from "react";
import {HubNavigationLink,type HubNavigate} from "./HubNavigation.tsx";
import "./HubSidebar.css";
export const hubOperations=[
 {href:"/hub/requests",label:"Requests",icon:"requests"},
 {href:"/hub/cases",label:"Cases",icon:"case"},
 {href:"/workspace",label:"Processes",icon:"process"},
 {href:"/workspace/procedures",label:"SOPs",icon:"book"},
] as const;
export const hubDestinations=[
 {href:"/hub",label:"Dashboard",icon:"home"},
 {href:"/hub/projects",label:"Project Management",icon:"project"},
 {href:"/workspace/knowledge",label:"Knowledge Management",icon:"knowledge"},
 {href:"/workspace/rolodex",label:"Rolodex",icon:"people"},
 {href:"/workspace/wiki",label:"Wiki",icon:"book"},
] as const;
const sections=[{href:"/settings",label:"Apps & services"},{href:"/settings/hermes",label:"Hermes profiles"},{href:"/settings/requests",label:"Request intake"},{href:"/settings/response-schemas",label:"Response schemas"},{href:"/settings/history",label:"Monitoring history"}];
/** Exact home/Processes matches keep nested SOP and service routes distinct. */
export function hubRouteActive(path:string,href:string){return href==="/hub"||href==="/workspace"||href==="/settings"?path===href:path===href||path.startsWith(href+"/");}
function Icon({kind}:{kind:string}){
 const paths:Record<string,ReactNode>={
 home:<><path d="m3 11 9-8 9 8M5 10v11h14V10M10 21v-7h4v7"/></>,
 requests:<><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 14h5l2 3h4l2-3h5M7 7h10M7 10h7"/></>,
 case:<><rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V3h8v4M3 12h18M10 12v3h4v-3"/></>,
 process:<><rect x="2" y="9" width="6" height="6" rx="1"/><rect x="16" y="3" width="6" height="6" rx="1"/><rect x="16" y="15" width="6" height="6" rx="1"/><path d="M8 12h4V6h4m-4 6v6h4"/></>,
 book:<><path d="M4 3h13a3 3 0 0 1 3 3v15H7a3 3 0 0 1-3-3V3zM4 17h16M8 7h8M8 11h6"/></>,
 project:<><path d="M3 5h18v15H3zM8 5v15M13 9h5M13 13h5M13 17h3"/></>,
 knowledge:<><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/></>,
 people:<><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2"/><path d="M3 21v-4a6 6 0 0 1 12 0v4M16 14a4 4 0 0 1 5 4v3"/></>,
 settings:<><path d="M19.65 9.66L21.82 10.09L21.82 13.91L19.65 14.34L19.06 15.76L20.29 17.59L17.59 20.29L15.76 19.06L14.34 19.65L13.91 21.82L10.09 21.82L9.66 19.65L8.24 19.06L6.41 20.29L3.71 17.59L4.94 15.76L4.35 14.34L2.18 13.91L2.18 10.09L4.35 9.66L4.94 8.24L3.71 6.41L6.41 3.71L8.24 4.94L9.66 4.35L10.09 2.18L13.91 2.18L14.34 4.35L15.76 4.94L17.59 3.71L20.29 6.41L19.06 8.24Z"/><circle cx="12" cy="12" r="3"/></>,
 help:<><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3v1"/></>
 };
 return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[kind]}</svg>;
}
export function HubSidebar({path,children,onNavigate}:{path:string;children:ReactNode;onNavigate:HubNavigate}){
 const [mobileOpen,setMobileOpen]=useState(false),[operationsOpen,setOperationsOpen]=useState(()=>hubOperations.some(d=>hubRouteActive(path,d.href)));
 const menu=useRef<HTMLButtonElement>(null),sidebar=useRef<HTMLElement>(null),sidebarId=useId(),operationId=useId();
 function close(focus=true){setMobileOpen(false);if(focus)menu.current?.focus();}
 useEffect(()=>{setMobileOpen(false);if(hubOperations.some(d=>hubRouteActive(path,d.href)))setOperationsOpen(true);},[path]);
 useEffect(()=>{if(mobileOpen)sidebar.current?.querySelector<HTMLAnchorElement>('a')?.focus();},[mobileOpen]);
 useEffect(()=>{const media=window.matchMedia('(min-width: 761px)');const wide=()=>{if(media.matches)setMobileOpen(false);};media.addEventListener('change',wide);return()=>media.removeEventListener('change',wide);},[]);
 const navigate:HubNavigate=href=>{close(false);onNavigate(href);};
 function keydown(event:KeyboardEvent<HTMLElement>){
  if(!mobileOpen)return;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
  if(event.key==='Tab'){
   const items=Array.from(sidebar.current?.querySelectorAll<HTMLElement>('a,button')||[]).filter(e=>e.getClientRects().length>0);
   if(event.shiftKey&&document.activeElement===items[0]){event.preventDefault();items.at(-1)?.focus();}
   else if(!event.shiftKey&&document.activeElement===items.at(-1)){event.preventDefault();items[0]?.focus();}
  }
 }
 const entry=(d:{href:string;label:string;icon?:string;current?:boolean})=><HubNavigationLink key={d.href} href={d.href} onNavigate={navigate} aria-current={d.current!==false&&hubRouteActive(path,d.href)?'page':undefined}>{d.icon&&<Icon kind={d.icon}/>}<span>{d.label}</span></HubNavigationLink>;
 return <div className={'zn-hub-shell'+(mobileOpen?' is-menu-open':'')}>
  <a className="zn-hub-shell__skip" href="#hub-page-content">Skip navigation</a>
  <div className="zn-hub-mobile-bar"><HubNavigationLink href="/hub" onNavigate={navigate} aria-label="Zenith Dashboard">Zenith</HubNavigationLink><button ref={menu} type="button" aria-expanded={mobileOpen} aria-controls={sidebarId} onClick={()=>mobileOpen?close():setMobileOpen(true)}>Menu <span aria-hidden="true">☰</span></button></div>
  {mobileOpen&&<button className="zn-hub-menu-backdrop" aria-label="Close navigation menu" tabIndex={-1} onClick={()=>close()}/>}
  <aside ref={sidebar} id={sidebarId} className="zn-hub-sidebar" role={mobileOpen?'dialog':undefined} aria-modal={mobileOpen||undefined} aria-label="Hub navigation" onKeyDown={keydown}>
   <div className="zn-hub-sidebar__top"><HubNavigationLink className="zn-hub-sidebar__brand" href="/hub" onNavigate={navigate} aria-label="Zenith Dashboard"><svg className="zn-hub-sidebar__logo" viewBox="8 6 16 20" fill="currentColor" aria-hidden="true"><path d="M17.0466 8H14.2939L10.206 13.2272V16H14.2939L10.206 21.2273V24H21.794V21.9372H12.3853L17.0466 16H21.794V13.9372H12.3853L17.0466 8Z"/></svg><span>Zenith</span></HubNavigationLink><button className="zn-hub-sidebar__close" aria-label="Close navigation menu" onClick={()=>close()}>×</button></div>
   <nav aria-label="Hub" className="zn-hub-sidebar__main">
    {entry(hubDestinations[0])}
    <div className="zn-hub-sidebar__operations"><button className="zn-hub-sidebar__toggle" aria-expanded={operationsOpen} aria-controls={operationId} data-active={hubOperations.some(d=>hubRouteActive(path,d.href))||undefined} onClick={()=>setOperationsOpen(v=>!v)}><Icon kind="case"/><span>Operations</span><span className="zn-hub-sidebar__chevron" aria-hidden="true">{operationsOpen?'⌄':'›'}</span></button><div id={operationId} className="zn-hub-sidebar__sections" hidden={!operationsOpen}>{hubOperations.map(entry)}</div></div>
    {hubDestinations.slice(1).map(entry)}
   </nav>
   <nav aria-label="Hub settings" className="zn-hub-sidebar__bottom"><div data-active={path.startsWith('/settings')||undefined}>{entry({href:'/settings',label:'Settings',icon:'settings',current:false})}{path.startsWith('/settings')&&<div className="zn-hub-sidebar__sections">{sections.map(entry)}</div>}</div>{entry({href:'/help',label:'Help',icon:'help'})}<HubNavigationLink className="zn-hub-sidebar__welcome" href="/" onNavigate={navigate}>Welcome</HubNavigationLink></nav>
  </aside>
  <div id="hub-page-content" tabIndex={-1} className="zn-hub-shell__content" inert={mobileOpen||undefined}>{children}</div>
 </div>;
}
