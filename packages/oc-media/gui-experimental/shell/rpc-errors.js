"use strict";

// Shared OC-Media Studio RPC error, response-envelope and retry helpers.
// Kept separate from rpc-helpers.js so the RPC client and retry engine can
// share one error taxonomy without circular imports.

/** Top-level result keys of the oc-media RPC contract (never wrapper metadata). */
/** @type {Record<string, number>} */
var RPC_RESULT_KEYS = {
  effortMode: 1,
  resolvedDirectorVariant: 1,
  directorId: 1,
  configPaths: 1,
  roles: 1,
  activeWorkers: 1,
  workerDetails: 1,
  activity: 1,
  brandSummary: 1,
  toolHealth: 1,
  recentPreviews: 1,
  appliedModel: 1,
  warning: 1,
  workspaceRoot: 1,
  assets: 1,
  ok: 1,
  normalizedPath: 1,
  compareWithPath: 1,
  error: 1
};

/** @param {any} value @returns {boolean} */
function mentionsRpcUnavailable(value) {
  if (!value) return false;
  if (typeof value === "string") return /rpc[._\s-]?unavailable/i.test(value);
  if (typeof value !== "object") return false;
  return (
    mentionsRpcUnavailable(value.error) ||
    mentionsRpcUnavailable(value.message) ||
    mentionsRpcUnavailable(value.code)
  );
}

/** @param {any} response @returns {boolean} */
function responseIsRpcUnavailable(response) {
  if (!response || typeof response !== "object") return false;
  if (mentionsRpcUnavailable(response.error) || mentionsRpcUnavailable(response.text)) return true;
  var body = response.json;
  if (typeof body === "string") return mentionsRpcUnavailable(body);
  return Boolean(body && typeof body === "object" && mentionsRpcUnavailable(body));
}

/** @param {string} message @param {any} response @returns {Error} */
function serverError(message, response) {
  /** @type {any} */
  var err = new Error(message);
  var status = response && typeof response.status === "number" ? response.status : 0;
  err.status = status;
  err.rpcUnavailable = responseIsRpcUnavailable(response);
  err.transient =
    status === 0 ||
    status === 404 ||
    status === 408 ||
    status === 429 ||
    status >= 500 ||
    err.rpcUnavailable;
  return /** @type {Error} */ (err);
}

/** @param {any} value @param {(key: string) => string} [translate] @returns {string} */
function errorText(value, translate) {
  var fallback = translate ? translate("error.unknown") : "Unknown error";
  if (!value) return fallback;
  if (typeof value === "string") return value;
  if (value.message) return String(value.message);
  try {
    return String(value);
  } catch (ignored) {
    return fallback;
  }
}

/** Unwrap the HTTP RPC `{ output: ... }` envelope when present. @param {any} body @returns {any} */
function unwrapEnvelope(body) {
  var current = body;
  for (var depth = 0; depth < 4; depth += 1) {
    if (!current || typeof current !== "object" || Array.isArray(current)) break;
    if (!Object.prototype.hasOwnProperty.call(current, "output")) break;
    var inner = current.output;
    if (!inner || typeof inner !== "object") break;
    var hasResultKey = Object.keys(RPC_RESULT_KEYS).some(function (key) {
      return Object.prototype.hasOwnProperty.call(current, key);
    });
    if (hasResultKey) break;
    current = inner;
  }
  return current;
}

/** Extract a structured error message. @param {any} response @param {(key: string) => string} [translate] @returns {string} */
function responseErrorText(response, translate) {
  var body = response && response.json;
  if (body && typeof body === "object") {
    if (body.message) return errorText(body.message, translate);
    if (body.error) return errorText(body.error, translate);
  }
  if (typeof body === "string" && body) return body;
  if (response && typeof response.error === "string" && response.error) return response.error;
  if (response && typeof response.text === "string" && response.text) return response.text;
  return translate ? translate("error.serverRequestFailed") : "Server request failed";
}

/** @template T @param {any} response @param {(key: string) => string} [translate] @returns {T} */
function unwrapResponse(response, translate) {
  if (!response || typeof response !== "object") {
    throw serverError(
      translate ? translate("error.emptyResponse") : "Empty server response",
      null
    );
  }
  if (!response.ok) {
    throw serverError(responseErrorText(response, translate), response);
  }
  if (response.json !== undefined && response.json !== null) {
    return /** @type {T} */ (unwrapEnvelope(response.json));
  }
  if (typeof response.text === "string" && response.text) {
    try {
      return /** @type {T} */ (unwrapEnvelope(JSON.parse(response.text)));
    } catch (ignored) {
      return /** @type {T} */ (/** @type {any} */ (response.text));
    }
  }
  return /** @type {T} */ (/** @type {any} */ (response.json));
}

/** @param {any} err @returns {boolean} */
function isRetryableError(err) {
  if (!err) return false;
  if (err.rpcUnavailable || err.transient) return true;
  var status = typeof err.status === "number" ? err.status : -1;
  if (status === 0 || status === 404 || status === 408 || status === 429 || status >= 500) return true;
  var message = String(err.message || err).toLowerCase();
  if (message.indexOf("rpc.unavailable") >= 0 || message.indexOf("rpc unavailable") >= 0) return true;
  return /(empty server response|server request failed|failed to fetch|econnrefused|econnreset|network|offline|timed? ?out|not connected|starting)/.test(message);
}

module.exports = {
  RPC_RESULT_KEYS: RPC_RESULT_KEYS,
  mentionsRpcUnavailable: mentionsRpcUnavailable,
  responseIsRpcUnavailable: responseIsRpcUnavailable,
  serverError: serverError,
  errorText: errorText,
  unwrapEnvelope: unwrapEnvelope,
  responseErrorText: responseErrorText,
  unwrapResponse: unwrapResponse,
  isRetryableError: isRetryableError
};
