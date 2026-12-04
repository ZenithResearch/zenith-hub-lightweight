"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ProcedureWorkspace, type ProcedureAuthorProfile } from "@/vendor/zenith-ui/Procedures/ProcedureWorkspace";
import type {
  ProcedureAuthor, ProcedureFileRef, ProcedureJSON, ProcedurePendingCommand, ProcedurePublication, ProcedurePublicationEligibility,
  ProcedurePublicationSummary, ProcedureReceipt, ProcedureReview, ProcedureSource, ProcedureSourceComparison,
  ProcedureSourceSummary, ProcedureTextPreview,
} from "@/vendor/zenith-ui/Procedures/ProcedureTypes";
import {
  authorInputs, checkAuthorProfile, finishProcedure, matchesRef, parseCatalog, parsePublication, parseSource, procedureScope, publicationInputs,
  PROCEDURE_PENDING_STORAGE_KEY, ProcedureOwnerChanged, ProcedurePermissionDenied, ProcedureReviewExpired,
  readPendingProcedureCommands, readProcedure, readProcedureAccess, readPublicationEligibility, readPublicationPage,
  readRetainedFile, readRetainedTextPreview, readSelectedPublication, readSourceHistory, reviewProcedure,
  storePendingProcedureCommands, supportsProcedureV2, type ProcedureAccess,
} from "./procedure-client";

function savedPending(owner: ProcedureAccess | null, clearMismatch = false) {
  try { return readPendingProcedureCommands(window.localStorage, owner, clearMismatch); }
  catch { return []; }
}

function writePending(owner: ProcedureAccess | null, commands: ProcedurePendingCommand[]) {
  if (!owner?.recoveryScope) return;
  try { storePendingProcedureCommands(window.localStorage, owner, commands); }
  catch { /* The owner journal still persists the exact request. */ }
}

type PublicationPage = {
  rows: ProcedurePublicationSummary[];
  nextCursor: string | null;
  unavailable?: boolean;
};

async function exactSource(owner: ProcedureAccess, summary: ProcedureSourceSummary, signal: AbortSignal) {
  const data = await readProcedure(owner, "procedure.source.get", {
    procedure_id: summary.procedure_id, source_ref: summary.source_ref,
  }, signal);
  return parseSource(data, summary, owner);
}

async function stillAdmitted(error: unknown, owner: ProcedureAccess, source: ProcedureSource, signal: AbortSignal) {
  if (error instanceof ProcedurePermissionDenied) await exactSource(owner, source, signal);
  else if (error instanceof ProcedureOwnerChanged) throw error;
}

export function ProcedurePage() {
  const [access, setAccess] = useState<ProcedureAccess | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Reading Procedure workspace status…");
  const [catalog, setCatalog] = useState<ProcedureSourceSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [source, setSource] = useState<ProcedureSource | null>(null);
  const [sourceWritable, setSourceWritable] = useState(false);
  const [authorProfile, setAuthorProfile] = useState<ProcedureAuthorProfile | null>(null);
  const [history, setHistory] = useState<{ procedureId: string; rows: ProcedureSourceSummary[]; nextCursor: string | null } | null>(null);
  const [review, setReview] = useState<ProcedureReview | null>(null);
  const [receipt, setReceipt] = useState<ProcedureReceipt | null>(null);
  const [publication, setPublication] = useState<ProcedurePublication | null>(null);
  const [publicationPage, setPublicationPage] = useState<PublicationPage | null>(null);
  const [eligibility, setEligibility] = useState<ProcedurePublicationEligibility | null>(null);
  const [eligibilityUnavailable, setEligibilityUnavailable] = useState(false);
  const [preview, setPreview] = useState<ProcedureTextPreview | null>(null);
  const [comparison, setComparison] = useState<ProcedureSourceComparison | null>(null);
  const [recoveryId, setRecoveryId] = useState("");
  const [pending, setPending] = useState<ProcedurePendingCommand[]>([]);
  const active = useRef<AbortController | null>(null);
  const admittedAccess = useRef<ProcedureAccess | null>(null);

  const clearSourceViews = useCallback(() => {
    setPublication(null);
    setPublicationPage(null);
    setEligibility(null);
    setEligibilityUnavailable(false);
    setPreview(null);
    setComparison(null);
  }, []);

  const clearOwnerData = useCallback(() => {
    setCatalog(null);
    setCursor(null);
    setSource(null);
    setSourceWritable(false);
    setAuthorProfile(null);
    setHistory(null);
    clearSourceViews();
    setReview(null);
    setReceipt(null);
    setPending([]);
    setRecoveryId("");
  }, [clearSourceViews]);

  function currentPending(owner: ProcedureAccess) {
    return [...new Map([...pending, ...savedPending(owner)].map(command => [command.id, command])).values()];
  }

  const run = useCallback(async (operation: (signal: AbortSignal) => Promise<void>) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      await operation(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ProcedureOwnerChanged) {
        writePending(admittedAccess.current, []);
        admittedAccess.current = null;
        clearOwnerData();
        setAccess(null);
      }
      setMessage(error instanceof Error ? error.message : "The Procedure action could not be confirmed.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }, [clearOwnerData]);

  const refresh = useCallback(() => void run(async signal => {
    setAuthorProfile(null);
    try {
      const next = await readProcedureAccess(signal);
      const prior = admittedAccess.current;
      const priorScope = prior ? procedureScope(prior) : null;
      const nextScope = next ? procedureScope(next) : null;
      if (!next || nextScope !== priorScope || next.recoveryScope !== prior?.recoveryScope) {
        clearOwnerData();
        setPending(savedPending(next, true));
      }
      admittedAccess.current = next;
      setAccess(next);
      setMessage(next ? "Procedure owner configured. Load the catalog to verify access." : "This workspace has no reviewed Procedure owner configured.");
    } catch (error) {
      if (!signal.aborted) {
        clearOwnerData();
        admittedAccess.current = null;
        setAccess(null);
      }
      throw error;
    }
  }), [clearOwnerData, run]);

  useEffect(() => {
    refresh();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [refresh]);

  useEffect(() => {
    if (!access?.recoveryScope) return;
    function syncPending(event: StorageEvent) {
      if (event.key === PROCEDURE_PENDING_STORAGE_KEY || event.key === null) setPending(savedPending(access ?? null));
    }
    window.addEventListener("storage", syncPending);
    return () => window.removeEventListener("storage", syncPending);
  }, [access]);

  function loadCatalog(next: boolean) {
    if (!access) return;
    void run(async signal => {
      const wire = supportsProcedureV2(access) ? 2 : 1;
      const page = parseCatalog(await readProcedure(access, "procedure.source.catalog", {
        limit: 20, cursor: next ? cursor : null,
      }, signal, wire), wire);
      setCatalog(current => next && current
        ? [...new Map([...current, ...page.rows].map(row => [row.procedure_id, row])).values()] : page.rows);
      const refreshed = page.rows.find(row => row.procedure_id === source?.procedure_id);
      if (!next) setComparison(null);
      if (refreshed && source) {
        if (!matchesRef(refreshed.source_ref, source.source_ref)) setSourceWritable(false);
        else setSource({ ...source, displayMetadata: refreshed.displayMetadata, recordedAtMs: refreshed.recordedAtMs });
      }
      setCursor(page.nextCursor);
      setMessage("Procedure catalog loaded.");
    });
  }

  function openSource(selected: ProcedureSourceSummary, from: "catalog" | "history" | "receipt") {
    if (!access) return;
    void run(async signal => {
      setSource(null);
      setSourceWritable(false);
      clearSourceViews();
      setHistory(existing => existing?.procedureId === selected.procedure_id ? existing : null);
      setSource(await exactSource(access, selected, signal));
      const head = from === "catalog" ? catalog?.find(row => row.procedure_id === selected.procedure_id)
        : from === "receipt" && !receipt?.recovered && !receipt?.continued ? receipt?.source : null;
      setSourceWritable(Boolean(head && matchesRef(head.source_ref, selected.source_ref)));
      setMessage("Stored Procedure revision loaded.");
    });
  }

  function loadHistory(selected: ProcedureSource, next: boolean) {
    if (!access || source !== selected) return;
    const previous = next && history?.procedureId === selected.procedure_id ? history : null;
    void run(async signal => {
      const page = await readSourceHistory(access, selected.procedure_id, previous?.nextCursor ?? null,
        previous?.rows.at(-1)?.source_version ?? 0, signal);
      setHistory({ procedureId: selected.procedure_id, rows: [...(previous?.rows ?? []), ...page.rows], nextCursor: page.nextCursor });
      setMessage("Procedure revision history loaded.");
    });
  }

  function hasAttachment(selected: ProcedureSource, file: { name: string; artifact: ProcedureFileRef }) {
    return [...selected.originals, ...selected.instructions].some(entry =>
      entry.name === file.name && matchesRef(entry.artifact, file.artifact));
  }

  function downloadAttachment(selected: ProcedureSource, file: { name: string; artifact: ProcedureFileRef }) {
    if (!access || source !== selected || !hasAttachment(selected, file)) return;
    void run(async signal => {
      const { bytes } = await readRetainedFile(access, selected, file.artifact, signal);
      if (signal.aborted) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      try {
        document.body.appendChild(link);
        link.click();
        setMessage("Download requested for the verified retained file.");
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    });
  }

  async function prepare(access: ProcedureAccess, operation: ProcedureReview["operation"], payload: ProcedureJSON,
    signal: AbortSignal, wireVersion: 1 | 2 = 1) {
    if (currentPending(access).some(command => command.procedureId === payload.procedure_id)) {
      throw Error("Check the pending action for this SOP before reviewing another change.");
    }
    setReview(await reviewProcedure(access, operation, payload, signal, wireVersion));
    setMessage("Review the exact command and attachment digests before applying.");
  }

  async function authorProfileFor(owner: ProcedureAccess, mode: ProcedureAuthorProfile["mode"], procedureId: string, signal: AbortSignal) {
    setAuthorProfile(null);
    const profile = await checkAuthorProfile(owner, mode, procedureId, signal);
    if (!signal.aborted) setAuthorProfile(profile);
    return !signal.aborted && profile.selection === "profile-selected";
  }

  function checkAuthorAccess(mode: ProcedureAuthorProfile["mode"], procedureId: string) {
    if (access) void run(async signal => { await authorProfileFor(access, mode, procedureId, signal); });
  }

  function author(draft: ProcedureAuthor) {
    if (!access || review) return;
    if (draft.mode === "revise" && (!sourceWritable || !source || !draft.retainedSource
      || !matchesRef(source.source_ref, draft.retainedSource.source_ref))) {
      setMessage("Open the current source revision before reviewing this edit.");
      return;
    }
    void run(async signal => {
      if (draft.mode !== "revise" && !await authorProfileFor(access, draft.mode, draft.procedureId, signal)) return;
      const value = await authorInputs(access, draft, signal);
      await prepare(access, value.operation, value.payload, signal, value.wireVersion);
    });
  }

  function reconcile(selected: ProcedureSource, coverage: string) {
    if (!access || review || source !== selected || !sourceWritable) return;
    if (!coverage.trim() || coverage.length > 8192) {
      setMessage("Enter the coverage evidence for this exact imported revision.");
      return;
    }
    void run(signal => prepare(access, "procedure.source.reconcile", {
      procedure_id: selected.procedure_id, source_ref: selected.source_ref, coverage,
    }, signal));
  }

  function loadPublications(selected: ProcedureSource, next: boolean) {
    if (!access || source !== selected || !supportsProcedureV2(access)) return;
    const previous = next ? publicationPage : null;
    if (next && !previous?.nextCursor) return;
    void run(async signal => {
      setPublication(null);
      setEligibility(null);
      setEligibilityUnavailable(false);
      try {
        const page = await readPublicationPage(access, selected, previous?.nextCursor ?? null, signal);
        const rows = [...(previous?.rows ?? []), ...page.rows];
        if (new Set(rows.map(row => row.bindingRef.revisionId)).size !== rows.length) {
          throw Error("The owner repeated a publication in the next page.");
        }
        setPublicationPage({ ...page, rows });
        setMessage("Publication history loaded for the selected source revision.");
      } catch (error) {
        await stillAdmitted(error, access, selected, signal);
        setPublicationPage({ rows: [], nextCursor: null, unavailable: true });
        setMessage("Publication listing is unavailable for this source and access scope.");
      }
    });
  }

  function openPublication(selected: ProcedureSource, row: ProcedurePublicationSummary) {
    if (!access || source !== selected || !publicationPage?.rows.includes(row)) return;
    void run(async signal => {
      setPublication(null);
      setEligibility(null);
      setEligibilityUnavailable(false);
      try {
        setPublication(await readSelectedPublication(access, selected, row, signal));
      } catch (error) {
        await stillAdmitted(error, access, selected, signal);
        setMessage("The exact publication could not be read for this source and access scope.");
        return;
      }
      try {
        setEligibility(await readPublicationEligibility(access, selected, row, signal));
        setMessage("Publication and current eligibility read from the Procedure owner.");
      } catch (error) {
        await stillAdmitted(error, access, selected, signal);
        setEligibilityUnavailable(true);
        setMessage("The retained publication was confirmed. Current eligibility is unavailable.");
      }
    });
  }

  function previewAttachment(selected: ProcedureSource, file: { name: string; artifact: ProcedureFileRef }) {
    if (!access || source !== selected || !hasAttachment(selected, file)) return;
    void run(async signal => {
      setPreview(null);
      try {
        setPreview(await readRetainedTextPreview(access, selected, file.artifact, signal));
        setMessage("Verified retained text is available in the file preview.");
      } catch (error) {
        await stillAdmitted(error, access, selected, signal);
        setMessage(error instanceof Error ? error.message : "The owner did not confirm the file preview.");
      }
    });
  }

  const catalogHead = source && catalog?.find(row => row.procedure_id === source.procedure_id
    && row.source_version > source.source_version);

  function compareSource(selected: ProcedureSource) {
    if (!access || source !== selected || !catalogHead) return;
    void run(async signal => {
      setComparison(null);
      try {
        const head = await exactSource(access, catalogHead, signal);
        const chosen = await exactSource(access, selected, signal);
        setComparison({ selected: chosen, catalogHead: head });
        setMessage("Both exact revisions were read from the Procedure owner.");
      } catch (error) {
        await stillAdmitted(error, access, selected, signal);
        setMessage("The selected revision could not be compared with the catalog head.");
      }
    });
  }

  function selectPublication(selected: ProcedureSource, text: string, publish: boolean) {
    if (!access || review || source !== selected || publish && !sourceWritable) return;
    void run(async signal => {
      const payload = publicationInputs(selected, text, publish);
      if (publish) {
        await prepare(access, "procedure.publish", payload, signal);
      } else {
        const readback = await readProcedure(access, "procedure.publication.get", payload, signal);
        setEligibility(null);
        setEligibilityUnavailable(false);
        setPublication(parsePublication(readback, access, payload));
        setMessage("Exact publication read from the Procedure owner.");
      }
    });
  }

  function complete(mode: "apply" | "recover" | "retry", id: string) {
    if (!access || (mode === "apply" && review?.id !== id) || (mode === "retry" && review)) return;
    void run(async signal => {
      const ongoing = currentPending(access);
      if (mode === "apply") {
        const target = review?.payload.procedure_id;
        if (typeof target !== "string" || ongoing.some(command => command.procedureId === target && command.id !== id)) {
          throw Error("Check the pending action for this SOP before applying another change.");
        }
        const next = [...ongoing.filter(command => command.id !== id), { id, procedureId: target }];
        setPending(next);
        writePending(access, next);
        setReview(null);
      }
      if (mode !== "apply" && !ongoing.some(command => command.id === id)) setRecoveryId(id);
      setReceipt(null);
      const settle = () => {
        const next = currentPending(access).filter(command => command.id !== id);
        setPending(next);
        writePending(access, next);
      };
      let result: ProcedureReceipt;
      try {
        result = await finishProcedure(access, mode, id, mode === "apply" ? review : null, signal);
      } catch (error) {
        if (mode === "apply" && error instanceof ProcedureReviewExpired) settle();
        throw error;
      }
      settle();
      setReceipt(result);
      setRecoveryId("");
      if (result.source && mode !== "recover") {
        setCatalog(null);
        setCursor(null);
        setSource(null);
        setSourceWritable(false);
        setHistory(null);
        clearSourceViews();
      } else if (mode !== "recover") {
        setPublication(null);
        setPublicationPage(null);
        setEligibility(null);
        setEligibilityUnavailable(false);
      }
      setMessage(result.recovered ? "The owner confirmed the original result."
        : result.publication ? "Procedure publication confirmed." : "Procedure source recorded.");
    });
  }

  function copySelection(selection: ProcedureJSON) {
    if (!navigator.clipboard) {
      setMessage("Clipboard unavailable. Select and copy the exact publication JSON.");
      return;
    }
    navigator.clipboard.writeText(JSON.stringify(selection, null, 2))
      .then(() => setMessage("Publication selection copied."))
      .catch(() => setMessage("Clipboard unavailable. Select and copy the exact publication JSON."));
  }

  return <ProcedureWorkspace key={access ? JSON.stringify([procedureScope(access), access.recoveryScope]) : "unavailable"}
    status={access === undefined ? "loading" : access === null ? "disabled" : "local"}
    namespace={access?.namespace} store={access?.store} maxRequestBytes={access?.maxBytes}
    supportsV2={Boolean(access && supportsProcedureV2(access))} pending={pending}
    authorProfile={authorProfile} onCheckAuthorAccess={checkAuthorAccess}
    busy={busy} message={message} catalog={catalog} hasMore={cursor !== null} source={source} sourceWritable={sourceWritable}
    history={history && { procedureId: history.procedureId, rows: history.rows, hasMore: history.nextCursor !== null }}
    review={review} receipt={receipt} lookupPublication={publication} recoveryId={recoveryId}
    publications={publicationPage && { ...publicationPage, hasMore: publicationPage.nextCursor !== null }}
    publicationEligibility={eligibility} eligibilityUnavailable={eligibilityUnavailable} preview={preview}
    comparison={comparison} canCompare={Boolean(catalogHead)}
    onLoadPublications={loadPublications} onReadPublication={openPublication} onPreview={previewAttachment} onCompare={compareSource}
    onRefresh={refresh} onCatalog={loadCatalog} onSelect={openSource} onHistory={loadHistory} onDownload={downloadAttachment} onAuthor={author}
    onReconcile={reconcile} onPublication={selectPublication} onApply={id => complete("apply", id)}
    onDiscardReview={() => { setReview(null); setMessage("Local review discarded."); }}
    onRecoveryId={setRecoveryId} onRecover={id => complete("recover", id)} onRetry={id => complete("retry", id)}
    onCopyPublication={copySelection}/>;
}
