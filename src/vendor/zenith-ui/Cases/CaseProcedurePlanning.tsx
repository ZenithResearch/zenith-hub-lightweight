"use client";

import type {ReactNode} from "react";

export type PlanningProcedure = {
  procedureId: string;
  sourceRef: {revisionId: string; sha256: string};
  pin: {process_id: string; process_version: string; compilation_hash: string};
};

export type PlanningManifest = {key: string; label: string};

export type PlanningReview = {
  reviewId: string;
  kind: "manifest" | "proposal";
  state: "prepared" | "applying" | "unknown" | "absent" | "complete" | "declined" | "retired" | "retiring" | "retirement-unknown";
  expiresAt: number;
  procedure: PlanningProcedure;
  original: {requestId: string; commandDigest: string; caseVersion?: number};
  retiredAtCaseVersion?: number;
  retirement?: {requestId: string; commandDigest: string};
  caseRef?: {canonical_id: string; object_revision: number};
  requestRef?: {canonical_id: string; object_revision: number};
  manifestLabel?: string;
  resultHref?: string;
  handlingGraph?: {
    nodes: {id: string; label: string; kind: string; instructions?: string;
      responsibility?: {role_id?: string; entity?: {iri: string}} | null}[];
    edges: {id: string; from: string; to: string; kind: string}[];
  };
  runtimeSupport?: {node_id: string; step_id: string}[];
  executableSteps?: {id: string; dependsOn: string[]}[];
};

type Props = {
  procedure: PlanningProcedure | null;
  manifests: PlanningManifest[];
  selectedManifest: string;
  review: PlanningReview | null;
  caseVersion?: number;
  busy: boolean;
  message: string;
  error: string;
  canVerify: boolean;
  canPrepare: boolean;
  canRetry?: boolean;
  onManifest: (key: string) => void;
  onNextManifests?: () => void;
  onPrepare: (kind: PlanningReview["kind"]) => void;
  onReview: (operation: "apply" | "decline" | "recover" | "retry", id: string) => void;
  onRetireAbsent?: (id: string) => void;
  onRetireCurrent?: (id: string) => void;
  onRetryRetirement?: (id: string) => void;
  sourceLink: ReactNode;
};

export function CaseProcedurePlanning({procedure, manifests, selectedManifest, review, caseVersion, busy, message, error,
  canVerify, canPrepare, canRetry = true, onManifest, onNextManifests, onPrepare, onReview, onRetireAbsent,
  onRetireCurrent, onRetryRetirement, sourceLink}: Props) {
  const retirementPending = review?.state === "retiring" || review?.state === "retirement-unknown";
  const pending = review && (retirementPending || ["prepared", "applying", "unknown", "absent"].includes(review.state));
  const staleOriginal = caseVersion !== undefined && review?.original.caseVersion !== undefined
    && caseVersion > review.original.caseVersion;
  return <section className="zn-cases__panel" aria-label="Plan from an SOP" aria-busy={busy}>
    <div className="zn-cases__heading"><h3>Plan from an SOP</h3>{sourceLink}</div>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {procedure && <>
      <p><strong>{procedure.procedureId}</strong> · Executable {procedure.pin.process_version}</p>
      <details><summary>Exact source and executable</summary>
        <dl><dt>SOP revision</dt><dd>{procedure.sourceRef.revisionId}</dd>
          <dt>Source digest</dt><dd>{procedure.sourceRef.sha256}</dd>
          <dt>Compilation digest</dt><dd>{procedure.pin.compilation_hash}</dd></dl>
      </details>
      <div className="zn-cases__toolbar">
        <label>Executable evidence<select value={selectedManifest} disabled={busy || Boolean(pending) || !manifests.length}
          onChange={event => onManifest(event.target.value)}>
          <option value="">{manifests.length ? "Choose retained evidence" : "No reviewed evidence found"}</option>
          {manifests.map(manifest => <option key={manifest.key} value={manifest.key}>{manifest.label}</option>)}
        </select></label>
        {onNextManifests && <button type="button" disabled={busy || Boolean(pending)} onClick={onNextManifests}>More evidence</button>}
        <button type="button" disabled={busy || Boolean(pending) || !canVerify} onClick={() => onPrepare("manifest")}>Verify executable evidence</button>
        <button type="button" disabled={busy || Boolean(pending) || !canPrepare || !selectedManifest}
          onClick={() => onPrepare("proposal")}>Review proposal</button>
      </div>
    </>}
    {review && <div className="zn-cases__inspection">
      <h4>{review.kind === "manifest" ? "Executable evidence review" : "Case proposal review"}</h4>
      {review.manifestLabel && <p>Evidence {review.manifestLabel}</p>}
      {review.handlingGraph && <>
        <h5>Complete handling plan</h5>
        <ul>{review.handlingGraph.nodes.map(node => <li key={node.id}>
          <strong>{node.label || node.id}</strong> · {node.kind}
          {node.responsibility?.role_id && <span> · {node.responsibility.role_id}</span>}
          {node.responsibility?.entity?.iri && <div>{node.responsibility.entity.iri}</div>}
          {node.instructions && <p>{node.instructions}</p>}
        </li>)}</ul>
        {review.handlingGraph.edges.length > 0 && <ul aria-label="Handling relationships">
          {review.handlingGraph.edges.map(edge => <li key={edge.id}>{edge.from} · {edge.kind.replaceAll("_", " ")} · {edge.to}</li>)}
        </ul>}
      </>}
      {review.runtimeSupport && <>
        <h5>Executable support</h5>
        <ul>{review.runtimeSupport.map(pair => <li key={JSON.stringify([pair.node_id, pair.step_id])}>{pair.node_id} → {pair.step_id}</li>)}</ul>
        {review.executableSteps && <details><summary>Complete executable graph</summary>
          <ul>{review.executableSteps.map(step => <li key={step.id}>
            <strong>{step.id}</strong> · {review.runtimeSupport?.some(pair => pair.step_id === step.id) ? "Mapped" : "Outside support map"}
            {step.dependsOn.length > 0 && <span> · Depends on {step.dependsOn.join(", ")}</span>}
          </li>)}</ul></details>}
      </>}
      <details><summary>Original command evidence</summary><dl>
        {review.caseRef && <><dt>Case</dt><dd>{review.caseRef.canonical_id} · Revision {review.caseRef.object_revision}</dd></>}
        {review.requestRef && <><dt>Source Request</dt><dd>{review.requestRef.canonical_id} · Revision {review.requestRef.object_revision}</dd></>}
        <dt>Reviewed SOP</dt><dd>{review.procedure.procedureId} · {review.procedure.sourceRef.revisionId}</dd>
        <dt>Reviewed source digest</dt><dd>{review.procedure.sourceRef.sha256}</dd>
        <dt>Reviewed executable</dt><dd>{review.procedure.pin.process_id} · {review.procedure.pin.process_version}</dd>
        <dt>Reviewed compilation digest</dt><dd>{review.procedure.pin.compilation_hash}</dd>
        <dt>Command ID</dt><dd>{review.original.requestId}</dd>
        <dt>Command digest</dt><dd>{review.original.commandDigest}</dd>
        {review.retirement && <><dt>Retirement request</dt><dd>{review.retirement.requestId}</dd>
          <dt>Retirement digest</dt><dd>{review.retirement.commandDigest}</dd></>}
        </dl></details>
      {review.state === "prepared" && <div className="zn-cases__toolbar">
        <button type="button" disabled={busy || review.expiresAt <= Date.now()} onClick={() => onReview("apply", review.reviewId)}>
          {review.kind === "manifest" ? "Save executable evidence" : "Save proposal"}
        </button>
        <button type="button" disabled={busy} onClick={() => onReview("decline", review.reviewId)}>Discard review</button>
      </div>}
      {review.state === "prepared" && review.kind === "proposal" && <p>Saving records the proposal for separate approval.</p>}
      {(review.state === "unknown" || review.state === "applying") && <p role="status">The owner has not confirmed the original result.</p>}
      {review.state === "absent" && <p role="status">The owner confirmed there is no retained result for this command.</p>}
      {(review.state === "unknown" || review.state === "applying" || review.state === "absent") && <div className="zn-cases__toolbar">
        <button type="button" disabled={busy} onClick={() => onReview("recover", review.reviewId)}>Check original result</button>
        {review.state === "absent" && staleOriginal && onRetireAbsent &&
          <button type="button" disabled={busy} onClick={() => onRetireAbsent(review.reviewId)}>Retire stale original</button>}
        {review.state === "absent" && !staleOriginal && canRetry &&
          <button type="button" disabled={busy} onClick={() => onReview("retry", review.reviewId)}>Continue same command</button>}
        {review.state === "absent" && !staleOriginal && onRetireCurrent &&
          <button type="button" disabled={busy} onClick={() => onRetireCurrent(review.reviewId)}>Retire original command</button>}
      </div>}
      {retirementPending && <>
        <p role="status">The owner has not confirmed retirement.</p>
        <div className="zn-cases__toolbar">
          <button type="button" disabled={busy} onClick={() => onReview("recover", review.reviewId)}>Check retirement result</button>
          {review.state === "retirement-unknown" && !staleOriginal && onRetryRetirement &&
            <button type="button" disabled={busy} onClick={() => onRetryRetirement(review.reviewId)}>Retry retirement</button>}
          {staleOriginal && onRetireAbsent &&
            <button type="button" disabled={busy} onClick={() => onRetireAbsent(review.reviewId)}>Resolve stale commands</button>}
        </div>
      </>}
      {review.state === "retired" && <p role="status">{review.retirement && review.retiredAtCaseVersion === review.original.caseVersion
        ? "The owner confirmed the original command was retired."
        : review.retirement
        ? `The owner found no result for either command. Both are stale at Case version ${review.retiredAtCaseVersion}.`
        : `Original command retired after the owner confirmed Case version ${review.retiredAtCaseVersion} and an absent result.`}</p>}
      {review.state === "complete" && (review.resultHref ? <a href={review.resultHref}>Open recorded proposal</a>
        : <p role="status">{review.kind === "manifest" ? "Executable evidence recorded." : "Case proposal recorded."}</p>)}
    </div>}
  </section>;
}
