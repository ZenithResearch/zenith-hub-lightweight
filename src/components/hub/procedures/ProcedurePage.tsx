"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ProcedureWorkspace } from "@/vendor/zenith-ui/Procedures/ProcedureWorkspace";
import type {
  ProcedureAuthor, ProcedureFileRef, ProcedureJSON, ProcedurePublication, ProcedureReceipt, ProcedureReview,
  ProcedureSource, ProcedureSourceSummary,
} from "@/vendor/zenith-ui/Procedures/ProcedureTypes";
import {
  authorInputs, finishProcedure, matchesRef, parseCatalog, parsePublication, parseSource, procedureScope, publicationInputs,
  ProcedureOwnerChanged, ProcedureRetryAvailable, readProcedure, readProcedureAccess, readRetainedFile, readSourceHistory,
  reviewProcedure, type ProcedureAccess,
} from "./procedure-client";

export function ProcedurePage() {
  const [access, setAccess] = useState<ProcedureAccess | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Reading Procedure workspace status…");
  const [catalog, setCatalog] = useState<ProcedureSourceSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [source, setSource] = useState<ProcedureSource | null>(null);
  const [sourceWritable, setSourceWritable] = useState(false);
  const [history, setHistory] = useState<{ procedureId: string; rows: ProcedureSourceSummary[]; nextCursor: string | null } | null>(null);
  const [review, setReview] = useState<ProcedureReview | null>(null);
  const [receipt, setReceipt] = useState<ProcedureReceipt | null>(null);
  const [publication, setPublication] = useState<ProcedurePublication | null>(null);
  const [recoveryId, setRecoveryId] = useState("");
  const active = useRef<AbortController | null>(null);
  const scope = useRef<string | null>(null);

  const clearOwnerData = useCallback(() => {
    setCatalog(null);
    setCursor(null);
    setSource(null);
    setSourceWritable(false);
    setHistory(null);
    setPublication(null);
    setReview(null);
    setReceipt(null);
  }, []);

  const run = useCallback(async (operation: (signal: AbortSignal) => Promise<void>, pendingReviewId?: string) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      await operation(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ProcedureOwnerChanged) {
        clearOwnerData();
        setAccess(null);
      }
      const detail = error instanceof Error ? error.message : "The Procedure action could not be confirmed.";
      setMessage(pendingReviewId && !(error instanceof ProcedureRetryAvailable)
        ? detail + " Use the retained review ID to recover the original result." : detail);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }, [clearOwnerData]);

  const refresh = useCallback(() => void run(async signal => {
    try {
      const next = await readProcedureAccess(signal);
      const nextScope = next ? procedureScope(next) : null;
      if (nextScope !== scope.current) {
        clearOwnerData();
        setRecoveryId("");
        scope.current = nextScope;
      }
      setAccess(next);
      setMessage(next ? "Procedure owner configured. Load the catalog to verify access." : "This workspace has no reviewed Procedure owner configured.");
    } catch (error) {
      if (!signal.aborted) {
        clearOwnerData();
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

  function loadCatalog(next: boolean) {
    if (!access) return;
    void run(async signal => {
      const page = parseCatalog(await readProcedure(access, "procedure.source.catalog", { limit: 20, cursor: next ? cursor : null }, signal));
      setCatalog(current => next && current
        ? [...new Map([...current, ...page.rows].map(row => [row.procedure_id, row])).values()] : page.rows);
      const refreshed = page.rows.find(row => row.procedure_id === source?.procedure_id);
      if (refreshed && source && !matchesRef(refreshed.source_ref, source.source_ref)) setSourceWritable(false);
      setCursor(page.nextCursor);
      setMessage("Procedure catalog loaded.");
    });
  }

  function openSource(selected: ProcedureSourceSummary, from: "catalog" | "history" | "receipt") {
    if (!access) return;
    void run(async signal => {
      setSource(null);
      setSourceWritable(false);
      setPublication(null);
      setHistory(existing => existing?.procedureId === selected.procedure_id ? existing : null);
      const result = await readProcedure(access, "procedure.source.get", {
        procedure_id: selected.procedure_id, source_ref: selected.source_ref,
      }, signal);
      setSource(parseSource(result, selected, access));
      const head = from === "catalog" ? catalog?.find(row => row.procedure_id === selected.procedure_id)
        : from === "receipt" && !receipt?.recovered ? receipt?.source : null;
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

  function downloadAttachment(selected: ProcedureSource, file: { name: string; artifact: ProcedureFileRef }) {
    if (!access || source !== selected || ![...selected.originals, ...selected.instructions].some(entry =>
      entry.name === file.name && matchesRef(entry.artifact, file.artifact))) return;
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

  async function prepare(access: ProcedureAccess, operation: ProcedureReview["operation"], payload: ProcedureJSON, signal: AbortSignal) {
    setReview(await reviewProcedure(access, operation, payload, signal));
    setMessage("Review the exact command and attachment digests before applying.");
  }

  function author(draft: ProcedureAuthor) {
    if (!access || review) return;
    if (draft.mode === "revise" && (!sourceWritable || !source || !draft.retainedSource
      || !matchesRef(source.source_ref, draft.retainedSource.source_ref))) {
      setMessage("Open the current source revision before reviewing this edit.");
      return;
    }
    void run(async signal => {
      const value = await authorInputs(access, draft, signal);
      await prepare(access, value.operation, value.payload, signal);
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

  function selectPublication(selected: ProcedureSource, text: string, publish: boolean) {
    if (!access || review || source !== selected || publish && !sourceWritable) return;
    void run(async signal => {
      const payload = publicationInputs(selected, text, publish);
      if (publish) {
        await prepare(access, "procedure.publish", payload, signal);
      } else {
        const readback = await readProcedure(access, "procedure.publication.get", payload, signal);
        setPublication(parsePublication(readback, access, payload));
        setMessage("Exact publication read from the Procedure owner.");
      }
    });
  }

  function complete(mode: "apply" | "recover" | "retry", id: string) {
    if (!access || (mode === "apply" && review?.id !== id)) return;
    void run(async signal => {
      setRecoveryId(id);
      setReview(null);
      setReceipt(null);
      const result = await finishProcedure(access, mode, id, mode === "apply" ? review : null, signal);
      setReceipt(result);
      setRecoveryId("");
      if (result.source) {
        setCatalog(null);
        setCursor(null);
        setSource(null);
        setSourceWritable(false);
        setHistory(null);
        setPublication(null);
      } else {
        setPublication(null);
      }
      setMessage(result.publication ? "Procedure publication confirmed." : "Procedure source recorded.");
    }, id);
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

  return <ProcedureWorkspace key={access ? procedureScope(access) : "unavailable"}
    status={access === undefined ? "loading" : access === null ? "disabled" : "local"}
    namespace={access?.namespace} store={access?.store} maxRequestBytes={access?.maxBytes}
    busy={busy} message={message} catalog={catalog} hasMore={cursor !== null} source={source} sourceWritable={sourceWritable}
    history={history && { procedureId: history.procedureId, rows: history.rows, hasMore: history.nextCursor !== null }}
    review={review} receipt={receipt} lookupPublication={publication} recoveryId={recoveryId}
    onRefresh={refresh} onCatalog={loadCatalog} onSelect={openSource} onHistory={loadHistory} onDownload={downloadAttachment} onAuthor={author}
    onReconcile={reconcile} onPublication={selectPublication} onApply={id => complete("apply", id)}
    onDiscardReview={() => { setReview(null); setMessage("Local review discarded."); }}
    onRecoveryId={setRecoveryId} onRecover={id => complete("recover", id)} onRetry={id => complete("retry", id)}
    onCopyPublication={copySelection}/>;
}
