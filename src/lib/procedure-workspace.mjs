import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { executeOwned } from "./owned-process.mjs";
import { OperatorError } from "./pilot-controller.mjs";
import { canonical } from "./workspace-controller.mjs";

export const PROCEDURE_REQUEST_LIMIT = 1024 * 1024;
const REVIEW_TTL_MS = 5 * 60 * 1000;
const MAX_REVIEWS = 8;
const key = /^[a-f0-9]{48}(?![\s\S])/;
const digest = /^[a-f0-9]{64}(?![\s\S])/;
const fail = (code, status = 400) => { throw new OperatorError(code, status); };
const token = () => randomBytes(24).toString("hex");
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function fields(value, names) {
  if (!object(value) || Object.keys(value).length !== names.length || names.some(name => !Object.hasOwn(value, name))) {
    fail("invalid_procedure_request");
  }
}

function procedureInput(body) {
  const wire = Object.hasOwn(body, "wire_version");
  fields(body, ["mode", "operation", "payload", ...(wire ? ["wire_version"] : [])]);
  if (wire && ![1, 2].includes(body.wire_version)) fail("invalid_procedure_request");
  const { operation, payload, wire_version } = JSON.parse(canonical(body));
  return { operation, payload, ...(wire ? { wire_version } : {}) };
}

function authorProfileInput(body) {
  fields(body, ["mode", "operation", "procedure_id", "wire_version"]);
  if (!["procedure.source.create", "procedure.source.import"].includes(body.operation)
    || typeof body.procedure_id !== "string" || !/^[a-z][a-z0-9._-]{0,63}(?![\s\S])/.test(body.procedure_id)
    || ![1, 2].includes(body.wire_version)) fail("invalid_procedure_request");
  return { mode: body.mode, operation: body.operation, procedure_id: body.procedure_id, wire_version: body.wire_version };
}

export function createProcedureWorkspace({ env = process.env, run = executeOwned, clock = Date.now, platform = process.platform, arch = process.arch } = {}) {
  const origin = env.ZENITH_OPERATOR_ORIGIN || "http://127.0.0.1:4208";
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) {
    fail("invalid_operator_origin");
  }
  const ownerRoot = env.ZENITH_PROCEDURE_OWNER_ROOT;
  const selection = env.ZENITH_PROCEDURE_WORKSPACE_SHA256;
  const enabled = env.ZENITH_LOCAL_OPERATOR === "1" && platform === "darwin" && arch === "arm64"
    && typeof ownerRoot === "string" && path.isAbsolute(ownerRoot) && path.normalize(ownerRoot) === ownerRoot
    && typeof selection === "string" && digest.test(selection);
  const adapter = path.resolve("profiles/process-macos/procedure_workspace.py");
  const csrf = token();
  const reviews = new Map();
  let busy = false;
  let cleanupUnresolved = false;

  function admit(req, write = false) {
    if (!enabled) fail("procedure_workspace_disabled", 403);
    if (new URL(req.url).origin !== origin || req.headers.get("host") !== url.host) fail("wrong_host", 403);
    const from = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
    if ((from && from !== origin) || (site && !["same-origin", "none"].includes(site))) fail("wrong_origin", 403);
    if (write && (from !== origin || req.headers.get("content-type") !== "application/json"
      || req.headers.get("x-zenith-csrf") !== csrf)) fail("cross_site_action", 403);
  }

  async function invoke(input) {
    if (cleanupUnresolved) fail("controller_cleanup_unresolved", 503);
    if (busy) fail("procedure_workspace_busy", 409);
    const encoded = canonical(input);
    const maxInput = PROCEDURE_REQUEST_LIMIT + 4096;
    if (Buffer.byteLength(encoded) > maxInput) fail("request_too_large", 413);
    busy = true;
    try {
      const result = await run(path.join(ownerRoot, "venv/bin/python"), ["-I", "-B", adapter, ownerRoot, selection], {
        input: encoded, maxInput, timeout: 30_000, maxBuffer: 4_520_000, shell: false,
        env: { HOME: os.homedir(), PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
      });
      const reply = JSON.parse(result.stdout);
      if (!object(reply)) fail("procedure_workspace_incompatible", 502);
      if (reply.error) {
        if (typeof reply.error !== "string" || !/^[a-z][a-z0-9_]{0,62}$/.test(reply.error)) {
          fail("procedure_workspace_incompatible", 502);
        }
        const status = ["procedure_review_missing", "procedure_original_result_absent"].includes(reply.error) ? 404
          : ["procedure_v2_unavailable", "procedure_read_only_recovery_unavailable"].includes(reply.error) ? 501
            : ["procedure_workspace_busy", "procedure_review_changed", "procedure_original_issue_unconfirmed",
              "procedure_original_issuer_changed", "version_conflict"].includes(reply.error) ? 409
              : reply.error === "invalid_procedure_request" ? 400
                : reply.error === "forbidden" || reply.error === "unauthenticated" ? 403 : 503;
        fail(reply.error, status);
      }
      return reply;
    } catch (error) {
      if (error instanceof OperatorError) throw error;
      if (error.code === "OPERATOR_CLEANUP_UNRESOLVED") {
        cleanupUnresolved = true;
        fail("controller_cleanup_unresolved", 503);
      }
      const code = input.mode === "recover" ? "procedure_result_unavailable"
        : ["apply", "retry"].includes(input.mode) ? "procedure_command_unconfirmed" : "procedure_workspace_unavailable";
      fail(code, 503);
    } finally {
      busy = false;
    }
  }

  function result(reply) {
    if (!object(reply.result)) fail("procedure_workspace_incompatible", 502);
    return { schema: "hub.procedure-workspace-result.v1", result: reply.result };
  }

  return {
    enabled,
    admitMutation: (req) => admit(req, true),
    async get(req) {
      const schema = "hub.procedure-workspace.v1";
      if (!enabled) return { schema, mode: "disabled" };
      admit(req);
      const { namespace, store, wire_versions, recovery_scope } = await invoke({ mode: "status" });
      if (typeof namespace !== "string" || !object(store)
        || (wire_versions !== undefined && (!Array.isArray(wire_versions) || wire_versions[0] !== 1
          || wire_versions.length > 2 || (wire_versions.length === 2 && wire_versions[1] !== 2)))
        || (recovery_scope !== undefined && (!wire_versions?.includes(2) || !digest.test(recovery_scope)))) {
        fail("procedure_workspace_incompatible", 502);
      }
      return { schema, mode: "local", csrf, namespace, store, max_request_bytes: PROCEDURE_REQUEST_LIMIT,
        ...(wire_versions ? { wire_versions } : {}), ...(recovery_scope ? { recovery_scope } : {}) };
    },
    async post(req, body) {
      admit(req, true);
      switch (body?.mode) {
        case "check-author-profile": {
          const input = authorProfileInput(body);
          const { namespace, store, operation, procedure_id, wire_version, selection } = await invoke(input);
          if (typeof namespace !== "string" || !object(store) || operation !== input.operation
            || procedure_id !== input.procedure_id || wire_version !== input.wire_version
            || !["profile-selected", "owner-approval-needed"].includes(selection)) {
            fail("procedure_workspace_incompatible", 502);
          }
          return { schema: "hub.procedure-author-profile.v1", namespace, store, operation, procedure_id, wire_version, selection };
        }
        case "read": {
          const selection = procedureInput(body);
          return result(await invoke({ mode: "read", ...selection, request_id: token() }));
        }
        case "review": {
          const selection = procedureInput(body);
          const id = token();
          for (const [older, value] of reviews) if (value.expires <= clock()) reviews.delete(older);
          if (reviews.size >= MAX_REVIEWS) fail("too_many_procedure_reviews", 429);
          const { preview } = await invoke({ mode: "review", ...selection, request_id: id });
          if (!object(preview) || preview.request_id !== id || !digest.test(preview.command_sha256 || "")
            || (preview.wire_version ?? 1) !== (selection.wire_version ?? 1)) {
            fail("procedure_workspace_incompatible", 502);
          }
          const expires = clock() + REVIEW_TTL_MS;
          reviews.set(id, { selection, digest: preview.command_sha256, expires });
          return { schema: "hub.procedure-review.v1", review: { ...preview, id, expires_at_ms: expires } };
        }
        case "apply": {
          fields(body, ["mode", "review_id"]);
          if (typeof body.review_id !== "string" || !key.test(body.review_id)) fail("invalid_procedure_request");
          const plan = reviews.get(body.review_id);
          if (!plan || plan.expires <= clock()) {
            reviews.delete(body.review_id);
            fail("procedure_review_expired", 409);
          }
          const reply = await invoke({ mode: "apply", request_id: body.review_id, ...plan.selection,
            command_sha256: plan.digest });
          reviews.delete(body.review_id);
          return result(reply);
        }
        case "recover":
        case "retry": {
          fields(body, ["mode", "review_id"]);
          if (typeof body.review_id !== "string" || !key.test(body.review_id)) fail("invalid_procedure_request");
          return result(await invoke({ mode: body.mode, request_id: body.review_id }));
        }
        default: fail("invalid_procedure_request");
      }
    },
  };
}
