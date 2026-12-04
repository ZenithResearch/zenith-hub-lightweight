"use client";

import {useId, type ReactNode} from "react";

/** The selector passes through the caller's complete immutable Service reference. */
export type CasePlanningEvidenceRef = {
  store_id: string;
  dataset_epoch: string;
  object_id: string;
  object_revision: number;
  sha256: string;
};

export type CaseRecipientDirectory<Ref extends CasePlanningEvidenceRef> = {
  ref: Ref;
  directory_id: string;
  entity_count: number;
  role_count: number;
  route_count: number;
};

export type CaseAuthoredRoleEvidence<Ref extends CasePlanningEvidenceRef> = {
  ref: Ref;
  source_kind: "sop" | "manifest";
  role_id: string;
  step_id: string;
};

export type CasePlanningEvidencePage<Row> =
  | {state: "loading"}
  | {state: "blocked"; reason: "access-required" | "setup-required" | "unavailable"}
  | {state: "ready"; rows: readonly Row[]; nextCursor: string | null; loadingMore?: boolean; moreUnavailable?: boolean};

export type CaseRoleAdmission<Ref extends CasePlanningEvidenceRef> = {
  ref: Ref;
  state: "checking" | "current" | "not-current" | "unavailable";
};

export type CasePlanningEvidencePickerProps<Ref extends CasePlanningEvidenceRef> = {
  directories: CasePlanningEvidencePage<CaseRecipientDirectory<Ref>>;
  roles: CasePlanningEvidencePage<CaseAuthoredRoleEvidence<Ref>>;
  selectedDirectory: Ref | null;
  selectedRole: Ref | null;
  roleAdmission?: CaseRoleAdmission<Ref> | null;
  readOnly?: boolean;
  onDirectory: (ref: Ref | null) => void;
  onRole: (ref: Ref | null) => void;
  onNextDirectories?: (cursor: string) => void;
  onNextRoles?: (cursor: string) => void;
};

const blocked = {
  "access-required": "The owner has not granted access to this evidence.",
  "setup-required": "The owner connection needs setup before this evidence can be read.",
  "unavailable": "This evidence could not be read. Refresh the Case to try again.",
};

const admissionStatus = {
  "checking": "Checking current role admission…",
  "current": "The owner confirmed current admission for this role evidence.",
  "not-current": "This role evidence has no current owner admission.",
  "unavailable": "Current role admission could not be checked.",
};

function sameRef(left: CasePlanningEvidenceRef, right: CasePlanningEvidenceRef | null | undefined) {
  return right != null && left.store_id === right.store_id && left.dataset_epoch === right.dataset_epoch
    && left.object_id === right.object_id && left.object_revision === right.object_revision && left.sha256 === right.sha256;
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function directoryLabel<Ref extends CasePlanningEvidenceRef>(row: CaseRecipientDirectory<Ref>) {
  return `${row.directory_id} · Revision ${row.ref.object_revision} · ${plural(row.entity_count, "entity", "entities")} · `
    + `${plural(row.role_count, "role", "roles")} · ${plural(row.route_count, "route", "routes")}`;
}

function roleLabel<Ref extends CasePlanningEvidenceRef>(row: CaseAuthoredRoleEvidence<Ref>) {
  return `${row.role_id} · Step ${row.step_id} · ${row.source_kind === "sop" ? "SOP" : "Manifest"} evidence · Revision ${row.ref.object_revision}`;
}

function EvidenceChoices<Ref extends CasePlanningEvidenceRef, Row extends {ref: Ref}>({
  title, selectLabel, page, rowLabel, emptyText, moreLabel, selected, readOnly, onSelect, onNextPage, selectionDetail,
}: {
  title: string;
  selectLabel: string;
  page: CasePlanningEvidencePage<Row>;
  rowLabel: (row: Row) => string;
  emptyText: string;
  moreLabel: string;
  selected: Ref | null;
  readOnly: boolean;
  onSelect: (ref: Ref | null) => void;
  onNextPage?: (cursor: string) => void;
  selectionDetail?: (ref: Ref) => ReactNode;
}) {
  const heading = useId();
  const busy = page.state === "loading" || (page.state === "ready" && Boolean(page.loadingMore));
  if (page.state !== "ready") return <section aria-labelledby={heading} aria-busy={busy}>
    <h4 id={heading}>{title}</h4>
    <p role="status">{page.state === "loading" ? "Reading owner evidence…" : blocked[page.reason]}</p>
  </section>;

  const byLabel = new Map<string, Ref | null>();
  for (const row of page.rows) {
    const label = rowLabel(row);
    const prior = byLabel.get(label);
    if (prior === undefined) byLabel.set(label, row.ref);
    else if (prior && !sameRef(prior, row.ref)) byLabel.set(label, null);
  }
  const choices = Array.from(byLabel).flatMap(([label, ref]) => ref ? [{label, ref}] : []);
  const ambiguous = choices.length !== byLabel.size;
  const selectedIndex = choices.findIndex(choice => sameRef(choice.ref, selected));
  const selectedChoice = choices[selectedIndex];
  const nextCursor = page.nextCursor;

  return <section aria-labelledby={heading} aria-busy={busy}>
    <h4 id={heading}>{title}</h4>
    {page.rows.length === 0 && <p role="status">{emptyText}</p>}
    {ambiguous && <p role="status">Some records have the same visible evidence details. Ask the owner to distinguish them before selection.</p>}
    {choices.length > 0 && (readOnly
      ? <ul className="zn-cases__evidence">{choices.map(({label, ref}) => <li key={label}>
        {label}{sameRef(ref, selected) && <span>Selected</span>}
      </li>)}</ul>
      : <div className="zn-cases__toolbar">
        <label>{selectLabel}<select value={selectedIndex < 0 ? "" : String(selectedIndex)} disabled={busy}
          onChange={event => {
            if (busy) return;
            const value = event.target.value;
            if (value === "") onSelect(null);
            else {
              const choice = choices.find((_, index) => String(index) === value);
              if (choice) onSelect(choice.ref);
            }
          }}>
          <option value="">Choose evidence</option>
          {choices.map(({label}, index) => <option key={label} value={String(index)}>{label}</option>)}
        </select></label>
      </div>)}
    {selectedChoice && selectionDetail?.(selectedChoice.ref)}
    {page.loadingMore && <p role="status">Reading the next evidence page…</p>}
    {page.moreUnavailable && <p role="status">The next evidence page is unavailable.</p>}
    {nextCursor && onNextPage && <button type="button" disabled={busy}
      onClick={() => {if (!busy) onNextPage(nextCursor);}}>{moreLabel}</button>}
  </section>;
}

export function CasePlanningEvidencePicker<Ref extends CasePlanningEvidenceRef>({
  directories, roles, selectedDirectory, selectedRole, roleAdmission, readOnly = false,
  onDirectory, onRole, onNextDirectories, onNextRoles,
}: CasePlanningEvidencePickerProps<Ref>) {
  const heading = useId();
  return <section className="zn-cases__panel" aria-labelledby={heading}>
    <h3 id={heading}>Case planning evidence</h3>
    {readOnly && <p role="status">Evidence selection is read-only.</p>}
    <EvidenceChoices title="Recipient directories" selectLabel="Recipient directory" page={directories}
      rowLabel={directoryLabel} emptyText="No current recipient directories were found for this Case."
      moreLabel="Load more recipient directories" selected={selectedDirectory} readOnly={readOnly}
      onSelect={onDirectory} onNextPage={onNextDirectories}/>
    <EvidenceChoices title="Authored role evidence" selectLabel="Role evidence" page={roles}
      rowLabel={roleLabel} emptyText="No authored role evidence matches this Case and SOP publication."
      moreLabel="Load more role evidence" selected={selectedRole} readOnly={readOnly}
      onSelect={onRole} onNextPage={onNextRoles}
      selectionDetail={ref => <p role="status">{roleAdmission && sameRef(ref, roleAdmission.ref)
        ? admissionStatus[roleAdmission.state] : "Current role admission has not been checked."}</p>}/>
  </section>;
}
