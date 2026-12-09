import { useId, useRef, useState } from "react";
import {
  editableObjectSchema, isSchemaType, newPropertyIssue, schemaIssue, schemaTypes, updateSchemaProperty,
  type Schema,
} from "./SopContent.ts";

export function SopSchemaEditor({ label, value, onChange, onEditJson }: {
  label: string;
  value: unknown;
  onChange: (schema: Schema) => void;
  onEditJson: () => void;
}) {
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const schema = editableObjectSchema(value);
  const issue = schemaIssue(value);

  if (!schema) return <fieldset className="procedure-schema" aria-describedby={hintId} aria-invalid={Boolean(issue)}>
    <legend>{label}</legend>
    <p id={hintId} className={issue ? "procedure-field-error" : "procedure-muted"}>
      {issue || "This schema is available to edit in Advanced JSON."}
    </p>
    <button type="button" aria-describedby={hintId} data-invalid-sop-schema={issue ? "" : undefined} onClick={onEditJson}>
      Edit {label.toLowerCase()} in Advanced JSON
    </button>
  </fieldset>;

  const properties = Object.entries(schema.properties ?? {});
  const required = schema.required ?? [];
  const extra = schema.additionalProperties;
  const nameIssue = adding ? newPropertyIssue(schema, name) : undefined;

  function addField() {
    if (!schema) return;
    setAdding(true);
    if (newPropertyIssue(schema, name)) {
      nameInput.current?.focus();
      return;
    }
    onChange(updateSchemaProperty(schema, name, { type: "string" }));
    setName("");
    setAdding(false);
    nameInput.current?.focus();
  }

  return <fieldset className="procedure-schema">
    <legend>{label}</legend>
    <div className="procedure-fields">
      <label>Schema title<input value={schema.title ?? ""} onChange={event => onChange({ ...schema, title: event.target.value })}/></label>
      <label>Schema description<input value={schema.description ?? ""} onChange={event => onChange({ ...schema, description: event.target.value })}/></label>
    </div>
    <label>Extra fields
      <select value={extra === undefined ? "default" : typeof extra === "boolean" ? String(extra) : "custom"}
        disabled={typeof extra === "object"} onChange={event => {
          const { additionalProperties: _, ...rest } = schema;
          const selection = event.target.value;
          onChange(selection === "default" ? rest : { ...rest, additionalProperties: selection === "true" });
        }}>
        <option value="default">Allowed by default</option>
        <option value="true">Explicitly allow</option>
        <option value="false">Disallow</option>
        {typeof extra === "object" && <option value="custom">Custom schema · Advanced JSON</option>}
      </select>
    </label>
    {properties.length > 0 && <ul className="procedure-schema-properties">
      {properties.map(([key, field]) => <li key={key}>
        <div className="procedure-title-row procedure-schema-label">
          <strong>{key}</strong>
          <button type="button" aria-label={`Remove ${key} from ${label.toLowerCase()}`}
            onClick={() => onChange(updateSchemaProperty(schema, key, undefined))}>Remove</button>
        </div>
        {typeof field === "boolean" ? <p className="procedure-muted">{field ? "Accepts any value" : "Rejects all values"}</p>
          : <div className="procedure-fields">
            <label>Type
              <select aria-label={`Type of ${key} in ${label.toLowerCase()}`}
                value={isSchemaType(field.type) ? field.type : Object.hasOwn(field, "type") ? "custom" : "any"}
                disabled={Object.hasOwn(field, "type") && !isSchemaType(field.type)} onChange={event => {
                  const { type: _, ...rest } = field;
                  const selection = event.target.value;
                  onChange(updateSchemaProperty(schema, key, selection === "any" ? rest : { ...rest, type: selection }));
                }}>
                <option value="any">Any type</option>
                {schemaTypes.map(type => <option key={type} value={type}>{type[0].toUpperCase() + type.slice(1)}</option>)}
                {Object.hasOwn(field, "type") && !isSchemaType(field.type) && <option value="custom">Custom types · Advanced JSON</option>}
              </select>
            </label>
            <label>Description<input aria-label={`Description of ${key} in ${label.toLowerCase()}`}
              value={typeof field.description === "string" ? field.description : ""}
              onChange={event => onChange(updateSchemaProperty(schema, key, { ...field, description: event.target.value }))}/></label>
          </div>}
        <label className="procedure-check">
          <input type="checkbox" checked={required.includes(key)} aria-label={`Require ${key} in ${label.toLowerCase()}`}
            onChange={event => onChange({ ...schema, required: event.target.checked ? [...required, key] : required.filter(item => item !== key) })}/>
          Required
        </label>
      </li>)}
    </ul>}
    <div className="procedure-schema-add">
      <label>New field name
        <input ref={nameInput} aria-label={`New field name in ${label.toLowerCase()}`} value={name}
          aria-invalid={nameIssue ? true : undefined} aria-describedby={nameIssue ? hintId : undefined}
          onChange={event => setName(event.target.value)} onKeyDown={event => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              addField();
            }
          }}/>
      </label>
      <button type="button" onClick={addField}>Add field</button>
    </div>
    {nameIssue && <p id={hintId} className="procedure-field-error" role="alert">{nameIssue}</p>}
  </fieldset>;
}
