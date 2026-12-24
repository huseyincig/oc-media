"use strict";

// Retry classification for transient RPC and startup failures handled by
// studio-refresh.js. Kept separate from rpc-helpers.js so that module stays
// self-contained when loaded by unit tests in a bare VM context.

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

module.exports = { isRetryableError: isRetryableError };
