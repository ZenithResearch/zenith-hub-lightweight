"use client";
import {useId, type ReactNode} from "react";
import {ResourceCanvas} from "../YourHub/YourHub.tsx";
import {HubNavigationLink, type HubNavigate} from "../MainHub/HubNavigation.tsx";
import {defaultCasesView, isCasesModel, isCasesView, safeCaseHref} from "./CasesTypes.ts";
import type {CaseDetail, CaseRow, CaseSection, CasesModel, CasesScope, CasesSource, CasesView} from "./CasesTypes.ts";
import "./CasesWorkbench.css";

export type CasesWorkbenchProps = {
  model: CasesModel | null; view: CasesView; busy?: boolean; error?: string;
  onViewChange: (view: CasesView) => void; onRefresh: () => void; onLoadMore: () => void;
  renderSection?: (value: {detail: CaseDetail; section: CaseSection; scope: CasesScope}) => ReactNode | undefined;
  renderPlanProposals?: (value: {detail: CaseDetail; scope: CasesScope}) => ReactNode;
  onLoadMoreActivity?: () => void;
  onOpenCase?: (sourceKey: string, caseId: string) => void; onNavigate?: HubNavigate;
};
const sourceLabels: Record<CasesSource["state"], string> = {
  checking: "Checking source", fresh: "Current observation", stale: "Saved observation · needs a fresh check",
  "needs-access": "Reader access needed", unavailable: "Source unavailable", forbidden: "Reader access denied",
  "identity-mismatch": "Source identity changed", unsupported: "Cases reading unsupported",
};
const sections: {id: CaseSection; label: string}[] = [
  {id: "overview", label: "Overview"}, {id: "progress", label: "Progress"}, {id: "plan", label: "Plan"},
  {id: "activity", label: "Activity"}, {id: "evidence", label: "Evidence"},
];
const stateLabel = (row: CaseRow) => row.state === "open" && !row.currentPlanRevisionId ? "Open · no plan yet" : row.state[0].toUpperCase() + row.state.slice(1);
function ObservedTime({at}: {at: string}) { return <time dateTime={at} suppressHydrationWarning>{new Date(at).toLocaleString()}</time>; }
function DisplayLink({href, children, onNavigate}: {href: string; children: ReactNode; onNavigate?: HubNavigate}) {
  const safe = safeCaseHref(href);
  return safe ? <HubNavigationLink href={safe} onNavigate={onNavigate} {...(safe.startsWith("/") ? {} : {target: "_blank", rel: "noreferrer"})}>{children}</HubNavigationLink> : null;
}
function CaseInspection({detail, section, onNavigate, onLoadMoreActivity}: {detail: CaseDetail; section: CaseSection; onNavigate?: HubNavigate; onLoadMoreActivity?: () => void}) {
  const row = detail.case;
  if (section === "overview") return <>
    <h3>Obligation</h3><p className="zn-cases__text">{row.obligation}</p>
    <dl><dt>Case</dt><dd>{row.id}</dd><dt>State</dt><dd>{stateLabel(row)}</dd><dt>Owner version</dt><dd>{row.version}</dd>
      <dt>Created</dt><dd><ObservedTime at={row.createdAt}/></dd><dt>Updated</dt><dd><ObservedTime at={row.updatedAt}/></dd></dl>
    <h3>Source Request</h3><p className="zn-cases__identifier">{row.serviceRequestId}</p>
    {detail.source ? <><p>{detail.source.summary}</p>{detail.source.details && <p className="zn-cases__text">{detail.source.details}</p>}
      <div className="zn-cases__links">{detail.source.localReceiptHref && <DisplayLink href={detail.source.localReceiptHref} onNavigate={onNavigate}>Original intake receipt</DisplayLink>}
        {detail.source.matrixHref && <DisplayLink href={detail.source.matrixHref} onNavigate={onNavigate}>View in Matrix ↗</DisplayLink>}</div></>
      : <p className="zn-cases__muted">Source details have not been supplied by this read.</p>}
  </>;
  if (section === "progress") return <><h3>Observed progress</h3>
    {detail.progress ? <dl><dt>Execution</dt><dd>{detail.progress.executionState || "Not observed"}</dd>
      <dt>Recipient handoff</dt><dd>{detail.progress.handoffState || "Not observed"}</dd>
      <dt>Freshness</dt><dd>{detail.progress.freshness || "Not reported"}</dd>
      {detail.progress.observedAt && <><dt>Observed</dt><dd><ObservedTime at={detail.progress.observedAt}/></dd></>}</dl>
      : <p>No execution or recipient observations are available for this Case.</p>}
    <p className="zn-cases__muted">Execution, recipient response, review and Case closure are separate observations.</p></>;
  if (section === "plan") return <><h3>Case plan</h3>
    {detail.plan.state === "none" ? <p>No plan yet. This Case can be inspected without Runtime or Frank.</p>
      : detail.plan.state === "unavailable" ? <p>The retained plan is unavailable to this read.</p>
      : <>{detail.plan.state === "legacy" && <p className="zn-cases__muted">Legacy plan content. No handling graph is declared.</p>}
        {detail.plan.revisionId && <p className="zn-cases__identifier">Plan version: {detail.plan.revisionId}</p>}
        {detail.plan.scopeText ? <p className="zn-cases__text">{detail.plan.scopeText}</p> : <p>Complete plan content has not been supplied by this read.</p>}
        <p className="zn-cases__muted">No graph representation is available in this observation.</p></>}</>;
  if (section === "activity") return <><h3>Owner activity</h3>
    {!detail.activity ? <p>Activity has not been read.</p> : detail.activity.state !== "available" ? <p>{detail.activity.state === "forbidden" ? "Activity access is denied." : "Activity is unavailable."}</p>
      : <>{detail.activity.entries.length ? <ol className="zn-cases__activity">{detail.activity.entries.map(entry => <li key={entry.id}><div><strong>{entry.operation}</strong> <ObservedTime at={entry.at}/></div>
        {entry.summary && <p>{entry.summary}</p>}{entry.actorLabel && <span className="zn-cases__muted">{entry.actorLabel}</span>}</li>)}</ol> : <p>No activity in this authorized page.</p>}
        {detail.activity.nextCursor && (onLoadMoreActivity ? <button type="button" className="zn-cases__more" onClick={onLoadMoreActivity}>Load next activity page</button> : <p className="zn-cases__muted">More activity remains outside this page.</p>)}</>}</>;
  return <><h3>Evidence</h3>{detail.evidence?.length ? <ul className="zn-cases__evidence">{detail.evidence.map(entry => <li key={entry.id}>
    {entry.href ? <DisplayLink href={entry.href} onNavigate={onNavigate}>{entry.label}</DisplayLink> : <strong>{entry.label}</strong>}
    <span>{entry.kind}{entry.status ? " · " + entry.status : ""}</span></li>)}</ul> : <p>No evidence entries have been supplied by this read.</p>}
    <p className="zn-cases__muted">A creation receipt records the original action; the Case owner supplies current state.</p></>;
}
/** Controlled, read-only presentation. Fetching, pagination and cache admission belong to the host. */
export function CasesWorkbench(p: CasesWorkbenchProps) {
  const prefix = useId();
  const model = isCasesModel(p.model) ? p.model : null;
  const view = isCasesView(p.view) ? p.view : defaultCasesView;
  const source = model?.sources.find(s => s.key === view.sourceKey);
  const matchingScope = Boolean(source && model?.scope?.sourceKey === source.key && model.scope.storeId === source.storeId && model.scope.datasetEpoch === source.datasetEpoch);
  const canRead = matchingScope && Boolean(source && ["fresh", "stale", "checking"].includes(source.state));
  const page = canRead ? model?.page : null;
  const detail = canRead && model?.detail?.case.id === view.selectedCaseId ? model.detail : null;
  const rows = page?.rows.filter(row => view.stateFilter === "all" || row.state === view.stateFilter) || [];
  const change = (next: Partial<CasesView>) => p.onViewChange({...view, ...next});
  function inspection(row: CaseRow, id: string) {
    const scope = detail?.case.id === row.id ? model?.scope : null;
    const custom = scope && detail ? p.renderSection?.({detail, section:view.section, scope}) : undefined;
    return <section className="zn-cases__inspection" id={id} aria-label={"Case " + row.id + " details"}>
      <nav className="zn-cases__sections" aria-label="Case sections">{sections.map(s => <button key={s.id} type="button" aria-pressed={view.section === s.id} onClick={() => change({section: s.id})}>{s.label}</button>)}</nav>
      {view.section === "plan" && scope && detail && p.renderPlanProposals?.({detail, scope})}
      {detail?.case.id === row.id ? (custom === undefined ? <CaseInspection detail={detail} section={view.section} onNavigate={p.onNavigate} onLoadMoreActivity={p.onLoadMoreActivity}/> : custom) : <p role="status">{p.busy ? "Reading Case…" : "Case details have not been read. Refresh to check this Case."}</p>}
      {p.onOpenCase && <button className="zn-cases__permalink" type="button" onClick={() => p.onOpenCase?.(source!.key, row.id)}>Open Case view →</button>}
    </section>;
  }
  return <ResourceCanvas paused><main id="hub-main" className="zn-cases" aria-busy={Boolean(p.busy)}>
    <header className="zn-cases__heading"><div><h1>Cases</h1><p>Inspect obligations, plans and progress in the selected service.</p></div>
      <button className="zn-cases__refresh" type="button" onClick={p.onRefresh} disabled={p.busy} aria-label="Refresh Cases" title="Refresh Cases"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M19 12a7 7 0 0 0-12-5L4 10m1 2a7 7 0 0 0 12 5l3-3"/></svg></button></header>
    {p.error && <p className="zn-cases__notice" role="alert">{p.error}</p>}
    {p.model !== null && !model && <p className="zn-cases__notice" role="alert">Cases data could not be validated. Refresh before continuing.</p>}
    <section className="zn-cases__panel" aria-label="Case source and directory">
      <div className="zn-cases__toolbar"><label>Service source<select value={source?.key || ""} onChange={e => change({sourceKey: e.target.value, selectedCaseId: "", section: "overview"})}>
        <option value="">Select a service source</option>{model?.sources.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
        <label>Case state<select value={view.stateFilter} onChange={e => change({stateFilter: e.target.value as CasesView["stateFilter"], selectedCaseId: ""})}>
          <option value="all">All states</option><option value="open">Open</option><option value="planned">Planned</option><option value="closed">Closed</option></select></label></div>
      {!model ? (p.model === null ? <p role="status">Reading Case sources…</p> : null) : !model.sources.length ? <p>No Case sources are registered.</p> : !source ? <p>Select one service to inspect its Cases.</p> : <>
        <div className="zn-cases__source-status" role="status"><strong>{sourceLabels[source.state]}</strong>{source.observedAt && <span>Observed <ObservedTime at={source.observedAt}/></span>}</div>
        {source.message && <p>{source.message}</p>}
        {source.state === "needs-access" && <p>Connect a permitted reader for this service in Settings.</p>}
        {source.state === "identity-mismatch" && <p>This source no longer matches its registered store. Its previous Cases are hidden until the binding is reconciled.</p>}
        {canRead && page ? <><p className="zn-cases__coverage">{page.rows.length} Cases in this authorized page · observed <ObservedTime at={page.observedAt}/></p>
          {rows.length ? <ul className="zn-cases__list">{rows.map((row, i) => {const selected = row.id === view.selectedCaseId; const id = prefix + "-case-" + i; return <li key={row.id}>
            <button className="zn-cases__row" type="button" aria-expanded={selected} aria-controls={selected ? id : undefined} onClick={() => change({selectedCaseId: selected ? "" : row.id})}>
              <span className="zn-cases__row-title">{row.obligation}</span><span className="zn-cases__row-state">{stateLabel(row)}</span>
              <span className="zn-cases__row-meta">{row.id} · v{row.version} · <ObservedTime at={row.updatedAt}/></span><span aria-hidden="true">{selected ? "−" : "+"}</span></button>
            {selected && inspection(row, id)}</li>;})}</ul> : <p>{page.rows.length ? "No Cases in this page match the selected state." : "No Cases in this authorized page."}</p>}
          {page.nextCursor && <button className="zn-cases__more" type="button" disabled={p.busy} onClick={p.onLoadMore}>Load more Cases</button>}</>
          : canRead && !detail && <p role="status">{p.busy ? "Reading Cases…" : "No Case observation is available yet."}</p>}
        {detail && !page?.rows.some(row => row.id === detail.case.id) && <article className="zn-cases__direct"><h2>{detail.case.obligation}</h2>{inspection(detail.case, prefix + "-selected")}</article>}
        <details className="zn-cases__source"><summary>Source identity</summary><dl><dt>Source</dt><dd>{source.key}</dd><dt>Kind</dt><dd>{source.kind === "local_intake" ? "Local intake Service" : "Configured Service"}</dd>
          <dt>Logical store</dt><dd>{source.storeId || "Not established"}</dd><dt>Dataset epoch</dt><dd>{source.datasetEpoch || "Not established"}</dd></dl></details>
      </>}
    </section>
  </main></ResourceCanvas>;
}
