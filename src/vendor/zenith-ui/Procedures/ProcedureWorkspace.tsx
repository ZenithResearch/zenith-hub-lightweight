"use client";
import { useState } from "react";
import type {
  ProcedureAttachmentDraft, ProcedureAuthor, ProcedureFileRef, ProcedurePublication, ProcedureReceipt,
  ProcedurePendingCommand, ProcedurePublicationEligibility, ProcedurePublicationSummary, ProcedureReview, ProcedureSource,
  ProcedureSourceComparison, ProcedureSourceSummary, ProcedureStore, ProcedureTextPreview,
} from "./ProcedureTypes.ts";
import { emptySopContent, hasSopSchemaIssues } from "./SopContent.ts";
import { SopContentEditor } from "./SopContentEditor.tsx";
import "./ProcedureWorkspace.css";

const labels = {
  "procedure.source.create": "Save native Procedure",
  "procedure.source.import": "Store imported SOP",
  "procedure.source.revise": "Save a source revision",
  "procedure.source.reconcile": "Reconcile the imported SOP",
  "procedure.publish": "Publish the Procedure",
};
const stateLabels = { native: "Native source", unreconciled: "Unreconciled import", reconciled: "Reconciled import" };
const publicationTemplate = `{
  "pin": { "process_id": "", "process_version": "", "compilation_hash": "" },
  "expected_process_version": 1,
  "draft_revision": 1,
  "draft_sha256": "",
  "manifest": { "content_hash": "", "media_type": "", "byte_length": 0 },
  "manifest_input": ""
}`;

export type ProcedureAuthorProfile = {
  mode: "create" | "import";
  procedureId: string;
  selection: "profile-selected" | "owner-approval-needed";
};

type ProcedureWorkspaceProps = {
  status: "loading" | "disabled" | "local";
  namespace?: string;
  store?: ProcedureStore;
  maxRequestBytes?: number;
  supportsV2?: boolean;
  authorProfile?: ProcedureAuthorProfile | null;
  onCheckAuthorAccess?: (mode: ProcedureAuthorProfile["mode"], procedureId: string) => void;
  pending?: ProcedurePendingCommand[];
  busy: boolean;
  message: string;
  catalog: ProcedureSourceSummary[] | null;
  hasMore: boolean;
  source: ProcedureSource | null;
  sourceWritable: boolean;
  history: { procedureId: string; rows: ProcedureSourceSummary[]; hasMore: boolean } | null;
  review: ProcedureReview | null;
  receipt: ProcedureReceipt | null;
  lookupPublication: ProcedurePublication | null;
  publications?: { rows: ProcedurePublicationSummary[]; hasMore: boolean; unavailable?: boolean } | null;
  publicationEligibility?: ProcedurePublicationEligibility | null;
  eligibilityUnavailable?: boolean;
  preview?: ProcedureTextPreview | null;
  comparison?: ProcedureSourceComparison | null;
  canCompare?: boolean;
  recoveryId: string;
  onRefresh: () => void;
  onCatalog: (next: boolean) => void;
  onSelect: (reference: ProcedureSourceSummary, from: "catalog" | "history" | "receipt") => void;
  onHistory: (source: ProcedureSource, next: boolean) => void;
  onDownload: (source: ProcedureSource, file: { name: string; artifact: ProcedureFileRef }) => void;
  onPreview?: (source: ProcedureSource, file: { name: string; artifact: ProcedureFileRef }) => void;
  onCompare?: (source: ProcedureSource) => void;
  onLoadPublications?: (source: ProcedureSource, next: boolean) => void;
  onReadPublication?: (source: ProcedureSource, reference: ProcedurePublicationSummary) => void;
  onAuthor: (draft: ProcedureAuthor) => void;
  onReconcile: (source: ProcedureSource, coverage: string) => void;
  onPublication: (source: ProcedureSource, selectors: string, publish: boolean) => void;
  onApply: (id: string) => void;
  onDiscardReview: () => void;
  onRecoveryId: (id: string) => void;
  onRecover: (id: string) => void;
  onRetry: (id: string) => void;
  onCopyPublication: (selection: Record<string, unknown>) => void;
};

function fileDraft(file: File, index: number): ProcedureAttachmentDraft {
  const slug = file.name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z]+/, "");
  return {
    file, name: (slug || "file-" + (index + 1)).slice(0, 64), mediaType: file.type || "application/octet-stream",
    origin: { repository: "", revision: "", path: "" }, role: "", stepIds: "", resources: "",
  };
}

function ExactReference({ reference }: { reference: ProcedureFileRef }) {
  return <dl className="procedure-meta">
    <dt>Stable ID</dt><dd>{reference.id}</dd>
    <dt>Revision</dt><dd>{reference.revisionId}</dd>
    <dt>SHA-256</dt><dd><code>{reference.sha256}</code></dd>
    <dt>Bytes</dt><dd>{reference.byteLength.toLocaleString()}</dd>
    <dt>Media type</dt><dd>{reference.mediaType}</dd>
  </dl>;
}

function Uploads({ kind, entries, onChange }: {
  kind: "originals" | "instructions";
  entries: ProcedureAttachmentDraft[];
  onChange: (entries: ProcedureAttachmentDraft[]) => void;
}) {
  const [error, setError] = useState("");
  function update(index: number, fields: Partial<ProcedureAttachmentDraft>) {
    onChange(entries.map((entry, i) => i === index ? { ...entry, ...fields } : entry));
  }
  return <section className="procedure-uploads">
    <label className="procedure-file">
      <span>{kind === "originals" ? "Original files" : "Add instruction files"}</span>
      <input type="file" multiple onChange={event => {
        const files = event.currentTarget.files;
        if (files && entries.length + files.length > 64) {
          setError("Use at most 64 files in this group.");
        } else if (files?.length) {
          onChange([...entries, ...Array.from(files, (file, index) => fileDraft(file, entries.length + index))]);
          setError("");
        }
        event.currentTarget.value = "";
      }}/>
    </label>
    {error && <p role="alert" className="procedure-muted">{error}</p>}
    {entries.map((entry, index) => <fieldset key={index}>
      <legend>{entry.file.name} · {entry.file.size.toLocaleString()} bytes</legend>
      <div className="procedure-fields">
        <label>Attachment name<input value={entry.name} required maxLength={64} onChange={e => update(index, { name: e.target.value })}/></label>
        <label>Media type<input value={entry.mediaType} required maxLength={128} onChange={e => update(index, { mediaType: e.target.value })}/></label>
        {kind === "instructions" ? <>
          <label>Instruction role<input value={entry.role} required maxLength={64} onChange={e => update(index, { role: e.target.value })}/></label>
          <label>Step IDs, comma-separated<input value={entry.stepIds} onChange={e => update(index, { stepIds: e.target.value })}/></label>
          <label>Resource requirements, comma-separated<input value={entry.resources} onChange={e => update(index, { resources: e.target.value })}/></label>
        </> : <details className="procedure-asserted-origin">
          <summary>Assert original provenance</summary>
          <label>Original repository URI<input value={entry.origin.repository} maxLength={384} onChange={e => update(index, { origin: { ...entry.origin, repository: e.target.value } })}/></label>
          <label>Original revision<input value={entry.origin.revision} maxLength={128} onChange={e => update(index, { origin: { ...entry.origin, revision: e.target.value } })}/></label>
          <label>Original path<input value={entry.origin.path} maxLength={512} onChange={e => update(index, { origin: { ...entry.origin, path: e.target.value } })}/></label>
        </details>}
      </div>
      <button type="button" onClick={() => { setError(""); onChange(entries.filter((_, i) => i !== index)); }}>Remove file</button>
    </fieldset>)}
  </section>;
}

function RetainedFileControls({ source, entry, preview, locked, onDownload, onPreview }: {
  source: ProcedureSource;
  entry: { name: string; artifact: ProcedureFileRef };
  preview?: ProcedureTextPreview | null;
  locked: boolean;
  onDownload: ProcedureWorkspaceProps["onDownload"];
  onPreview?: ProcedureWorkspaceProps["onPreview"];
}) {
  const canPreview = onPreview && ["text/plain", "text/markdown", "application/markdown"].includes(entry.artifact.mediaType);
  const active = preview && preview.artifact.id === entry.artifact.id && preview.artifact.revisionId === entry.artifact.revisionId
    && preview.artifact.sha256 === entry.artifact.sha256;
  return <>
    <div className="procedure-actions">
      {canPreview && <button type="button" disabled={locked} aria-label={`Preview ${entry.name}`} onClick={() => onPreview(source, entry)}>Preview text</button>}
      <button type="button" disabled={locked} aria-label={`Download ${entry.name}`} onClick={() => onDownload(source, entry)}>Download file</button>
    </div>
    {active && <section aria-label={`Text preview of ${entry.name}`}>
      <pre>{preview.text}</pre>
      {preview.truncated && <p className="procedure-muted">Preview is shortened. Download the file to read it in full.</p>}
    </section>}
  </>;
}

function StoredSource({ source, writable, locked, mutationPending, supportsV2, preview, onEdit, onReconcile, onPublication, onDownload, onPreview }: {
  source: ProcedureSource;
  writable: boolean;
  locked: boolean;
  mutationPending: boolean;
  supportsV2: boolean;
  preview?: ProcedureTextPreview | null;
  onEdit: () => void;
  onReconcile: (source: ProcedureSource, coverage: string) => void;
  onPublication: (source: ProcedureSource, selectors: string, publish: boolean) => void;
  onDownload: ProcedureWorkspaceProps["onDownload"];
  onPreview?: ProcedureWorkspaceProps["onPreview"];
}) {
  const [coverage, setCoverage] = useState("");
  const [selectors, setSelectors] = useState(publicationTemplate);
  return <section className="procedure-panel" aria-label="Selected source">
    <div className="procedure-title-row">
      <div><h2>{source.displayMetadata?.title ?? source.procedure_id}</h2>
        <p className="procedure-muted">Revision {source.source_version} · {stateLabels[source.reconciliation]}</p>
        {source.displayMetadata?.summary && <p>{source.displayMetadata.summary}</p>}
      </div>
      {writable && <button type="button" disabled={locked || mutationPending} onClick={onEdit}>Edit source</button>}
    </div>
    {!writable && <p className="procedure-muted">Read-only revision. Open the current source in the catalog to create a revision.</p>}
    <details><summary>Source reference and provenance</summary>
      <ExactReference reference={source.source_ref}/>
      <dl className="procedure-meta">
        <dt>Procedure ID</dt><dd>{source.procedure_id}</dd>
        <dt>Authenticated submitter</dt><dd>{source.authenticatedSubmitter}</dd>
        {source.originalAuthor && <><dt>Asserted original author</dt><dd>{source.originalAuthor}</dd></>}
      </dl>
      {source.reconciliationEvidence && <details><summary>Reconciliation evidence reference</summary><ExactReference reference={source.reconciliationEvidence}/></details>}
    </details>
    <details><summary>Stored SOP JSON</summary><pre>{JSON.stringify(source.semanticContent, null, 2)}</pre></details>
    {source.originals.length > 0 && <details><summary>Original files ({source.originals.length})</summary>
      {source.originals.map(entry => <details key={entry.name}><summary>{entry.name}</summary>
        <ExactReference reference={entry.artifact}/>
        {entry.origin && <dl className="procedure-meta"><dt>Asserted repository</dt><dd>{entry.origin.repository}</dd>
          <dt>Asserted revision</dt><dd>{entry.origin.revision}</dd><dt>Asserted path</dt><dd>{entry.origin.path}</dd></dl>}
        <RetainedFileControls source={source} entry={entry} preview={preview} locked={locked} onDownload={onDownload} onPreview={onPreview}/>
      </details>)}
    </details>}
    {source.instructions.length > 0 && <details><summary>Instructions ({source.instructions.length})</summary>
      {source.instructions.map(entry => <details key={entry.name}><summary>{entry.name} · {entry.role}</summary>
        <ExactReference reference={entry.artifact}/>
        <dl className="procedure-meta"><dt>Steps</dt><dd>{entry.step_ids.join(", ") || "Unassigned"}</dd>
          <dt>Resource requirements</dt><dd>{entry.resource_requirements.join(", ") || "None"}</dd></dl>
        <RetainedFileControls source={source} entry={entry} preview={preview} locked={locked} onDownload={onDownload} onPreview={onPreview}/>
      </details>)}
    </details>}
    {writable && source.reconciliation === "unreconciled" && <form onSubmit={e => { e.preventDefault(); onReconcile(source, coverage); }}>
      <fieldset disabled={locked || mutationPending}><legend>Reconcile this revision</legend>
        <label>Coverage evidence<textarea required rows={4} maxLength={8192} value={coverage} onChange={e => setCoverage(e.target.value)}/></label>
        <p className="procedure-muted">Describe how the normalized SOP and instructions cover the retained originals.</p>
        <button type="submit" disabled={!coverage.trim()}>Review reconciliation</button>
      </fieldset>
    </form>}
    {source.reconciliation !== "unreconciled" && (writable || !supportsV2) && <details><summary>{writable ? "Advanced publication controls" : "Advanced publication lookup"}</summary>
      <form onSubmit={e => { e.preventDefault(); if (writable && !mutationPending) onPublication(source, selectors, true); }}>
        <fieldset disabled={locked}><legend>Exact publication inputs</legend>
          <label>Runtime draft and retained manifest JSON<textarea rows={10} spellCheck={false} value={selectors} onChange={e => setSelectors(e.target.value)}/></label>
          <p className="procedure-muted">{writable
            ? "Publishing requires the owner’s reviewed source and manifest selection. Enter the exact Runtime draft and compiled version here."
            : "Enter the exact compiled pin to read a publication for this source revision."}</p>
          <div className="procedure-actions">
            {writable && <button type="submit" disabled={mutationPending}>Review publication</button>}
            {!supportsV2 && <button type="button" onClick={() => onPublication(source, selectors, false)}>Read publication by exact pin</button>}
            <a href="/workspace">Open Runtime workspace</a>
          </div>
        </fieldset>
      </form>
    </details>}
  </section>;
}

const eligibilityLabels = {
  eligible: "Eligible executable under the owner’s current selection",
  source_superseded: "Historical publication · source revision superseded",
  selection_unavailable: "Retained publication · no active owner selection for this source",
  selection_mismatch: "Retained publication · outside the current owner selection",
};

function DisplayPublication({ publication, eligibility, unavailable, onCopy }: {
  publication: ProcedurePublication;
  eligibility?: ProcedurePublicationEligibility | null;
  unavailable?: boolean;
  onCopy: (selection: Record<string, unknown>) => void;
}) {
  return <>
    <p>Runtime version <strong>{publication.version}</strong></p>
    {eligibility && <p>{eligibilityLabels[eligibility.state]}</p>}
    {unavailable && <p className="procedure-muted">The owner could confirm the publication but did not provide current eligibility.</p>}
    <details><summary>Exact publication evidence</summary>
      <ExactReference reference={publication.publicationRef}/>
      {eligibility && <p>Eligibility observed <time dateTime={new Date(eligibility.observedAtMs).toISOString()}>{new Date(eligibility.observedAtMs).toLocaleString()}</time></p>}
      <pre>{JSON.stringify(publication.selection, null, 2)}</pre>
      <button type="button" onClick={() => onCopy(publication.selection)}>Copy exact selection</button>
    </details>
    <a href="/hub/cases">Open Cases</a>
  </>;
}

function orderedJSON(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(orderedJSON);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([name, field]) => [name, orderedJSON(field)]));
  }
  return value;
}

function Comparison({ comparison }: { comparison: ProcedureSourceComparison }) {
  const { selected, catalogHead } = comparison;
  const changed = (a: unknown, b: unknown) => JSON.stringify(orderedJSON(a)) !== JSON.stringify(orderedJSON(b));
  const groups = [
    { label: "Normalized SOP", before: selected.semanticContent, after: catalogHead.semanticContent },
    { label: "Original files and asserted provenance", before: { author: selected.originalAuthor, files: selected.originals },
      after: { author: catalogHead.originalAuthor, files: catalogHead.originals } },
    { label: "Instructions and bindings", before: selected.instructions, after: catalogHead.instructions },
  ];
  return <section className="procedure-panel" aria-label="Exact source comparison">
    <h2>Revision comparison</h2>
    <p>Selected revision {selected.source_version} and catalog head revision {catalogHead.source_version}.</p>
    {groups.map(group => <details key={group.label}>
      <summary>{group.label} · {changed(group.before, group.after) ? "Changed" : "Same"}</summary>
      <div className="procedure-fields">
        <div><h3>Selected revision</h3><pre>{JSON.stringify(group.before, null, 2)}</pre></div>
        <div><h3>Catalog head</h3><pre>{JSON.stringify(group.after, null, 2)}</pre></div>
      </div>
    </details>)}
  </section>;
}

export function ProcedureWorkspace(props: ProcedureWorkspaceProps) {
  const {
    status, namespace, store, maxRequestBytes, supportsV2 = false, pending = [], busy, message, catalog, hasMore, source, sourceWritable, history, review, receipt,
    lookupPublication, publications, publicationEligibility, eligibilityUnavailable, preview, comparison, canCompare,
    recoveryId, onRefresh, onCatalog, onSelect, onHistory, onDownload, onPreview, onCompare, onLoadPublications,
    onReadPublication, authorProfile, onCheckAuthorAccess, onAuthor, onReconcile, onPublication,
    onApply, onDiscardReview, onRecoveryId, onRecover, onRetry, onCopyPublication,
  } = props;
  const [draft, setDraft] = useState<ProcedureAuthor | null>(null);
  const locked = status !== "local" || busy || review !== null;
  const authorMode = draft?.mode === "create" || draft?.mode === "import" ? draft.mode : null;
  const profile = authorMode && authorProfile?.mode === authorMode && authorProfile.procedureId === draft?.procedureId
    ? authorProfile.selection : null;
  const visibleHistory = history?.procedureId === source?.procedure_id ? history : null;
  const editTargetChanged = draft?.mode === "revise" && (!sourceWritable || draft.retainedSource?.source_ref.sha256 !== source?.source_ref.sha256);
  const targetPending = (procedureId: unknown, reviewingId?: string) =>
    pending.some(command => command.procedureId === procedureId && command.id !== reviewingId);
  const replacementMissing = draft?.originalReplacement !== undefined
    && draft.originalReplacement.length + draft.originals.length === 0;

  function begin(mode: ProcedureAuthor["mode"]) {
    const retainedSource = mode === "revise" ? source || undefined : undefined;
    setDraft({
      mode, procedureId: retainedSource?.procedure_id || "",
      content: retainedSource ? JSON.stringify(retainedSource.semanticContent, null, 2) : emptySopContent,
      assertedAuthor: retainedSource?.originalAuthor ?? "", originals: [], instructions: [], keepInstructions: true, retainedSource,
      ...(supportsV2 && { displayMetadata: retainedSource?.displayMetadata ?? { title: "" } }),
    });
  }
  function patchDraft(fields: Partial<ProcedureAuthor>) {
    setDraft(current => current && { ...current, ...fields });
  }

  return <main className="procedure-workspace">
    <header className="procedure-title-row procedure-heading">
      <div><h1>SOPs</h1><p>Author and review SOPs, with exact source and original-file history.</p></div>
      <div className="procedure-actions"><a href="/workspace">Process workspace</a><button type="button" disabled={busy} onClick={onRefresh}>Refresh status</button></div>
    </header>
    <p className="procedure-status" role="status" aria-live="polite">{message}</p>
    {status === "local" && <>
      <details className="procedure-scope"><summary>Owner scope · {namespace}</summary>{store && <dl className="procedure-meta">
        <dt>Store</dt><dd>{store.store_id}</dd><dt>Dataset</dt><dd>{store.dataset_epoch}</dd><dt>Activation</dt><dd>{store.activation_id}</dd>
      </dl>}</details>
      <div className="procedure-layout">
        <section className="procedure-panel" aria-label="Procedure catalog">
          <h2>Catalog</h2>
          <button type="button" disabled={locked} onClick={() => onCatalog(false)}>{catalog ? "Refresh catalog" : "Load catalog"}</button>
          {catalog?.length === 0 && <p className="procedure-muted">No Procedures in this namespace.</p>}
          {!!catalog?.length && <ul className="procedure-catalog">
            {catalog.map(row => <li key={row.procedure_id}><button type="button" disabled={locked}
              aria-current={source?.source_ref.sha256 === row.source_ref.sha256 ? "true" : undefined}
              onClick={() => onSelect(row, "catalog")}>
              <strong>{row.displayMetadata?.title ?? row.procedure_id}</strong><span>Revision {row.source_version} · {stateLabels[row.reconciliation]}</span>
            </button></li>)}
          </ul>}
          {hasMore && <button type="button" disabled={locked} onClick={() => onCatalog(true)}>Load more</button>}
        </section>
        <div className="procedure-main">
          {pending.length > 0 && <section className="procedure-panel" aria-label="Pending SOP actions">
            <h2>Pending SOP actions</h2>
            {pending.map(command => <div key={command.id} className="procedure-title-row">
              <p>{command.procedureId} · awaiting confirmation</p>
              <div className="procedure-actions">
                <button type="button" disabled={busy || !supportsV2} onClick={() => onRecover(command.id)}>Check result</button>
                <button type="button" disabled={busy || review !== null} onClick={() => onRetry(command.id)}>Continue original Apply</button>
              </div>
            </div>)}
            {!supportsV2 && <p className="procedure-muted">Read-only result lookup requires Procedure v2.</p>}
            <p className="procedure-muted">Continuing may complete the original reviewed action.</p>
          </section>}
          <div className="procedure-actions">
            <button type="button" disabled={locked} onClick={() => begin("create")}>New Procedure</button>
            <button type="button" disabled={locked} onClick={() => begin("import")}>Import SOP</button>
          </div>
          {draft && <form className="procedure-panel" onSubmit={event => {
            event.preventDefault();
            if (locked || editTargetChanged || replacementMissing || profile === "owner-approval-needed" || targetPending(draft.procedureId)) return;
            if (hasSopSchemaIssues(draft.content)) {
              event.currentTarget.querySelector<HTMLElement>("[data-invalid-sop-schema]")?.focus();
              return;
            }
            onAuthor(draft);
          }}>
            <h2>{draft.mode === "revise" ? "Edit source revision" : draft.mode === "import" ? "Import SOP" : "New Procedure"}</h2>
            <fieldset className="procedure-form-frame" disabled={locked}>
              <label>Procedure ID<input required readOnly={draft.mode === "revise"} maxLength={64} pattern={"[a-z][a-z0-9._\\-]{0,63}"} value={draft.procedureId} onChange={e => patchDraft({ procedureId: e.target.value })}/></label>
              {authorMode && onCheckAuthorAccess && <div>
                <button type="button" disabled={!/^[a-z][a-z0-9._-]{0,63}$/.test(draft.procedureId)}
                  onClick={() => onCheckAuthorAccess(authorMode, draft.procedureId)}>Check Wallet profile</button>
                <p className="procedure-muted" role="status">
                  {profile === "profile-selected" ? "The selected Wallet profile includes this action for this ID. Apply checks current native authority."
                    : profile === "owner-approval-needed" ? `Ask the Runtime owner to approve ${authorMode === "create" ? "creation" : "import"} for this exact ID and select the updated Wallet profile. Then refresh status.`
                      : "The Runtime owner selects exact IDs separately for creating and importing SOPs."}
                </p>
              </div>}
              {draft.displayMetadata && <div className="procedure-fields">
                <label>Title<input required={draft.mode !== "revise" || Boolean(draft.retainedSource?.displayMetadata || draft.displayMetadata.summary)} maxLength={120}
                  value={draft.displayMetadata.title} onChange={event => patchDraft({ displayMetadata: {
                    ...draft.displayMetadata, title: event.target.value,
                  } })}/></label>
                <label>Summary<textarea rows={2} maxLength={1000} value={draft.displayMetadata.summary ?? ""}
                  onChange={event => patchDraft({ displayMetadata: {
                    title: draft.displayMetadata?.title ?? "", summary: event.target.value,
                  } })}/></label>
              </div>}
              {draft.retainedSource && <p className="procedure-muted">Based on revision {draft.retainedSource.source_version} · <code>{draft.retainedSource.source_ref.sha256}</code></p>}
              <SopContentEditor content={draft.content} lockedId={draft.mode === "revise"} onChange={content => patchDraft({ content })}/>
              {draft.retainedSource?.source_mode === "imported" && (supportsV2 ? <fieldset>
                <legend>Original files for this revision</legend>
                <label className="procedure-check">
                  <input type="checkbox" checked={draft.originalReplacement !== undefined} onChange={event => patchDraft({
                    originalReplacement: event.target.checked ? draft.retainedSource?.originals.map(entry => entry.name) ?? [] : undefined,
                    originals: [],
                  })}/>
                  Replace or amend the original files
                </label>
                {draft.originalReplacement !== undefined && <>
                  <p className="procedure-muted">Select original files to retain in the new revision. Earlier revisions keep their original files.</p>
                  {draft.retainedSource.originals.map(entry => <label key={entry.name} className="procedure-check">
                    <input type="checkbox" checked={draft.originalReplacement?.includes(entry.name) ?? false}
                      onChange={event => patchDraft({ originalReplacement: event.target.checked
                        ? [...(draft.originalReplacement ?? []), entry.name]
                        : draft.originalReplacement?.filter(name => name !== entry.name) ?? [],
                      })}/>
                    Keep {entry.name}
                  </label>)}
                </>}
              </fieldset> : <p className="procedure-muted">Replacing originals requires Procedure v2. You can still revise the SOP content and instructions.</p>)}
              {(draft.mode === "import" || draft.originalReplacement !== undefined) && <>
                <p className="procedure-muted">Review the normalized SOP against the submitted original files. The imported source will require reconciliation.</p>
                <label>Asserted original author URI <span className="procedure-muted">(optional)</span>
                  <input maxLength={384} value={draft.assertedAuthor} onChange={e => patchDraft({ assertedAuthor: e.target.value })}/>
                </label>
                <Uploads kind="originals" entries={draft.originals} onChange={originals => patchDraft({ originals })}/>
              </>}
              {!!draft.retainedSource?.instructions.length && <label className="procedure-check">
                <input type="checkbox" checked={draft.keepInstructions} onChange={e => patchDraft({ keepInstructions: e.target.checked })}/>
                Keep the {draft.retainedSource.instructions.length} retained instruction files
              </label>}
              <Uploads kind="instructions" entries={draft.instructions} onChange={instructions => patchDraft({ instructions })}/>
              {maxRequestBytes && <p className="procedure-muted">The reviewed request is limited to {(maxRequestBytes / 1024).toLocaleString()} KiB, including encoded files.</p>}
              {editTargetChanged && <p className="procedure-muted">Open this draft’s current source in the catalog before preparing a revision.</p>}
              {targetPending(draft.procedureId) && <p className="procedure-muted">Check the pending action for this SOP before reviewing another change.</p>}
              {replacementMissing && <p className="procedure-muted">Keep or upload at least one original file for this revision.</p>}
              <div className="procedure-actions">
                <button type="submit" disabled={editTargetChanged || replacementMissing || profile === "owner-approval-needed"
                  || targetPending(draft.procedureId) || draft.mode === "import" && draft.originals.length === 0}>
                  {draft.mode === "revise" ? "Review source revision" : draft.mode === "import" ? "Review import" : "Review save"}
                </button>
                <button type="button" onClick={() => setDraft(null)}>Close editor</button>
              </div>
            </fieldset>
          </form>}
          {source && <>
            <StoredSource key={source.source_ref.sha256} source={source} writable={sourceWritable} locked={locked}
              mutationPending={targetPending(source.procedure_id)} supportsV2={supportsV2} preview={preview}
              onEdit={() => begin("revise")} onReconcile={onReconcile} onPublication={onPublication} onDownload={onDownload} onPreview={onPreview}/>
            {supportsV2 && onLoadPublications && onReadPublication && <section className="procedure-panel" aria-label="Executable publications">
              <h2>Executable publications</h2>
              <p className="procedure-muted">Publication history belongs to this exact source revision. New publication requires the owner’s selected source and manifest.</p>
              <button type="button" disabled={locked} onClick={() => onLoadPublications(source, false)}>{publications ? "Refresh publications" : "Load publications"}</button>
              {publications?.unavailable && <p className="procedure-muted">Publication listing is unavailable for this source and access scope.</p>}
              {publications && !publications.unavailable && publications.rows.length === 0 && <p>No executable publications for this revision.</p>}
              {!!publications?.rows.length && <ul className="procedure-catalog">
                {publications.rows.map(row => <li key={row.bindingRef.sha256}>
                  <button type="button" disabled={locked} aria-current={lookupPublication?.publicationRef.sha256 === row.bindingRef.sha256 ? "true" : undefined}
                    onClick={() => onReadPublication(source, row)}>
                    <strong>Runtime version {row.pin.process_version}</strong>
                    <span>Published <time dateTime={new Date(row.publishedAtMs).toISOString()}>{new Date(row.publishedAtMs).toLocaleString()}</time></span>
                  </button>
                </li>)}
              </ul>}
              {publications?.hasMore && <button type="button" disabled={locked} onClick={() => onLoadPublications(source, true)}>Load more publications</button>}
            </section>}
            <section className="procedure-panel" aria-label="Source revision history">
              <h2>Revision history</h2>
              <div className="procedure-actions">
                <button type="button" disabled={locked} onClick={() => onHistory(source, false)}>{visibleHistory ? "Refresh history" : "Load history"}</button>
                {canCompare && onCompare && <button type="button" disabled={locked} onClick={() => onCompare(source)}>Compare with catalog head</button>}
              </div>
              {!!visibleHistory?.rows.length && <ol className="procedure-history">
                {visibleHistory.rows.map(row => <li key={row.source_ref.revisionId}>
                  <button type="button" disabled={locked} aria-current={row.source_ref.sha256 === source.source_ref.sha256 ? "true" : undefined}
                    onClick={() => onSelect(row, "history")}>
                    <strong>Revision {row.source_version}</strong> · {stateLabels[row.reconciliation]}
                  </button>
                  <code>{row.source_ref.sha256}</code>
                </li>)}
              </ol>}
              {visibleHistory?.hasMore && <button type="button" disabled={locked} onClick={() => onHistory(source, true)}>Load more revisions</button>}
            </section>
            {comparison && <Comparison comparison={comparison}/>}
          </>}
          {review && <section className="procedure-panel procedure-review" aria-label="Sealed Procedure review">
            <h2>{labels[review.operation]}</h2>
            <dl className="procedure-meta"><dt>Review ID</dt><dd><code>{review.id}</code></dd>
              <dt>Command ID</dt><dd>{review.request_id}</dd><dt>Command SHA-256</dt><dd><code>{review.command_sha256}</code></dd>
              <dt>Namespace</dt><dd>{review.namespace}</dd><dt>Activation</dt><dd>{review.store.activation_id}</dd>
              <dt>Review expires</dt><dd><time dateTime={new Date(review.expires_at_ms).toISOString()}>{new Date(review.expires_at_ms).toLocaleString()}</time></dd>
            </dl>
            {typeof review.payload.display_metadata === "object" && review.payload.display_metadata !== null
              && "title" in review.payload.display_metadata && typeof review.payload.display_metadata.title === "string"
              && <p><strong>Title</strong> {review.payload.display_metadata.title}</p>}
            {review.attachments.length > 0 && <ul className="procedure-attachments">{review.attachments.map(file => <li key={file.kind + ":" + file.name}>
              <strong>{file.name}</strong> · {file.kind} · {file.media_type} · {file.byte_length.toLocaleString()} bytes
              <code>{file.sha256}</code>
            </li>)}</ul>}
            <details><summary>Reviewed values and exact references</summary><pre>{JSON.stringify(review.payload, null, 2)}</pre></details>
            <div className="procedure-actions">
              <button type="button" disabled={busy || targetPending(review.payload.procedure_id, review.id)} onClick={() => onApply(review.id)}>Apply reviewed action</button>
              <button type="button" disabled={busy} onClick={onDiscardReview}>Discard review</button>
            </div>
          </section>}
          {receipt && <section className="procedure-panel" aria-label="Procedure receipt">
            <h2>{receipt.publication ? "Publication receipt" : "Source receipt"}</h2>
            <p className="procedure-muted">{receipt.continued ? "Continued command" : receipt.recovered ? "Recovered command" : "Command"} <code>{receipt.requestId}</code></p>
            {receipt.source && <><p>Revision {receipt.source.source_version} · {stateLabels[receipt.source.reconciliation]}</p>
              <ExactReference reference={receipt.source.source_ref}/>
              <button type="button" disabled={locked} onClick={() => receipt.source && onSelect(receipt.source, "receipt")}>Open stored revision</button>
            </>}
            {receipt.publication && <DisplayPublication publication={receipt.publication} onCopy={onCopyPublication}/>}
          </section>}
          {lookupPublication && <section className="procedure-panel" aria-label="Retained publication"><h2>Retained publication</h2>
            <DisplayPublication publication={lookupPublication} eligibility={publicationEligibility} unavailable={eligibilityUnavailable} onCopy={onCopyPublication}/>
          </section>}
          <details className="procedure-panel" open={recoveryId ? true : undefined}>
            <summary>Recover a reviewed command</summary>
            <form onSubmit={e => { e.preventDefault(); onRecover(recoveryId); }}>
              <label>Retained review ID<input required disabled={busy} maxLength={48} value={recoveryId} onChange={e => onRecoveryId(e.target.value)}/></label>
              <div className="procedure-actions">
                <button type="submit" disabled={busy || !supportsV2 || !/^[a-f0-9]{48}$/.test(recoveryId)}>Check exact result</button>
                <button type="button" disabled={busy || review !== null || !/^[a-f0-9]{48}$/.test(recoveryId)} onClick={() => onRetry(recoveryId)}>Continue original Apply</button>
              </div>
              {!supportsV2 && <p className="procedure-muted">Read-only result lookup requires a configured Procedure v2 owner.</p>}
              <p className="procedure-muted">Checking the result only reads the owner’s receipt. Continuing may complete the original reviewed action.</p>
            </form>
          </details>
        </div>
      </div>
    </>}
  </main>;
}
