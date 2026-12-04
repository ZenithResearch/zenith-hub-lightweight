"use client";
import {useId} from "react";
import type {ReactNode} from "react";
import type {CasesScope} from "./CasesTypes.ts";
import {isCaseGraphModel, layoutDeclaredGraph, sameCasesScope, isCaseGraphNodeContent} from "./CaseGraphTypes.ts";
import type {CaseGraphEntity, CaseGraphEvidenceRef, CaseGraphMode, CaseGraphModel, CaseGraphNode, CaseGraphNodeContent} from "./CaseGraphTypes.ts";
import "./CaseGraphInspector.css";

export type CaseGraphInspectorProps = {
  model: CaseGraphModel | null; expectedScope: CasesScope | null; caseId: string; casePlanId: string | null; busy?: boolean;
  nodeContent?: CaseGraphNodeContent | null;
  /** Scope-bound read-only content, shown only for the admitted handling model. */
  contentPanel?: ReactNode;
  liveStatus?: string;
  mappingOptions?: {id:string;label:string}[]; selectedMappingId?:string; onMappingChange?:(id:string)=>void;
  mappingNextCursor?:string|null; onLoadMoreMappings?:(cursor:string)=>void;
  mode: CaseGraphMode; selectedNodeId: string; nodePage: number;
  onModeChange: (mode: CaseGraphMode) => void; onSelectNode: (nodeId: string) => void;
  onNodePageChange: (page: number) => void;
  onLoadMore?: (mode: CaseGraphMode, cursor: string) => void;
};
const labels = {handling: "Case plan", execution: "Runtime execution"};
const kindLabels = {task: "Task", review: "Review", milestone: "Milestone", "external-event": "External event", "runtime-step": "Runtime step"};
const edgeLabels = {depends_on: "depends on", references: "references", revises: "revision reference to"};
const stateLabels = {none: "No graph declared", "text-only": "Retained text only", available: "Declared graph", limited: "Limited graph page", unavailable: "Graph unavailable", forbidden: "Graph access denied", unsupported: "Graph format unsupported", invalid: "Graph could not be validated"};
const word = (value: string) => value.replaceAll("-", " ");
function At({at}: {at?: string}) { return at ? <time dateTime={at} suppressHydrationWarning>{new Date(at).toLocaleString()}</time> : null; }
function Entity({value}: {value: CaseGraphEntity}) { return <span>{value.iri} <small>({value.type})</small></span>; }
function Reference({value, label = "Exact evidence reference"}: {value: CaseGraphEvidenceRef; label?: string}) {
  return <details className="zn-casegraph__reference"><summary>{label}</summary><dl>
    <dt>Object</dt><dd>{value.objectId} · revision {value.objectRevision}</dd><dt>Store</dt><dd>{value.storeId} · {value.datasetEpoch}</dd>
    <dt>SHA-256</dt><dd>{value.sha256}</dd><dt>Schema pin</dt><dd>{value.schema ? value.schema.id + " · " + value.schema.sha256 : "Not applicable in the admitted owner reference"}</dd>
    {value.definitionSetDigest && <><dt>Definition set digest</dt><dd>{value.definitionSetDigest}</dd></>}<dt>Definition pins</dt><dd>{value.definitions.length ? <ul>{value.definitions.map(d => <li key={d.id}>{d.id} · {d.sha256}</li>)}</ul> : "None applicable in the admitted owner reference"}</dd>
  </dl></details>;
}
function NodeInspection({node, content}: {node: CaseGraphNode; content?: CaseGraphNodeContent}) {
  return <article className="zn-casegraph__inspector" aria-label={"Node " + node.id + " details"}><h4>{node.label}</h4>
    <p className="zn-casegraph__muted">{kindLabels[node.kind]} · {node.id}</p>
    {(content?.instructions || node.instructions) && <p className="zn-casegraph__text">{content?.instructions || node.instructions}</p>}
    <dl><dt>Execution</dt><dd>{node.execution ? word(node.execution.state) + " · " + node.execution.freshness : "Not observed"}{node.execution?.observedAt && <> · <At at={node.execution.observedAt}/></>}</dd>
      <dt>Dispatch</dt><dd>{node.dispatch ? word(node.dispatch.state) : "Not observed"}{node.dispatch?.observedAt && <> · <At at={node.dispatch.observedAt}/></>}</dd>
      <dt>Delivery</dt><dd>{node.delivery ? word(node.delivery.state) : "Not observed"}{node.delivery?.observedAt && <> · <At at={node.delivery.observedAt}/></>}</dd>
      <dt>Recipient response</dt><dd>{node.response ? word(node.response.state) : "Not observed"}{node.response?.observedAt && <> · <At at={node.response.observedAt}/></>}</dd>
      {node.kind === "review" && <><dt>Review decision</dt><dd>{node.review ? word(node.review.state) : "Not observed"}</dd></>}
    </dl>
    {node.kind === "review" && <p className="zn-casegraph__muted">Mechanical success does not establish review acceptance or Case closure.</p>}
    {node.review && (node.review.state === "accepted" || node.review.state === "rejected") && <>
      <dl><dt>Reviewing Entity</dt><dd><Entity value={node.review.reviewer}/></dd><dt>Decision observed</dt><dd><At at={node.review.observedAt}/> · {node.review.freshness}</dd></dl>
      <Reference value={node.review.evidence} label="Review decision evidence"/>
    </>}
    {node.responsibility && <><h5>Declared responsibility and route</h5><dl>
      {node.responsibility.entity && <><dt>Entity</dt><dd><Entity value={node.responsibility.entity}/></dd></>}
      {node.responsibility.roleLabel && <><dt>Role</dt><dd>{node.responsibility.roleLabel}</dd></>}
      {node.responsibility.sopRef && <><dt>SOP reference</dt><dd>{node.responsibility.sopRef}</dd></>}
      {node.responsibility.knowledgeBaseRef && <><dt>Knowledge base</dt><dd>{node.responsibility.knowledgeBaseRef}</dd></>}
      {node.responsibility.routeRef && <><dt>Route reference</dt><dd>{node.responsibility.routeRef}</dd></>}
    </dl><p className="zn-casegraph__muted">The SOP resolves the recipient and transport. This view sends no message and grants no authority.</p></>}
    {(content?.evidenceRequirements || node.evidenceRequirements)?.length ? <><h5>Required evidence</h5><ul>{(content?.evidenceRequirements || node.evidenceRequirements)!.map((e,i) => <li key={i}>{e}</li>)}</ul></> : null}
    {content?.contentReferences.map((ref,i) => <Reference key={i} value={ref} label="Retained node content reference"/>)}
    {content?.reviewRequirements.map(r => <section key={r.id}><h5>{r.description}</h5><dl><dt>Review requirement</dt><dd>{r.id}</dd><dt>Allowed Entities</dt><dd>{r.reviewerEntities.map(e => <div key={e.iri}><Entity value={e}/></div>)}</dd><dt>Evidence schema</dt><dd>{r.evidenceSchema.id} · {r.evidenceSchema.sha256}</dd><dt>Maximum evidence age</dt><dd>{r.maxAgeSeconds} seconds</dd><dt>Applies to nodes</dt><dd>{r.nodeIds.join(', ')}</dd></dl>{r.sourceReference && <Reference value={r.sourceReference} label="Review role source"/>}</section>)}
    {node.execution?.evidence && <Reference value={node.execution.evidence} label="Execution evidence"/>}
    {node.dispatch?.evidence && <Reference value={node.dispatch.evidence} label="Dispatch evidence"/>}
    {node.delivery?.evidence && <Reference value={node.delivery.evidence} label="Delivery evidence"/>}
    {node.response?.evidence && <Reference value={node.response.evidence} label="Response evidence"/>}
  </article>;
}
/** Pure declared-data inspection. Owner admission and exact mapping verification happen before these props. */
export function CaseGraphInspector(p: CaseGraphInspectorProps) {
  const prefix = useId();
  const valid = isCaseGraphModel(p.model);
  const model = valid && sameCasesScope(p.expectedScope, p.model!.scope) && p.caseId === p.model!.caseId && p.casePlanId === p.model!.casePlanId ? p.model : null;
  const mode = p.mode === "execution" ? "execution" : "handling";
  const observation = model?.[mode];
  const graph = observation?.graph;
  const layout = graph ? layoutDeclaredGraph(graph) : null;
  const totalPages = Math.max(1, Math.ceil((graph?.nodes.length || 0) / 25));
  const page = Number.isSafeInteger(p.nodePage) ? Math.min(Math.max(0, p.nodePage), totalPages - 1) : 0;
  const nodes = graph?.nodes.slice(page * 25, (page + 1) * 25) || [];
  const selected = graph?.nodes.find(n => n.id === p.selectedNodeId);
  const content = model && selected && isCaseGraphNodeContent(p.nodeContent) && sameCasesScope(p.nodeContent.scope,model.scope) && p.nodeContent.caseId===model.caseId && p.nodeContent.casePlanId===model.casePlanId && p.nodeContent.nodeId===selected.id ? p.nodeContent : undefined;
  return <section className="zn-casegraph" aria-label="Case plan and execution inspection" aria-busy={Boolean(p.busy)}>
    <div className="zn-casegraph__modes" aria-label="Graph mode">{(["handling", "execution"] as const).map(value => <button key={value} type="button" aria-pressed={mode === value} onClick={() => p.onModeChange(value)}>{labels[value]}</button>)}</div>
    {!model ? <p role={p.model === null ? "status" : "alert"}>{p.model === null ? "Graph observation has not been read." : "Graph observation does not match this Case and its current source scope, or could not be validated."}</p> : observation && <>
      {p.mappingOptions && p.onMappingChange && <label className="zn-casegraph__mapping">Execution mapping<select aria-label="Execution mapping" value={p.selectedMappingId || ""} onChange={e=>p.onMappingChange?.(e.target.value)}><option value="">Select an exact retained mapping</option>{p.mappingOptions.slice(0,100).map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label>}
      {p.mappingNextCursor && p.onLoadMoreMappings && <button type="button" disabled={p.busy} onClick={()=>p.onLoadMoreMappings?.(p.mappingNextCursor!)}>Load next mapping page</button>}
      {p.liveStatus && <p role="status" className="zn-casegraph__muted">{p.liveStatus}</p>}
      <header><h3>{labels[mode]}</h3><p className="zn-casegraph__muted">{mode === "handling" ? "Retained handling content and declared dependencies." : "Executable dependency subgraph. This does not represent the entire Case obligation."}</p></header>
      <p className="zn-casegraph__status" role="status">{stateLabels[observation.state]}{observation.message ? ": " + observation.message : ""}</p>
      {mode === "handling" && observation.state === "none" && <p>No plan yet. No steps or ordering have been inferred.</p>}
      {model.casePlanId && <p className="zn-casegraph__muted">Immutable plan version: {model.casePlanId}</p>}
      {model.mapping.state !== "matching" && <p className="zn-casegraph__muted">{model.mapping.message || "No validated execution mapping is available. Handling and Runtime observations remain separate."}</p>}
      {mode === "handling" && model.casePlanId && observation.state !== "forbidden" && p.contentPanel}
      {observation.retainedText && <details className="zn-casegraph__content" open={!graph}><summary>Retained {mode === "handling" ? "plan" : "execution"} content</summary><p className="zn-casegraph__text">{observation.retainedText}</p></details>}
      {observation.runtimeObservation && <details className="zn-casegraph__reference"><summary>{observation.referenceRole === "retained-runtime-graph" ? "Retained Runtime graph observation" : "Runtime graph observation"}</summary><dl><dt>Runtime store</dt><dd>{observation.runtimeObservation.storeId} · {observation.runtimeObservation.datasetEpoch}</dd><dt>Observed activation</dt><dd>{observation.runtimeObservation.activationId}</dd><dt>Observed</dt><dd><At at={observation.runtimeObservation.observedAt}/></dd><dt>Source revision</dt><dd>{observation.runtimeObservation.sourceRevision}</dd><dt>Graph digest</dt><dd>{observation.runtimeObservation.graphSha256}</dd></dl></details>}
      {observation.runtimePin && <details className="zn-casegraph__reference"><summary>Exact Runtime pin</summary><dl>
        <dt>Runtime store</dt><dd>{observation.runtimePin.runtimeStoreId} · {observation.runtimePin.datasetEpoch}</dd><dt>Process</dt><dd>{observation.runtimePin.processId}</dd>
        <dt>Version</dt><dd>{observation.runtimePin.versionId}</dd><dt>Compilation</dt><dd>{observation.runtimePin.compilationHash}</dd><dt>Run</dt><dd>{observation.runtimePin.runId || "No run observation"}</dd>
      </dl></details>}
      {graph && layout && <>
        <p className="zn-casegraph__coverage">{graph.coverage.complete ? "Complete declared graph" : "Limited graph page"}: {graph.nodes.length} of {graph.coverage.totalNodes} nodes · {graph.edges.length} of {graph.coverage.totalEdges} edges.</p>
        <div className="zn-casegraph__canvas" aria-hidden="true"><svg width={layout.width} height={layout.height} viewBox={"0 0 " + layout.width + " " + layout.height} focusable="false">
          <defs><marker id={prefix + "-arrow"} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8" fill="none" stroke="currentColor"/></marker></defs>
          {graph.edges.map(edge => {const from = layout.positions.get(edge.from)!; const to = layout.positions.get(edge.to)!;
            const start = from.x > to.x ? {x: from.x, y: from.y + 22} : from.x < to.x ? {x: from.x + 180, y: from.y + 22} : {x: from.x + 90, y: from.y > to.y ? from.y : from.y + 44};
            const end = from.x > to.x ? {x: to.x + 180, y: to.y + 22} : from.x < to.x ? {x: to.x, y: to.y + 22} : {x: to.x + 90, y: from.y > to.y ? to.y + 44 : to.y};
            return <path key={edge.id} className={"zn-casegraph__edge zn-casegraph__edge--" + edge.kind} d={edge.from === edge.to ? "M" + (from.x + 180) + " " + (from.y + 11) + "C" + (from.x + 204) + " " + (from.y + 11) + " " + (from.x + 204) + " " + (from.y + 33) + " " + (from.x + 180) + " " + (from.y + 33) : "M" + start.x + " " + start.y + "L" + end.x + " " + end.y} markerEnd={"url(#" + prefix + "-arrow)"}/>;})}
          {graph.nodes.map(node => {const at = layout.positions.get(node.id)!; return <g key={node.id} className={"zn-casegraph__node" + (selected?.id === node.id ? " zn-casegraph__node--selected" : "")} transform={"translate(" + at.x + "," + at.y + ")"} onClick={() => p.onSelectNode(node.id)}><rect width="180" height="44" rx="4"/><text x="9" y="17">{node.label.length > 25 ? node.label.slice(0,24) + "…" : node.label}</text><text className="zn-casegraph__node-kind" x="9" y="33">{kindLabels[node.kind] + (node.execution ? " · exec " + node.execution.state : "")}</text></g>;})}
        </svg></div>
        <p className="zn-casegraph__muted">Solid arrows: depends on · dashed: references · dotted: revision reference. The list below provides the same declared nodes and dependencies.</p>
        <div className="zn-casegraph__list-heading"><h4>Nodes and dependencies</h4><span>Page {page + 1} of {totalPages}</span></div>
        {nodes.length ? <ul className="zn-casegraph__nodes">{nodes.map(node => <li key={node.id}>
          <button type="button" aria-pressed={selected?.id === node.id} aria-controls={selected?.id === node.id ? prefix + "-inspector" : undefined} onClick={() => p.onSelectNode(node.id)}><strong>{node.label}</strong><span>{kindLabels[node.kind]} · {node.id}</span>{node.execution && <span>Execution: {word(node.execution.state)} · {node.execution.freshness}</span>}{node.kind === "review" && <span>Review: {node.review ? word(node.review.state) : "not observed"}</span>}{node.dispatch && <span>Dispatch: {word(node.dispatch.state)}</span>}{node.delivery && <span>Delivery: {word(node.delivery.state)}</span>}{node.response && <span>Response: {word(node.response.state)}</span>}</button>
          {graph.edges.some(edge => edge.from === node.id) && <ul aria-label={node.label + " dependencies and references"}>{graph.edges.filter(edge => edge.from === node.id).map(edge => <li key={edge.id}>{edgeLabels[edge.kind]} <button type="button" className="zn-casegraph__node-link" onClick={() => p.onSelectNode(edge.to)}>{graph.nodes.find(n => n.id === edge.to)!.label}</button></li>)}</ul>}
        </li>)}</ul> : <p>No declared nodes in this page.</p>}
        {totalPages > 1 && <div className="zn-casegraph__pager"><button type="button" disabled={page === 0} onClick={() => p.onNodePageChange(page - 1)}>Previous nodes</button><button type="button" disabled={page >= totalPages - 1} onClick={() => p.onNodePageChange(page + 1)}>Next nodes</button></div>}
        {!graph.coverage.complete && <div className="zn-casegraph__continuation"><p>More declared nodes or edges remain outside this bounded graph page.</p>{p.onLoadMore && graph.coverage.nextCursor ? <button type="button" disabled={p.busy} onClick={() => p.onLoadMore?.(mode, graph.coverage.nextCursor!)}>Load next graph page</button> : <p>{graph.coverage.nextCursor ? "No reader continuation is connected to this view." : "End of graph pages. This page contains only part of the complete retained graph."}</p>}</div>}
        <div id={prefix + "-inspector"}>{selected ? <NodeInspection node={selected} content={content}/> : <p className="zn-casegraph__muted">Select a declared node to inspect instructions, responsibility and separate observations.</p>}</div>
      </>}
      {observation.reference && <Reference value={observation.reference} label="Retained graph/content reference"/>}
      {model.mapping.state === "matching" && model.mapping.reference && <Reference value={model.mapping.reference} label="Exact execution mapping reference"/>}
    </>}
  </section>;
}
