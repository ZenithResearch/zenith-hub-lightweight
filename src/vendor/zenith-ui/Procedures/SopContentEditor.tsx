import { useState, type ReactNode } from "react";
import { editableSop, updateSopFields, type SopCore } from "./SopContent.js";

function OrderedFields<T>({ label, itemLabel, entries, initial, minimum = 0, onChange, render }: {
  label: string;
  itemLabel: string;
  entries: T[];
  initial: T;
  minimum?: number;
  onChange: (items: T[]) => void;
  render: (item: T, change: (value: T) => void) => ReactNode;
}) {
  function move(index: number, position: number) {
    const next = [...entries];
    [next[index], next[position]] = [next[position], next[index]];
    onChange(next);
  }

  return <fieldset className="procedure-ordered">
    <legend>{label}</legend>
    {entries.length > 0 && <ol>
      {entries.map((entry, index) => <li key={index}>
        {render(entry, value => onChange(entries.map((item, i) => i === index ? value : item)))}
        <div className="procedure-actions">
          <button type="button" disabled={index === 0} aria-label={`Move ${itemLabel} ${index + 1} up`} onClick={() => move(index, index - 1)}>Move up</button>
          <button type="button" disabled={index === entries.length - 1} aria-label={`Move ${itemLabel} ${index + 1} down`} onClick={() => move(index, index + 1)}>Move down</button>
          <button type="button" disabled={entries.length <= minimum} aria-label={`Remove ${itemLabel} ${index + 1}`}
            onClick={() => onChange(entries.filter((_, i) => i !== index))}>Remove</button>
        </div>
      </li>)}
    </ol>}
    <button type="button" onClick={() => onChange([...entries, initial])}>Add {itemLabel}</button>
  </fieldset>;
}

export function SopContentEditor({ content, lockedId, onChange }: {
  content: string;
  lockedId: boolean;
  onChange: (value: string) => void;
}) {
  const [expert, setExpert] = useState(false);
  const sop = editableSop(content);
  const jsonMode = expert || !sop;
  const edit = (fields: Partial<SopCore>) => onChange(updateSopFields(content, fields));

  return <fieldset className="procedure-sop">
    <legend>SOP content</legend>
    <div className="procedure-actions" aria-label="SOP editing mode">
      <button type="button" aria-pressed={!jsonMode} disabled={!sop} onClick={() => setExpert(false)}>Structured fields</button>
      <button type="button" aria-pressed={jsonMode} onClick={() => setExpert(true)}>Advanced JSON</button>
    </div>
    {jsonMode ? <>
      {!sop && <p className="procedure-muted">Complete the core SOP fields in JSON to return to the structured editor.</p>}
      <label>Normalized SOP JSON<textarea required rows={16} spellCheck={false} value={content} onChange={e => onChange(e.target.value)}/></label>
      <p className="procedure-muted">Use this editor for the input schema, outcome schema, and complete SOP JSON.</p>
    </> : <>
      <div className="procedure-fields">
        <label>SOP identity URI<input required readOnly={lockedId} value={sop.id} onChange={e => edit({ id: e.target.value })} placeholder="urn:example:procedure:review"/></label>
        <label>SOP version<input required value={sop.version} onChange={e => edit({ version: e.target.value })}/></label>
      </div>
      <OrderedFields label="Applicability" itemLabel="applicability URI" entries={sop.applicability} initial="" minimum={1}
        onChange={applicability => edit({ applicability })} render={(uri, change) => <label>
          Applicable object or activity URI<input required value={uri} onChange={e => change(e.target.value)}/>
        </label>}/>
      <OrderedFields label="Rules" itemLabel="rule" entries={sop.rules} initial="" minimum={1}
        onChange={rules => edit({ rules })} render={(rule, change) => <label>
          Rule<textarea required rows={2} value={rule} onChange={e => change(e.target.value)}/>
        </label>}/>
      <OrderedFields label="Actions" itemLabel="action" entries={sop.actions} initial={{ operation: "", meaning: "" }}
        onChange={actions => edit({ actions })} render={(action, change) => <div className="procedure-fields">
          <label>Operation URI<input required value={action.operation} onChange={e => change({ ...action, operation: e.target.value })}/></label>
          <label>Meaning<input required value={action.meaning} onChange={e => change({ ...action, meaning: e.target.value })}/></label>
        </div>}/>
    </>}
  </fieldset>;
}
