"use client";
import {useId, useState} from "react";
import type {CasesScope} from "./CasesTypes.ts";
import {sameCasesScope} from "./CaseGraphTypes.ts";
import {casePlanContentPage, casePlanContentSections, casePlanJsonType, isCasePlanContentModel, isHandlingPlanContent} from "./CasePlanContentTypes.ts";
import type {CasePlanContentField, CasePlanContentModel, CasePlanContentProgress, CasePlanJsonValue} from "./CasePlanContentTypes.ts";
import "./CasePlanContent.css";

export type CasePlanContentProps = {
  model: CasePlanContentModel | null; expectedScope: CasesScope | null; caseId: string; casePlanId: string | null;
  onRead?: () => void; onReadNextChunk?: (cursor: string) => void; pageSize?: number;
};
type TreeProps = {value: CasePlanJsonValue; path: string; pageSize?: number; initiallyOpen?: boolean};
const pathFor = (path: string, key: string) => path + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
function Scalar({value, path, scrollable = false}: {value: null | boolean | number | string; path: string; scrollable?: boolean}) {
  const type = casePlanJsonType(value);
  const visible = typeof value === "string" ? value : value === null ? "null" : Object.is(value, -0) ? "-0" : String(value);
  return <span className={"zn-casecontent__scalar zn-casecontent__scalar--" + type} data-json-path={path} data-json-type={type} tabIndex={scrollable ? 0 : undefined} role={scrollable ? "region" : undefined} aria-label={scrollable ? "Complete string value" : undefined}>{typeof value === "string" && value.length === 0 ? <span aria-label="Empty string">""</span> : visible}</span>;
}
function Fields({fields, path, pageSize, array = false}: {fields: CasePlanContentField[]; path: string; pageSize?: number; array?: boolean}) {
  const [requestedPage, setPage] = useState(0);
  const page = casePlanContentPage(fields, requestedPage, pageSize);
  const id = useId();
  return <>
    <dl className="zn-casecontent__fields" id={id}>{page.items.map(field => <div key={field.key} className="zn-casecontent__field">
      <dt><span className="zn-casecontent__key">{array ? "[" + field.key + "]" : field.key}</span><small>{casePlanJsonType(field.value)}</small></dt>
      <dd><Value value={field.value} path={pathFor(path, field.key)} pageSize={pageSize}/></dd>
    </div>)}</dl>
    {page.totalPages > 1 && <nav className="zn-casecontent__pager" aria-label={"Content pages for " + (path || "root")}>
      <span role="status">{page.start + 1}–{Math.min(page.start + page.pageSize, page.totalItems)} of {page.totalItems} {array ? "items" : "fields"} · page {page.page + 1} of {page.totalPages}</span>
      <button type="button" aria-controls={id} disabled={page.page === 0} onClick={() => setPage(page.page - 1)}>Previous {array ? "items" : "fields"}</button>
      <button type="button" aria-controls={id} disabled={page.page + 1 === page.totalPages} onClick={() => setPage(page.page + 1)}>Next {array ? "items" : "fields"}</button>
    </nav>}
  </>;
}
function Sections({value, path, pageSize}: {value: {[key: string]: CasePlanJsonValue}; path: string; pageSize?: number}) {
  return <div className="zn-casecontent__sections">{casePlanContentSections(value).map(section => <section key={section.id} className="zn-casecontent__section" aria-label={section.label}>
    <h4>{section.label}</h4><Fields fields={section.fields} path={path} pageSize={pageSize}/>
  </section>)}</div>;
}
function Value({value, path, pageSize, initiallyOpen = false}: TreeProps) {
  const [open, setOpen] = useState(initiallyOpen || isHandlingPlanContent(value));
  if (typeof value === "string" && value.length > 600) return <details className="zn-casecontent__long-text" open={open} onToggle={event => setOpen(event.currentTarget.open)} data-json-path={path} data-json-type="string">
    <summary>String<span>{value.length} characters</span></summary>{open && <Scalar value={value} path={path} scrollable/>}
  </details>;
  if (value === null || typeof value !== "object") return <Scalar value={value} path={path}/>;
  const array = Array.isArray(value);
  const fields = Object.entries(value).map(([key, item]) => ({key, value: item}));
  const type = array ? "array" : "object";
  const count = fields.length;
  if (!count) return <span className="zn-casecontent__empty" data-json-path={path} data-json-type={type}>{array ? "[]" : "{}"}<small>Empty {type}</small></span>;
  return <details className="zn-casecontent__collection" open={open} onToggle={event => setOpen(event.currentTarget.open)} data-json-path={path} data-json-type={type}>
    <summary>{array ? "Array" : "Object"}<span>{count} {array ? count === 1 ? "item" : "items" : count === 1 ? "field" : "fields"}</span></summary>
    {open && (isHandlingPlanContent(value) ? <Sections value={value} path={path} pageSize={pageSize}/> : <Fields fields={fields} path={path} pageSize={pageSize} array={array}/>)}
  </details>;
}
/** Typed disclosure shared by plan and proposal presentation. The host admits the complete content. */
export function CasePlanDocument({content,pageSize}:{content:CasePlanJsonValue;pageSize?:number}) {
  return isHandlingPlanContent(content) ? <Sections value={content} path="" pageSize={pageSize}/> : <>
    <small className="zn-casecontent__root-type">{casePlanJsonType(content)}</small>
    <Value value={content} path="" pageSize={pageSize} initiallyOpen={typeof content === "object"}/>
  </>;
}
function Progress({value}: {value?: CasePlanContentProgress}) {
  if (!value) return null;
  return <p className="zn-casecontent__muted">{value.receivedBytes} {value.totalBytes === undefined ? "bytes read" : "of " + value.totalBytes + " bytes read"}{value.receivedChunks === undefined ? "" : " · " + value.receivedChunks + " chunks received"}</p>;
}
const states = {idle: "Plan content has not been read.", loading: "Reading retained plan content…", available: "Complete retained plan content", limited: "Plan content is partially read. Read the next chunk to continue.", forbidden: "Plan content access denied.", unavailable: "Plan content is unavailable.", invalid: "Plan content could not be validated."};
/** Read-only presentation. The host admits, reads and verifies all content before `available`. */
export function CasePlanContent(props: CasePlanContentProps) {
  const valid = isCasePlanContentModel(props.model);
  const model = valid && sameCasesScope(props.expectedScope, props.model!.scope) && props.caseId === props.model!.caseId && props.casePlanId === props.model!.casePlanId ? props.model : null;
  const identity = model ? JSON.stringify([model.scope, model.caseId, model.casePlanId]) : "unbound";
  return <section className="zn-casecontent" aria-label="Complete CasePlan content" aria-busy={model?.state === "loading"}>
    <header><h3>Plan content</h3><p className="zn-casecontent__muted">Retained typed content for this plan version.</p></header>
    {!model ? <p role={props.model === null ? "status" : "alert"}>{props.model === null ? "Plan content has not been read." : "Plan content does not match this Case and plan in the current source scope, or could not be validated."}</p> : <>
      <p role={model.state === "invalid" ? "alert" : "status"}>{states[model.state]}</p>
      {model.state !== "forbidden" && model.message && <p className="zn-casecontent__muted">{model.message}</p>}
      {(model.state === "loading" || model.state === "limited") && <Progress value={model.progress}/>}
      {model.state === "limited" && props.onReadNextChunk && <button type="button" onClick={() => props.onReadNextChunk?.(model.nextCursor)}>Read next content chunk</button>}
      {model.state === "limited" && !props.onReadNextChunk && <p className="zn-casecontent__muted">A reader continuation is unavailable.</p>}
      {props.onRead && ["idle", "unavailable", "invalid"].includes(model.state) && <button type="button" onClick={props.onRead}>Read plan content</button>}
      {model.state === "available" && <div key={identity} className="zn-casecontent__document"><CasePlanDocument content={model.content} pageSize={props.pageSize}/></div>}
    </>}
  </section>;
}
