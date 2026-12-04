import type { ProcedureJSON } from "./ProcedureTypes.ts";

type Action = { operation: string; meaning: string };

export type SopCore = {
  id: string;
  version: string;
  applicability: string[];
  rules: string[];
  actions: Action[];
  inputSchema: unknown;
  outcomes: unknown;
};

export const emptySopContent = JSON.stringify({
  id: "",
  version: "1",
  applicability: [""],
  inputSchema: { type: "object" },
  rules: [""],
  actions: [],
  outcomes: { type: "object" },
  schemaDialect: "https://json-schema.org/draft/2020-12/schema",
}, null, 2);

const object = (value: unknown): value is ProcedureJSON =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function editableSop(text: string): (SopCore & ProcedureJSON) | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!object(value) || typeof value.id !== "string" || typeof value.version !== "string"
      || !Array.isArray(value.applicability) || !value.applicability.every(item => typeof item === "string")
      || !Array.isArray(value.rules) || !value.rules.every(item => typeof item === "string")
      || !Array.isArray(value.actions) || !value.actions.every(item => object(item)
        && typeof item.operation === "string" && typeof item.meaning === "string")) return null;
    return value as SopCore & ProcedureJSON;
  } catch {
    return null;
  }
}

export function updateSopFields(text: string, fields: Partial<SopCore>) {
  const document = editableSop(text);
  if (!document) throw Error("The SOP is not editable as structured content.");
  return JSON.stringify({ ...document, ...fields }, null, 2);
}

export const schemaTypes = ["string", "integer", "number", "boolean", "object", "array", "null"] as const;
export type SchemaType = (typeof schemaTypes)[number];
export type Schema = boolean | ProcedureJSON;
export type ObjectSchema = ProcedureJSON & {
  title?: string;
  description?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: Schema;
};

export const isSchemaType = (value: unknown): value is SchemaType =>
  schemaTypes.some(candidate => candidate === value);

const isSchema = (value: unknown): value is Schema => typeof value === "boolean" || object(value);
const validTypes = (value: unknown) => isSchemaType(value) ||
  (Array.isArray(value) && value.length > 0 && value.every(isSchemaType) && new Set(value).size === value.length);

export function schemaIssue(value: unknown): string | undefined {
  if (!isSchema(value)) return "Enter a schema object or a boolean schema.";
  if (typeof value === "boolean") return;
  if (Object.hasOwn(value, "type") && !validTypes(value.type)) return "Use a valid JSON Schema type or a list of distinct types.";
  if (Object.hasOwn(value, "title") && typeof value.title !== "string") return "Enter a text title.";
  if (Object.hasOwn(value, "description") && typeof value.description !== "string") return "Enter a text description.";
  if (Object.hasOwn(value, "properties") && (!object(value.properties) || !Object.values(value.properties).every(isSchema))) {
    return "Define properties as an object of field schemas.";
  }
  if (Object.hasOwn(value, "required") && (!Array.isArray(value.required) || !value.required.every(name => typeof name === "string")
    || new Set(value.required).size !== value.required.length)) return "List required fields as distinct property names.";
  if (Object.hasOwn(value, "additionalProperties") && !isSchema(value.additionalProperties)) {
    return "Choose whether to allow extra fields or provide a schema for them.";
  }
}

export function editableObjectSchema(value: unknown): ObjectSchema | null {
  return object(value) && value.type === "object" && !schemaIssue(value) ? value as ObjectSchema : null;
}

export function newPropertyIssue(schema: ObjectSchema, name: string): string | undefined {
  if (!name.trim()) return "Enter a field name.";
  if (Object.hasOwn(schema.properties ?? {}, name)) return "This field name already exists.";
}

export function updateSchemaProperty(schema: ObjectSchema, name: string, value: Schema | undefined): ObjectSchema {
  const properties = { ...schema.properties };
  if (value !== undefined) return { ...schema, properties: { ...properties, [name]: value } };
  delete properties[name];
  return { ...schema, properties, ...(schema.required && { required: schema.required.filter(item => item !== name) }) };
}

export function hasSopSchemaIssues(text: string): boolean {
  const sop = editableSop(text);
  return !sop || Boolean(schemaIssue(sop.inputSchema) || schemaIssue(sop.outcomes));
}
