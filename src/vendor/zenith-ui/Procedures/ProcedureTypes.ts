export type ProcedureJSON = Record<string, unknown>;

export type ProcedureStore = {
  store_id: string;
  dataset_epoch: string;
  activation_id: string;
};

export type ProcedureFileRef = {
  id: string;
  revisionId: string;
  sha256: string;
  byteLength: number;
  mediaType: string;
};

export type ProcedureDisplayMetadata = { title: string; summary?: string };

export type ProcedurePendingCommand = { id: string; procedureId: string };

export type ProcedureSourceSummary = {
  procedure_id: string;
  source_version: number;
  source_mode: "native" | "imported";
  source_ref: ProcedureFileRef;
  reconciliation: "native" | "unreconciled" | "reconciled";
  displayMetadata?: ProcedureDisplayMetadata | null;
  recordedAtMs?: number;
};

export type ProcedureOrigin = { repository: string; revision: string; path: string };
export type ProcedureInstruction = {
  name: string;
  artifact: ProcedureFileRef;
  role: string;
  step_ids: string[];
  resource_requirements: string[];
};

export type ProcedureSource = ProcedureSourceSummary & {
  semanticContent: ProcedureJSON;
  originalAuthor: string | null;
  authenticatedSubmitter: string;
  reconciliationEvidence: ProcedureFileRef | null;
  originals: { name: string; artifact: ProcedureFileRef; origin: ProcedureOrigin | null }[];
  instructions: ProcedureInstruction[];
};

export type ProcedureAttachmentDraft = {
  file: File;
  name: string;
  mediaType: string;
  origin: ProcedureOrigin;
  role: string;
  stepIds: string;
  resources: string;
};

export type ProcedureAuthor = {
  mode: "create" | "import" | "revise";
  procedureId: string;
  content: string;
  assertedAuthor: string;
  originals: ProcedureAttachmentDraft[];
  instructions: ProcedureAttachmentDraft[];
  retainedSource?: ProcedureSource;
  displayMetadata?: ProcedureDisplayMetadata;
  originalReplacement?: string[];
  keepInstructions: boolean;
};

export type ProcedureWriteOperation =
  | "procedure.source.create" | "procedure.source.import" | "procedure.source.revise"
  | "procedure.source.reconcile" | "procedure.publish";

export type ProcedureReview = {
  id: string;
  request_id: string;
  operation: ProcedureWriteOperation;
  namespace: string;
  store: ProcedureStore;
  command_sha256: string;
  wire_version?: 1 | 2;
  expires_at_ms: number;
  payload: ProcedureJSON;
  attachments: { kind: string; name: string; media_type: string; byte_length: number; sha256: string }[];
};

export type ProcedureRuntimePin = { process_id: string; process_version: string; compilation_hash: string };

export type ProcedurePublicationSummary = {
  bindingRef: ProcedureFileRef;
  pin: ProcedureRuntimePin;
  manifest: { content_hash: string; media_type: string; byte_length: number };
  publishedAtMs: number;
};

export type ProcedurePublicationEligibility = {
  state: "eligible" | "source_superseded" | "selection_unavailable" | "selection_mismatch";
  observedAtMs: number;
};

export type ProcedureTextPreview = { artifact: ProcedureFileRef; text: string; truncated: boolean };

export type ProcedureSourceComparison = { selected: ProcedureSource; catalogHead: ProcedureSource };

export type ProcedurePublication = {
  sourceRef: ProcedureFileRef;
  publicationRef: ProcedureFileRef;
  version: string;
  selection: ProcedureJSON;
};

export type ProcedureReceipt = {
  requestId: string;
  operation: ProcedureWriteOperation;
  recovered: boolean;
  continued?: boolean;
  source: ProcedureSourceSummary | null;
  publication: ProcedurePublication | null;
};
