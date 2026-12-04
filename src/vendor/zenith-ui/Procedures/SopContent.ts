import type { ProcedureJSON } from "./ProcedureTypes.ts";

type Action = { operation: string; meaning: string };

export type SopCore = {
  id: string;
  version: string;
  applicability: string[];
  rules: string[];
  actions: Action[];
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
