"use client";

import Link from "next/link";
import {useEffect, useRef, useState, type ComponentProps} from "react";
import {CaseProcedurePlanning, type PlanningProcedure, type PlanningReview} from "@/vendor/zenith-ui/Cases/CaseProcedurePlanning";
import type {CasesScope} from "@/vendor/zenith-ui/Cases/CasesTypes";
import {caseViewScope} from "@/lib/cases/view-cache.mjs";
import type {RetainedServiceRef} from "@/lib/cases/handling-graph.mjs";
import {CasePlanningEvidencePanel, type SelectedCaseEvidence} from "./CasePlanningEvidencePanel";
import {CaseRecipientDirectoryReview, type RecipientDirectoryDraft} from "@/vendor/zenith-ui/Cases/CaseRecipientDirectoryReview";
import {CaseRoleEvidenceReview, type CaseRoleEvidenceOptions} from "@/vendor/zenith-ui/Cases/CaseRoleEvidenceReview";

type Readiness = {state: "unavailable"; reason: string} | {
  state: "available"; procedure: PlanningProcedure; canVerify: boolean; canPrepareProposal: boolean; canListManifests: boolean;
  canRetireManifest?: boolean; canRetireProposal?: boolean; canListEvidence?: boolean;
};
type ProcedureReview = PlanningReview & {artifactRef?: RetainedServiceRef; manifestRef?: RetainedServiceRef;
  runtimeGraph?: {schema: "runtime.execution-graph.v1"; nodes: {step_id: string; depends_on: string[]}[]}};
type DirectoryReview = {kind: "directory"; reviewId: string; content: RecipientDirectoryDraft;
  state: Exclude<PlanningReview["state"], "retiring" | "retirement-unknown">; caseVersion: number;
  directoryFence?: "retained_directory_identity" | "advanced_case_version"; artifactRef?: RetainedServiceRef};
type Manifest = {manifestRef: RetainedServiceRef; sourceRevision: number; reviewed: boolean};
type ManifestPage = {rows: Manifest[]; nextCursor: string | null};
type Status = {readiness: Readiness | null; review: ProcedureReview | null};
type DirectoryStatus = {directoryAvailable: boolean; review: DirectoryReview | null};
type RoleReview = NonNullable<ComponentProps<typeof CaseRoleEvidenceReview>["review"]>;
type RoleStatus = {roleOptions: CaseRoleEvidenceOptions | null; review: RoleReview | null};
type ReviewAction = "apply" | "decline" | "recover" | "retry" | "retire-absent" | "retire-current" | "retry-retirement";
type DirectoryAction = "apply" | "decline" | "recover" | "retry";
type Operation = "inspect" | "inspect-recovery" | "list-manifests" | "list-evidence" | "prepare-manifest" | "prepare-proposal"
  | "prepare-directory" | "inspect-directory" | "inspect-directory-recovery" | `${DirectoryAction}-directory` | ReviewAction
  | "prepare-role" | "inspect-role" | "inspect-role-recovery" | `${DirectoryAction}-role`;
const noEvidence: SelectedCaseEvidence = {directoryRef: null, roleRef: null};

class PlanningFailure extends Error {
  constructor(readonly status: number, readonly code: string) { super(errorMessage(code)); }
}

const scopeFailures = new Set([
  "case_planning_scope_changed", "case_planning_selection_changed", "case_planning_authority_changed",
  "case_read_scope_changed", "case_source_identity_mismatch", "case_not_available",
]);
const invalidatesSelection = (failure: unknown) => failure instanceof PlanningFailure
  && ([401, 403].includes(failure.status) || scopeFailures.has(failure.code));
const id = (ref: RetainedServiceRef) => ref.sha256;
const errorMessage = (code: string) => ({
  case_planning_not_configured: "This Case has no reviewed SOP and executable pairing.",
  case_planning_not_qualified: "The selected SOP, executable, or authored handling material needs current owner approval.",
  case_planning_authority_changed: "Case planning access changed. Reopen the Case after checking its owner settings.",
  case_planning_scope_changed: "Case planning access changed. Refresh the Case to use its current owner scope.",
  case_read_scope_changed: "Case planning access changed. Refresh the Case to use its current owner scope.",
  case_source_identity_mismatch: "The selected Case owner changed. Refresh before opening a review.",
  case_planning_selection_changed: "The Case or selected SOP evidence changed. Refresh before preparing a new review.",
  case_planning_evidence_differs: "The selected evidence differs from the authored handling plan. Choose that plan’s evidence before review.",
  case_planning_directory_not_admitted: "Recording a directory requires the owner’s Case directory write and result grants.",
  case_planning_invalid_directory: "Check the directory ID, recipient identities, and role membership.",
  case_planning_directory_id_used: "This Case already has a directory with that ID. Enter a different ID to create a directory.",
  case_planning_role_schema_not_active: "Service has not activated this exact response schema. Choose an active definition or check the Service setup.",
  case_planning_original_absent: "The owner confirmed no result for the original command.",
  case_planning_original_still_admissible: "The owner could not confirm a newer Case version. Keep the original review available.",
  case_planning_retirement_oversized: "This review is too large to retire and recover through the selected Wallet profile.",
} as Record<string, string>)[code] || "The selected Case owner did not confirm this planning action.";

export function CasePlanningPanel({scope, caseId, caseVersion, recoveryOnly, onRecorded, proposalHref}: {
  scope: CasesScope; caseId: string; caseVersion: number; recoveryOnly: boolean; onRecorded: () => void; proposalHref: (ref: RetainedServiceRef) => string;
}) {
  const source = scope.sourceKey, scopeKey = caseViewScope(scope);
  const inspection = recoveryOnly ? "inspect-recovery" : "inspect";
  const directoryInspection = recoveryOnly ? "inspect-directory-recovery" : "inspect-directory";
  const roleInspection = recoveryOnly ? "inspect-role-recovery" : "inspect-role";
  const active = useRef<AbortController | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [review, setReview] = useState<ProcedureReview | null>(null);
  const [manifests, setManifests] = useState<Manifest[]>([]);
  const [selectedManifest, setSelectedManifest] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [selectedEvidence, setSelectedEvidence] = useState(noEvidence);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [directoryAvailable, setDirectoryAvailable] = useState(false);
  const [directoryReview, setDirectoryReview] = useState<DirectoryReview | null>(null);
  const [roleOptions, setRoleOptions] = useState<CaseRoleEvidenceOptions | null>(null);
  const [roleReview, setRoleReview] = useState<RoleReview | null>(null);
  const [evidenceRevision, setEvidenceRevision] = useState(0);

  async function request<T>(operation: Operation, fields: object, signal: AbortSignal): Promise<T> {
    const response = await fetch("/api/cases/planning", {
      method: "POST", headers: {"Content-Type": "application/json"}, cache: "no-store",
      body: JSON.stringify({operation, source, scope, caseId, caseVersion, ...fields}), signal,
    });
    const envelope = await response.json();
    if (!response.ok) throw new PlanningFailure(response.status, envelope?.error);
    let actualScope: string;
    try { actualScope = caseViewScope(envelope?.scope); }
    catch { throw new PlanningFailure(409, "case_planning_scope_changed"); }
    if (actualScope !== scopeKey || envelope.caseId !== caseId || envelope.caseVersion !== caseVersion) {
      throw new PlanningFailure(409, "case_planning_scope_changed");
    }
    return envelope.result;
  }

  function reportFailure(failure: unknown) {
    if (invalidatesSelection(failure)) {
      setReadiness(null); setReview(null); setManifests([]); setSelectedManifest(""); setCursor(null);
      setSelectedEvidence(noEvidence); setEvidenceBusy(false);
      setDirectoryAvailable(false);
      setDirectoryReview(null);
      setRoleOptions(null); setRoleReview(null);
    }
    setError(failure instanceof Error ? failure.message : errorMessage(""));
  }

  async function loadManifests(signal: AbortSignal, pageCursor: string | null, append: boolean) {
    const page = await request<ManifestPage>("list-manifests", {cursor: pageCursor}, signal);
    if (signal.aborted) return;
    setManifests(prior => [...new Map([...(append ? prior : []), ...page.rows].map(value => [id(value.manifestRef), value])).values()]);
    setCursor(page.nextCursor);
    if (!append) setSelectedManifest("");
  }

  useEffect(() => {
    setSelectedEvidence(noEvidence);
    setEvidenceBusy(false);
    const life = new AbortController();
    active.current = life;
    void (async () => {
      try {
        void request<RoleStatus>(roleInspection, {}, life.signal).then(value => {
          if (!life.signal.aborted) {setRoleOptions(value.roleOptions); setRoleReview(value.review);}
        }, () => {});
        const [planning, directory] = await Promise.allSettled([request<Status>(inspection, {}, life.signal),
          request<DirectoryStatus>(directoryInspection, {}, life.signal)]);
        if (life.signal.aborted) return;
        if (planning.status === "rejected") reportFailure(planning.reason);
        if (directory.status === "fulfilled") {
          setDirectoryAvailable(directory.value.directoryAvailable);
          setDirectoryReview(directory.value.review);
        }
        if (planning.status === "fulfilled") {
          const status = planning.value;
          setReadiness(status.readiness);
          setReview(status.review);
          if (status.readiness?.state === "available" && status.readiness.canListManifests) await loadManifests(life.signal, null, false);
        }
      } catch (failure) {
        if (!life.signal.aborted) reportFailure(failure);
      } finally {
        if (active.current === life) {active.current = null; setBusy(false);}
      }
    })();
    return () => {active.current?.abort(); active.current = null;};
    // The parent keys this panel to the exact admitted Case scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, caseId, caseVersion, inspection]);

  function perform(task: (signal: AbortSignal) => Promise<void>) {
    if (active.current || evidenceBusy) return;
    const life = new AbortController();
    active.current = life;
    setBusy(true);
    setError("");
    void task(life.signal).catch(failure => {
      if (life.signal.aborted) return;
      reportFailure(failure);
    }).finally(() => {if (active.current === life) {active.current = null; setBusy(false);}});
  }

  function prepare(kind: ProcedureReview["kind"]) {
    const manifest = manifests.find(row => id(row.manifestRef) === selectedManifest);
    if (kind === "proposal" && !manifest) return;
    perform(async signal => {
      const value = await request<ProcedureReview>(kind === "manifest" ? "prepare-manifest" : "prepare-proposal",
        kind === "proposal" ? {manifestRef: manifest!.manifestRef,
          ...(selectedEvidence.directoryRef || selectedEvidence.roleRef ? {evidenceSelection: selectedEvidence} : {})} : {}, signal);
      if (!signal.aborted) setReview(value);
    });
  }

  function act(operation: ReviewAction, reviewId: string) {
    perform(async signal => {
      let value: ProcedureReview;
      try {value = await request<ProcedureReview>(operation, {reviewId}, signal);}
      catch (failure) {
        // A lost response may follow admission. Re-read the retained operation
        // status without automatically reissuing or retrying the command.
        if (!signal.aborted && (operation === "apply" || operation === "retry" || operation === "retire-absent"
          || operation === "retire-current" || operation === "retry-retirement")
          && !invalidatesSelection(failure)) {
          const state = await request<Status>(inspection, {}, signal);
          if (!signal.aborted) setReview(state.review);
        }
        throw failure;
      }
      if (signal.aborted) return;
      setReview(value);
      if (!recoveryOnly && value.state === "complete" && value.kind === "manifest") await loadManifests(signal, null, false);
      if (!signal.aborted && value.state === "complete" && value.kind === "proposal") onRecorded();
    });
  }

  function actDirectory(operation: DirectoryAction, reviewId: string) {
    perform(async signal => {
      try {
        const value = await request<DirectoryReview>(`${operation}-directory`, {reviewId}, signal);
        if (!signal.aborted) {
          setDirectoryReview(value);
          if (value.state === "complete") setEvidenceRevision(value => value + 1);
        }
      } catch (failure) {
        if (!signal.aborted && (operation === "apply" || operation === "retry") && !invalidatesSelection(failure)) {
          const status = await request<DirectoryStatus>(directoryInspection, {}, signal);
          if (!signal.aborted) setDirectoryReview(status.review);
        }
        throw failure;
      }
    });
  }

  function actRole(operation: DirectoryAction, reviewId: string) {
    perform(async signal => {
      try {
        const value = await request<RoleReview>(`${operation}-role`, {reviewId}, signal);
        if (!signal.aborted) {
          setRoleReview(value);
          if (value.state === "complete") setEvidenceRevision(value => value + 1);
        }
      } catch (failure) {
        if (!signal.aborted && (operation === "apply" || operation === "retry") && !invalidatesSelection(failure)) {
          const status = await request<RoleStatus>(roleInspection, {}, signal);
          if (!signal.aborted) setRoleReview(status.review);
        }
        throw failure;
      }
    });
  }

  const available = readiness?.state === "available" ? readiness : null;
  const canRetire = !recoveryOnly && (review?.kind === "manifest" ? available?.canRetireManifest : available?.canRetireProposal);
  const view = review ? {...review, ...(review.runtimeGraph ? {executableSteps: review.runtimeGraph.nodes.map(step => ({id: step.step_id, dependsOn: step.depends_on}))} : {}),
    ...(review.manifestRef ? {manifestLabel: `${review.manifestRef.canonical_id} · revision ${review.manifestRef.object_revision}`} : {}),
    ...(review.kind === "proposal" && review.artifactRef ? {resultHref: proposalHref(review.artifactRef)} : {})} : null;
  if (recoveryOnly && !view && !directoryReview && !roleReview) return null;
  return <>{!recoveryOnly || view ? <CaseProcedurePlanning procedure={available?.procedure || null} busy={busy || evidenceBusy} error={error}
    message={readiness?.state === "unavailable" ? errorMessage(readiness.reason) : readiness ? "" : busy ? "Checking Case planning access…" : ""}
    manifests={manifests.map(row => ({key: id(row.manifestRef), label: `Recorded SOP revision ${row.sourceRevision} · ${row.manifestRef.canonical_id} · evidence revision ${row.manifestRef.object_revision}`}))}
    selectedManifest={selectedManifest} review={view} caseVersion={caseVersion} canVerify={Boolean(available?.canVerify)} canPrepare={Boolean(available?.canPrepareProposal)} canRetry={!recoveryOnly}
    onManifest={setSelectedManifest} onPrepare={prepare} onReview={act} onRetireAbsent={reviewId => act("retire-absent", reviewId)}
    onRetireCurrent={canRetire ? reviewId => act("retire-current", reviewId) : undefined}
    onRetryRetirement={canRetire ? reviewId => act("retry-retirement", reviewId) : undefined}
    onNextManifests={cursor ? () => perform(signal => loadManifests(signal, cursor, true)) : undefined}
    sourceLink={recoveryOnly ? null : <Link href="/workspace/procedures">Browse SOPs</Link>}/> : error ? <p role="alert">{error}</p> : null}
    <CaseRecipientDirectoryReview review={directoryReview} active={!recoveryOnly && directoryAvailable}
      disabled={busy || evidenceBusy} caseVersion={caseVersion}
      onPrepare={content => perform(async signal => {
        const next = await request<DirectoryReview>("prepare-directory", {content}, signal);
        if (!signal.aborted) setDirectoryReview(next);
      })} onReview={actDirectory}/>
    <CaseRoleEvidenceReview options={recoveryOnly ? null : roleOptions} review={roleReview} canApply={!recoveryOnly && Boolean(roleOptions)}
      disabled={busy || evidenceBusy} caseVersion={caseVersion} onPrepare={draft => perform(async signal => {
        const next = await request<RoleReview>("prepare-role", {draft}, signal);
        if (!signal.aborted) setRoleReview(next);
      })} onReview={actRole}/>
    {!recoveryOnly && available ? <CasePlanningEvidencePanel key={JSON.stringify([scopeKey, caseId, caseVersion, evidenceRevision])}
      admitted={Boolean(available.canListEvidence)} disabled={busy} selected={selectedEvidence} onSelect={setSelectedEvidence}
      onDenial={(kind, failure) => {
        if (invalidatesSelection(failure)) reportFailure(failure);
        else if (failure instanceof PlanningFailure && failure.code === "case_planning_evidence_not_admitted") {
          setSelectedEvidence(current => kind === "role-binding" ? {...current, roleRef: null} : {...current, directoryRef: null});
        }
      }}
      onBusy={setEvidenceBusy} read={(kind, cursor, signal) => request("list-evidence", {kind, cursor}, signal)}/> : null}
  </>;
}
