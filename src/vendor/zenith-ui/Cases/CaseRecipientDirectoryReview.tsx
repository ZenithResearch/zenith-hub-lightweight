"use client";

import {useId, useState, type FormEvent} from "react";

type Recipient = {iri: string; type: "zn:Entity" | "zn:Person" | "zn:Agent"};
type Entry = Recipient & {key: number; role: string};
export type RecipientDirectoryDraft = {
  directory_id: string;
  entities: Recipient[];
  roles: {role_id: string; entities: Recipient[]}[];
  routes: [];
  source_refs: [];
};
type DirectoryReview = {reviewId: string; state: "prepared" | "applying" | "unknown" | "absent" | "complete" | "declined" | "retired";
  content: RecipientDirectoryDraft; caseVersion: number; artifactRef?: {object_revision: number};
  directoryFence?: "retained_directory_identity" | "advanced_case_version"};
type DirectoryReviewAction = "apply" | "decline" | "recover" | "retry";
const recipientTypes = {"zn:Entity": "Entity", "zn:Person": "Person", "zn:Agent": "Agent"};
const makeRow = (key: number): Entry => ({key, iri: "", type: "zn:Entity", role: ""});
const identifier = "[a-z0-9][a-z0-9._\\-]{0,127}";

export function CaseRecipientDirectoryReview({review, active, disabled, caseVersion, onPrepare, onReview}: {
  review: DirectoryReview | null; active: boolean; disabled: boolean; caseVersion: number;
  onPrepare: (draft: RecipientDirectoryDraft) => void;
  onReview: (operation: DirectoryReviewAction, reviewId: string) => void;
}) {
  const heading = useId();
  const [directoryId, setDirectoryId] = useState("");
  const [entries, setEntries] = useState<Entry[]>([makeRow(0)]);
  const [error, setError] = useState("");
  const [nextKey, setNextKey] = useState(1);
  const [previousReview, setPreviousReview] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  function update(entry: Entry, change: Partial<Pick<Entry, "iri" | "type" | "role">>) {
    setEntries(rows => rows.map(row => row.key === entry.key ? {...row, ...change} : row));
  }

  function prepare(event: FormEvent) {
    event.preventDefault();
    const recipients = entries.map(({iri, type}) => ({iri: iri.trim(), type}));
    if (new Set(recipients.map(row => row.iri)).size !== recipients.length) {
      setError("Enter each recipient identity once.");
      return;
    }
    const roles = new Map<string, Recipient[]>();
    entries.forEach(({role}, index) => {
      if (role) roles.set(role, [...(roles.get(role) ?? []), recipients[index]]);
    });
    setError("");
    onPrepare({directory_id: directoryId, entities: recipients, roles: [...roles].map(([role_id, entities]) => ({role_id, entities})),
      routes: [], source_refs: []});
  }

  function edit(original: DirectoryReview) {
    setDirectoryId(original.content.directory_id);
    setEntries(original.content.entities.map((recipient, key) => ({...recipient, key,
      role: original.content.roles.find(role => role.entities.some(entity => entity.iri === recipient.iri))?.role_id ?? ""})));
    setNextKey(original.content.entities.length);
    setFormOpen(true);
    onReview("decline", original.reviewId);
  }

  if (review && review.reviewId !== previousReview && review.state !== "declined" && review.state !== "retired") {
    const showOriginal = ["applying", "unknown", "absent"].includes(review.state);
    return <section aria-labelledby={heading} className="zenith-case-recipient-directory">
      <h4 id={heading}>{review.state === "complete" ? "Recipient directory recorded" : "Review recipient directory"}</h4>
      <p>{review.content.directory_id}{review.artifactRef ? ` · Revision ${review.artifactRef.object_revision}` : ""}</p>
      <ul>{review.content.entities.map(row => <li key={row.iri}>{recipientTypes[row.type]} · {row.iri}</li>)}</ul>
      {review.content.roles.length ? <dl>{review.content.roles.map(row => <div key={row.role_id}>
        <dt>{row.role_id}</dt><dd>{row.entities.map(entity => entity.iri).join(", ")}</dd>
      </div>)}</dl> : null}
      {review.state === "prepared" ? <div>
        <button type="button" onClick={() => onReview("apply", review.reviewId)} disabled={disabled || !active}>Record recipient directory</button>{" "}
        <button type="button" onClick={() => edit(review)} disabled={disabled}>Back to edit</button>
      </div> : null}
      {review.state === "complete" && active ? <button type="button" disabled={disabled} onClick={() => {
        setDirectoryId(""); setEntries([makeRow(0)]); setNextKey(1); setPreviousReview(review.reviewId); setFormOpen(true);
      }}>Create another directory</button> : null}
      {showOriginal ? <div>
        {review.state === "absent" ? <p role="status">The owner has no result for this review yet.</p> :
          <p role="status">The directory result is pending confirmation.</p>}
        <button type="button" onClick={() => onReview("recover", review.reviewId)} disabled={disabled}>Check original directory result</button>{" "}
        {review.state === "absent" && active && caseVersion === review.caseVersion ?
          <button type="button" onClick={() => onReview("retry", review.reviewId)} disabled={disabled}>Retry this review</button> : null}
      </div> : null}
    </section>;
  }
  if (!active) return null;
  return <details className="zenith-case-recipient-directory" open={formOpen} onToggle={event => setFormOpen(event.currentTarget.open)}>
    <summary>Create a recipient directory</summary>
    {review?.state === "retired" ? <p role="status">{review.directoryFence === "retained_directory_identity"
      ? "The owner confirmed this review did not record a directory. That directory ID is already in use."
      : "The owner confirmed this review did not record a directory before the Case changed."}</p> : null}
    <form onSubmit={prepare}>
      <p>Add the people and agents available to this Case. Route selection remains a separate owner setup.</p>
      <label>Directory ID <input required pattern={identifier} maxLength={128} value={directoryId}
        onChange={event => setDirectoryId(event.currentTarget.value)} /></label>
      {entries.map((entry, index) => <fieldset key={entry.key} disabled={disabled}>
        <legend>Recipient {index + 1}</legend>
        <label>Identity URI <input required pattern="[A-Za-z][A-Za-z0-9+\.\-]*:.+" maxLength={256}
          value={entry.iri} onChange={event => update(entry, {iri: event.currentTarget.value})} /></label>
        <label> Type <select value={entry.type} onChange={event => update(entry, {type: event.currentTarget.value as Recipient["type"]})}>
          {Object.entries(recipientTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label> Role ID (optional) <input value={entry.role} pattern={identifier} maxLength={128}
          onChange={event => update(entry, {role: event.currentTarget.value})} /></label>
        {entries.length > 1 ? <button type="button" onClick={() => setEntries(rows => rows.filter(row => row.key !== entry.key))}>Remove recipient</button> : null}
      </fieldset>)}
      {error ? <p role="alert">{error}</p> : null}
      <button type="button" disabled={disabled || entries.length >= 24} onClick={() => {
        setEntries(rows => [...rows, makeRow(nextKey)]); setNextKey(nextKey + 1);
      }}>Add recipient</button>{" "}
      <button type="submit" disabled={disabled}>Review directory</button>
    </form>
  </details>;
}
