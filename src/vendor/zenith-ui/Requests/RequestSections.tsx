"use client";
import {requestPresentation,requestFieldLabel,type RequestValue,type RequestSectionModel} from "./request-presentation.ts";
function Value({value,field=""}:{value:RequestValue;field?:string}) {
  if(value===null)return <span className="zn-request-value__empty">Not provided</span>;
  if(typeof value==="boolean")return <span>{value?"Yes":"No"}</span>;
  if(typeof value==="number")return <span>{value}</span>;
  if(typeof value==="string"&&field==="preferredTimes"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))return <time dateTime={value}>{value.slice(0,10)} · {value.slice(11)}</time>;
  if(typeof value==="string"&&field==="startPreference"&&value==="next-available")return <span>Next available</span>;
  if(typeof value==="string")return <span className="zn-request-value__text">{value||<span className="zn-request-value__empty">Not provided</span>}</span>;
  if(Array.isArray(value))return value.length?<ul className="zn-request-value__list">{value.map((item,i)=><li key={i}><Value value={item} field={field}/></li>)}</ul>:<span className="zn-request-value__empty">None provided</span>;
  return Object.keys(value).length?<dl className="zn-request-fields">{Object.entries(value).map(([key,v])=><div key={key}><dt>{requestFieldLabel(key)}</dt><dd><Value value={v} field={key}/></dd></div>)}</dl>:<span className="zn-request-value__empty">None provided</span>;
}
/** Each section has a labelled, reusable component; source strings are always escaped text. */
export function RequestDataSection({section}:{section:RequestSectionModel}) {
  return <section className={"zn-request-section"+(section.wide?" is-wide":"")} aria-label={section.title}>
    <h4>{section.title}</h4><Value value={section.value}/>
  </section>;
}
export function RequestSections({sections}:{sections:RequestSectionModel[]}) {
  return <div className="zn-request-sections">{sections.map(s=><RequestDataSection key={s.title} section={s}/>)}</div>;
}

/** Unadmitted source content has no local receipt/status controls. */
export function SubmittedMessage({body,compact=false}:{body:string;compact?:boolean}) {
  const presentation=requestPresentation(body);
  if(presentation.format==="text")return <p>{body}</p>;
  const sections=<><RequestSections sections={presentation.sections}/><p className="zn-request-card__provenance">Submitted information</p></>;
  return <div className={"zn-request-card "+(compact?"is-compact":"is-detail")}>{compact?<details className="zn-request-card__disclosure"><summary><span className="zn-request-card__title">Submitted data</span><span aria-hidden="true">⌄</span></summary>{sections}</details>:sections}</div>;
}
