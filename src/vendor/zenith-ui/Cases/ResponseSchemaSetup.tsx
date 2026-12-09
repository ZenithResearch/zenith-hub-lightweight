import {useState, type FormEvent} from "react";
import {SopSchemaEditor} from "../Procedures/SopSchemaEditor.tsx";
import type {ProcedureJSON} from "../Procedures/ProcedureTypes.ts";
import "../Procedures/ProcedureWorkspace.css";

type SchemaPin = {id: string; sha256: string};
export type ResponseSchemaSelection = {
  sha256: string | null;
  generation_sha256: string | null;
  active: SchemaPin[];
  replies: SchemaPin[];
};
export type ResponseSchemaReview = {
  review_id: string;
  previous: ResponseSchemaSelection;
  candidate: ResponseSchemaSelection;
  definition: string;
};

const dialect = "https://json-schema.org/draft/2020-12/schema";

function DefinitionPins({pins}: {pins: SchemaPin[]}) {
  return <ul>{pins.map(pin => <li key={`${pin.id}:${pin.sha256}`}>
    <span>{pin.id}</span>
    <details><summary>Definition digest</summary><code>{pin.sha256}</code></details>
  </li>)}</ul>;
}

export function ResponseSchemaSetup({selection, review, busy, error, message, onRefresh, onStage, onApply, onDiscard}: {
  selection: ResponseSchemaSelection | null;
  review: ResponseSchemaReview | null;
  busy: boolean;
  error: string;
  message: string;
  onRefresh: () => void;
  onStage: (definition: string, keepOutstanding: boolean) => void;
  onApply: (reviewId: string) => void;
  onDiscard: () => void;
}) {
  const [schemaId, setSchemaId] = useState("");
  const [schema, setSchema] = useState<ProcedureJSON>({type: "object", properties: {}, additionalProperties: false});
  const [keepOutstanding, setKeepOutstanding] = useState(true);
  const [advanced, setAdvanced] = useState<string | null>(null);

  function stage(event: FormEvent) {
    event.preventDefault();
    if (busy || !selection) return;
    const structured = JSON.stringify({...schema, $schema: dialect, $id: schemaId.trim()});
    onStage(advanced ?? structured, keepOutstanding);
  }

  const changed = review?.candidate.active.filter(candidate => !review.previous.active.some(pin =>
    pin.id === candidate.id && pin.sha256 === candidate.sha256));
  const replaced = review?.previous.active.filter(active => !review.candidate.active.some(pin =>
    pin.id === active.id && pin.sha256 === active.sha256));
  const changedScope = review && selection?.sha256 !== review.previous.sha256;

  return <main className="procedure-workspace" aria-busy={busy}>
    <h1>Response schemas</h1>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    <section className="procedure-panel" aria-label="Selected response schemas">
      <h2>Selected for Service startup</h2>
      {selection && (selection.active.length ? <DefinitionPins pins={selection.active}/> : <p>No instance schemas selected.</p>)}
      {selection?.replies.length ? <details><summary>Definitions allowed for outstanding replies</summary>
        <DefinitionPins pins={selection.replies}/></details> : null}
      <button type="button" disabled={busy} onClick={onRefresh}>Refresh selection</button>
    </section>
    {selection && (review ? <section className="procedure-panel" aria-label="Response schema review">
      <h2>Review response schema</h2>
      {changed?.length ? <><h3>New selection</h3><DefinitionPins pins={changed}/></> : <p>The selected definitions are identical.</p>}
      {replaced?.length ? <><h3>Replaced selection</h3><DefinitionPins pins={replaced}/></> : null}
      <details><summary>Reviewed definition</summary><pre>{review.definition}</pre></details>
      {replaced?.length ? <p>{replaced.every(pin => review.candidate.replies.some(reply =>
        reply.id === pin.id && reply.sha256 === pin.sha256))
        ? "Outstanding replies can still use the previous definition."
        : "Outstanding replies lose access to a replaced definition."}</p> : null}
      {changedScope && <p role="status">The selection changed. Review the definition again.</p>}
      <div className="procedure-title-row">
        <button type="button" disabled={busy || Boolean(changedScope)} onClick={() => onApply(review.review_id)}>Select schema</button>
        <button type="button" disabled={busy} onClick={onDiscard}>Back to definition</button>
      </div>
    </section> : <form className="procedure-panel" onSubmit={stage}>
      <h2>Define a response schema</h2>
      {advanced === null ? <>
        <label>Schema ID<input required maxLength={4096} value={schemaId} onChange={event => setSchemaId(event.target.value)}/></label>
        <SopSchemaEditor label="Response fields" value={schema} onChange={next => {if (typeof next !== "boolean") setSchema(next);}}
          onEditJson={() => setAdvanced(JSON.stringify({...schema, $schema: dialect, $id: schemaId}, null, 2))}/>
        <button type="button" onClick={() => setAdvanced(JSON.stringify({...schema, $schema: dialect, $id: schemaId}, null, 2))}>
          Advanced JSON
        </button>
      </> : <>
        <label>Schema JSON<textarea required value={advanced} onChange={event => setAdvanced(event.target.value)}/></label>
        <button type="button" onClick={() => setAdvanced(null)}>Back to fields</button>
      </>}
      <label className="procedure-check"><input type="checkbox" checked={keepOutstanding}
        onChange={event => setKeepOutstanding(event.target.checked)}/> Keep the previous definition available for outstanding replies</label>
      <button type="submit" disabled={busy}>Review schema</button>
    </form>)}
  </main>;
}
