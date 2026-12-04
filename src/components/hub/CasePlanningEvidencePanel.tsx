"use client";

import {useEffect, useRef, useState, type Dispatch, type SetStateAction} from "react";
import type {RetainedServiceRef} from "@/lib/cases/handling-graph.mjs";
import {
  CasePlanningEvidencePicker,
  type CaseAuthoredRoleEvidence,
  type CasePlanningEvidencePage,
  type CaseRecipientDirectory,
} from "@/vendor/zenith-ui/Cases/CasePlanningEvidencePicker";

type Directory = CaseRecipientDirectory<RetainedServiceRef>;
type Role = CaseAuthoredRoleEvidence<RetainedServiceRef>;
type Kind = "recipient-directory" | "role-binding";
type Page<Row> = {rows: Row[]; nextCursor: string | null};
export type SelectedCaseEvidence = {directoryRef: RetainedServiceRef | null; roleRef: RetainedServiceRef | null};

type Props = {
  admitted: boolean;
  disabled: boolean;
  selected: SelectedCaseEvidence;
  onSelect: (next: SelectedCaseEvidence) => void;
  onDenial: (kind: Kind, failure: unknown) => void;
  onBusy: (busy: boolean) => void;
  read: <Row>(kind: Kind, cursor: string | null, signal: AbortSignal) => Promise<Page<Row>>;
};

function appendPage<Row extends {ref: RetainedServiceRef}>(
  page: CasePlanningEvidencePage<Row>, next: Page<Row>, cursor: string | null,
): CasePlanningEvidencePage<Row> {
  const prior = cursor && page.state === "ready" ? page.rows : [];
  const rows = new Map([...prior, ...next.rows].map(row => [
    JSON.stringify([row.ref.object_id, row.ref.object_revision, row.ref.sha256]), row,
  ]));
  return {state: "ready", rows: [...rows.values()], nextCursor: next.nextCursor};
}

export function CasePlanningEvidencePanel({admitted, disabled, selected, onSelect, onDenial, onBusy, read}: Props) {
  const [directories, setDirectories] = useState<CasePlanningEvidencePage<Directory>>({state: "loading"});
  const [roles, setRoles] = useState<CasePlanningEvidencePage<Role>>({state: "loading"});
  const [expanded, setExpanded] = useState(false);
  const started = useRef(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => {active.current?.abort(); active.current = null;}, []);

  function run(task: (signal: AbortSignal) => Promise<void>) {
    if (!admitted || disabled || active.current) return;
    const life = new AbortController();
    active.current = life;
    onBusy(true);
    void task(life.signal).finally(() => {
      if (active.current === life) {active.current = null; onBusy(false);}
    });
  }

  async function load<Row extends {ref: RetainedServiceRef}>(
    kind: Kind, cursor: string | null, signal: AbortSignal,
    update: Dispatch<SetStateAction<CasePlanningEvidencePage<Row>>>,
  ) {
    if (cursor) update(page => page.state === "ready" ? {...page, loadingMore: true, moreUnavailable: false} : page);
    try {
      const page = await read<Row>(kind, cursor, signal);
      if (!signal.aborted) update(current => appendPage(current, page, cursor));
    } catch (failure) {
      if (signal.aborted) return;
      const code = (failure as {code?: string})?.code;
      const reason = code === "case_planning_evidence_not_admitted" ? "access-required" : "unavailable";
      update(current => cursor && current.state === "ready" && reason === "unavailable"
        ? {...current, loadingMore: false, moreUnavailable: true} : {state: "blocked", reason});
      onDenial(kind, failure);
    }
  }

  function open() {
    if (started.current || !admitted || disabled) return;
    started.current = true;
    run(async signal => {
      await load("recipient-directory", null, signal, setDirectories);
      if (!signal.aborted) await load("role-binding", null, signal, setRoles);
    });
  }

  useEffect(() => {
    if (expanded) open();
    // The owner, scope and Case version are fixed by the parent's component key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, admitted, disabled]);

  return <details onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>Browse role and recipient evidence</summary>
    <CasePlanningEvidencePicker
      directories={admitted ? directories : {state: "blocked", reason: "access-required"}}
      roles={admitted ? roles : {state: "blocked", reason: "access-required"}}
      selectedDirectory={selected.directoryRef}
      selectedRole={selected.roleRef}
      roleAdmission={selected.roleRef ? {ref: selected.roleRef, state: "unavailable"} : null}
      onDirectory={directoryRef => onSelect({...selected, directoryRef})}
      onRole={roleRef => onSelect({...selected, roleRef})}
      readOnly={disabled || !admitted}
      onNextDirectories={cursor => run(signal => load("recipient-directory", cursor, signal, setDirectories))}
      onNextRoles={cursor => run(signal => load("role-binding", cursor, signal, setRoles))}
    />
  </details>;
}
