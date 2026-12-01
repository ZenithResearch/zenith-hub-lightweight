"use client";
import {useState} from "react";
import {HubNavigationLink,type HubNavigate} from "../MainHub/HubNavigation.tsx";
import {manualTopics,hubManual} from "./hub-manual.ts";
import "./HubUserManual.css";
export function HubUserManual({onNavigate}:{onNavigate?:HubNavigate}) {
  const [query,setQuery]=useState("");const topics=manualTopics(query);
  return <main id="hub-main" className="zn-hub-manual"><header><h1>Hub user manual</h1><p>Setup, requests and everyday use.</p></header>
    <label className="zn-hub-manual__search">Search the manual<input type="search" maxLength={160} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Try Frank, room inbox or verification"/></label>
    <p className="zn-hub-manual__count" role="status">{query?topics.length+" matching sections":hubManual.length+" sections"}</p>
    <div className="zn-hub-manual__layout"><nav aria-label="Manual sections">{topics.map(t=><a key={t.id} href={"#manual-"+t.id}>{t.title}</a>)}</nav>
      <div className="zn-hub-manual__topics">{!topics.length?<p>No matching sections. Try another word or clear the search.</p>:topics.map(t=><section key={t.id} id={"manual-"+t.id}><h2>{t.title}</h2><p>{t.intro}</p>
        {t.terms&&<dl>{t.terms.map(item=><div key={item.term}><dt>{item.term}</dt><dd>{item.meaning}</dd></div>)}</dl>}
        {t.steps&&<ol>{t.steps.map(step=><li key={step}>{step}</li>)}</ol>}
        {t.notes?.map(note=><p key={note}>{note}</p>)}
        {t.links&&<div className="zn-hub-manual__links">{t.links.map(link=><HubNavigationLink key={link.href} href={link.href} onNavigate={onNavigate}>{link.label} →</HubNavigationLink>)}</div>}
      </section>)}</div></div>
  </main>;
}
