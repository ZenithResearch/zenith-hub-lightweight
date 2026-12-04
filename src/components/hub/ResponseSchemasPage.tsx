"use client";

import {useCallback, useEffect, useRef, useState} from "react";
import {ResponseSchemaSetup, type ResponseSchemaReview, type ResponseSchemaSelection} from "@/vendor/zenith-ui/Cases/ResponseSchemaSetup";

const endpoint = "/api/settings/response-schemas";
const errors: Record<string, string> = {
  response_schema_setup_unavailable: "The selected Service has no available response schema setup.",
  response_schema_selection_changed: "The Service selection changed. Refresh it and review the definition again.",
  response_schema_selection_unconfirmed: "Service did not confirm the selection. Refresh to see the selected definition.",
  invalid_response_schema_definition: "Service could not validate this response schema. Check the ID, fields and allowed values.",
  invalid_response_schema_action: "The response schema review could not be accepted.",
};

async function request<T>(signal: AbortSignal, action?: object): Promise<T> {
  const response = await fetch(endpoint, {cache: "no-store", signal, ...(action ? {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(action),
  } : {})});
  const reply = await response.json();
  if (!response.ok) throw Error(errors[reply?.error] ?? errors.response_schema_setup_unavailable);
  return reply;
}

export function ResponseSchemasPage() {
  const [selection, setSelection] = useState<ResponseSchemaSelection | null>(null);
  const [review, setReview] = useState<ResponseSchemaReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const active = useRef<AbortController | null>(null);

  const perform = useCallback((task: (signal: AbortSignal) => Promise<void>) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    setMessage("");
    void task(controller.signal).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : errors.response_schema_setup_unavailable);
    }).finally(() => {
      if (active.current === controller) {active.current = null; setBusy(false);}
    });
  }, []);

  const refresh = useCallback(() => perform(async signal => {
    const observed = await request<ResponseSchemaSelection>(signal);
    if (signal.aborted) return;
    setSelection(observed);
    setReview(staged => staged?.candidate.sha256 === observed.sha256 ? null : staged);
  }), [perform]);

  useEffect(() => {
    refresh();
    return () => {active.current?.abort(); active.current = null;};
  }, [refresh]);

  return <ResponseSchemaSetup selection={selection} review={review} busy={busy} error={error} message={message}
    onRefresh={refresh} onDiscard={() => setReview(null)}
    onStage={(definition, keepOutstanding) => {
      if (!selection) return;
      perform(async signal => {
        const staged = await request<Omit<ResponseSchemaReview, "definition">>(signal,
          {operation: "stage", definition, baseSha256: selection.sha256, keepOutstanding});
        if (!signal.aborted) setReview({...staged, definition});
      });
    }}
    onApply={reviewId => perform(async signal => {
      const selected = await request<ResponseSchemaSelection>(signal, {operation: "apply", reviewId});
      if (signal.aborted) return;
      setSelection(selected);
      setReview(null);
      setMessage("Schema selected for the next Service start.");
    })}/>;
}
