"use client";

import {useState, type FormEvent} from "react";

type Role = {role: string; step_id: string; adapter_id: string};
export type CaseRoleEvidenceOptions = {
  procedureId: string;
  sourceRevision: number;
  optionsRef: string;
  rows: Role[];
  complete: boolean;
  schemas: {id: string; sha256: string; label: string}[];
  outputKinds: string[];
};
export type CaseRoleEvidenceDraft = {optionsRef: string; selection: Role; schema: {id: string; sha256: string}; outputName: string; bindingName: string};
type RoleReview = {reviewId: string; state: "prepared" | "applying" | "unknown" | "absent" | "complete" | "declined" | "retired";
  role: Role; outputs: Record<string, string>; responseSchema: {id: string; sha256: string};
  procedureId: string; sourceRevision: number; caseVersion: number; artifactRef?: {object_revision: number}};
type ReviewAction = "apply" | "decline" | "recover" | "retry";
const field = "[A-Za-z0-9][A-Za-z0-9._:\\-]{0,127}";
const roleKey = (row: Role) => JSON.stringify([row.role, row.step_id, row.adapter_id]);
const schemaKey = (row: {id: string; sha256: string}) => JSON.stringify([row.id, row.sha256]);

export function CaseRoleEvidenceReview({options, review, disabled, canApply, caseVersion, onPrepare, onReview}: {
  options: CaseRoleEvidenceOptions | null; review: RoleReview | null; disabled: boolean; canApply: boolean; caseVersion: number;
  onPrepare: (draft: CaseRoleEvidenceDraft) => void; onReview: (operation: ReviewAction, reviewId: string) => void;
}) {
  const [pickedRole, setPickedRole] = useState("");
  const [pickedSchema, setPickedSchema] = useState("");
  const [outputName, setOutputName] = useState("");
  const [bindingName, setBindingName] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [previousReview, setPreviousReview] = useState<string | null>(null);
  const selection = options?.rows.find(row => roleKey(row) === pickedRole);
  const schema = options?.schemas.find(row => schemaKey(row) === pickedSchema);

  function prepare(event: FormEvent) {
    event.preventDefault();
    if (options && selection && schema) onPrepare({optionsRef: options.optionsRef, selection,
      schema: {id: schema.id, sha256: schema.sha256}, outputName, bindingName});
  }

  if (review && previousReview !== review.reviewId && review.state !== "declined" && review.state !== "retired") {
    return <section className="zenith-case-role-review">
      <h4>{review.state === "complete" ? "Procedure role evidence recorded" : "Review Procedure role evidence"}</h4>
      <dl>
        <dt>SOP</dt><dd>{review.procedureId} · Revision {review.sourceRevision}</dd>
        <dt>Role</dt><dd>{review.role.role}</dd>
        <dt>SOP step</dt><dd>{review.role.step_id}</dd>
        <dt>Installed adapter</dt><dd>{review.role.adapter_id}</dd>
        <dt>Response schema</dt><dd>{options?.schemas.find(row => schemaKey(row) === schemaKey(review.responseSchema))?.label ?? review.responseSchema.id}</dd>
        {Object.entries(review.outputs).map(([output, target]) => <div key={output}><dt>{output}</dt><dd>{target}</dd></div>)}
      </dl>
      {review.state === "prepared" ? <div>
        <button type="button" disabled={disabled || !canApply} onClick={() => onReview("apply", review.reviewId)}>Record role evidence</button>{" "}
        <button type="button" disabled={disabled} onClick={() => {
          const [output, binding] = Object.entries(review.outputs)[0];
          setPickedRole(roleKey(review.role)); setPickedSchema(schemaKey(review.responseSchema));
          setOutputName(output); setBindingName(binding); setFormOpen(true);
          onReview("decline", review.reviewId);
        }}>Edit role evidence</button>
      </div> : null}
      {["applying", "unknown", "absent"].includes(review.state) ? <div>
        <p role="status">{review.state === "absent" ? "The owner has no result for this review yet." : "The role result is pending confirmation."}</p>
        <button type="button" disabled={disabled} onClick={() => onReview("recover", review.reviewId)}>Check original role result</button>{" "}
        {review.state === "absent" && canApply && caseVersion === review.caseVersion ?
          <button type="button" disabled={disabled} onClick={() => onReview("retry", review.reviewId)}>Retry this role review</button> : null}
      </div> : null}
      {review.state === "complete" ? <p role="status">The owner must select this revision for a handling node before it can be used in proposal review.</p> : null}
      {review.state === "complete" && options ? <button type="button" disabled={disabled} onClick={() => {
        setPickedRole(""); setPickedSchema(""); setOutputName(""); setBindingName("");
        setPreviousReview(review.reviewId); setFormOpen(true);
      }}>Author another role</button> : null}
    </section>;
  }
  if (!options) return review?.state === "retired" ? <p role="status">The owner confirmed this review was absent after the Case changed.</p> : null;
  return <details className="zenith-case-role-review" open={formOpen} onToggle={event => setFormOpen(event.currentTarget.open)}>
    <summary>Author Procedure role evidence</summary>
    {review?.state === "retired" ? <p role="status">The owner confirmed this review was absent after the Case changed.</p> : null}
    {!options.rows.length ? <p>No eligible role, step, and adapter combinations are available for {options.procedureId}.</p> :
      <form onSubmit={prepare}>
        <p>{options.procedureId} · Revision {options.sourceRevision}</p>
        {!options.complete ? <p>Showing the first 128 verified role and step combinations.</p> : null}
        <label>SOP role and step <select value={pickedRole} onChange={event => setPickedRole(event.currentTarget.value)} required disabled={disabled}>
          <option value="">Choose a role and step</option>
          {options.rows.map(row => <option key={roleKey(row)} value={roleKey(row)}>{row.role} · {row.step_id} · {row.adapter_id}</option>)}
        </select></label>
        <label>Response schema <select value={pickedSchema} onChange={event => setPickedSchema(event.currentTarget.value)} required disabled={disabled}>
          <option value="">Choose a response schema</option>
          {options.schemas.map(row => <option key={schemaKey(row)} value={schemaKey(row)}>{row.label}</option>)}
        </select></label>
        <label>Output name <input value={outputName} onChange={event => setOutputName(event.currentTarget.value)} required pattern={field} maxLength={128} disabled={disabled}/></label>
        <label>Output evidence kind <select value={bindingName} onChange={event => setBindingName(event.currentTarget.value)} required disabled={disabled}>
          <option value="">Choose an evidence kind</option>
          {options.outputKinds.map(kind => <option key={kind} value={kind}>{kind.replaceAll("-", " ")}</option>)}
        </select></label>
        <button type="submit" disabled={disabled || !selection || !schema}>Review role evidence</button>
      </form>}
  </details>;
}
