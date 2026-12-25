"use strict";

// Ambient `task` scheduler helpers shared by init.js and studio-refresh.js.
// The Rune host provides `task`; lightweight test harnesses without it fall
// back to synchronous runs or setTimeout timers.

/** @returns {TaskLibrary | null} */
function scheduler() {
  return typeof task !== "undefined" && task ? task : null;
}

/** @returns {AbortSignal | null} */
function taskSignal() {
  var s = scheduler();
  return s && s.signal ? s.signal : null;
}

/**
 * Schedule `fn` at the end of the current batch when the host scheduler is
 * available; otherwise run it synchronously.
 * @param {() => any} fn
 * @returns {any} TaskHandle or null in fallback mode
 */
function defer(fn) {
  var s = scheduler();
  if (s && typeof s.defer === "function") return s.defer(fn);
  Promise.resolve().then(function () {
    try { fn(); } catch (ignored) { /* host scheduler unavailable */ }
  });
  return null;
}

/**
 * Run async work without blocking the caller. Uses `task.spawn` when present.
 * @param {() => any} fn
 * @returns {any} TaskHandle or null in fallback mode
 */
function spawn(fn) {
  var s = scheduler();
  if (s && typeof s.spawn === "function") return s.spawn(fn);
  try {
    var result = fn();
    if (result && typeof result.catch === "function") {
      result.catch(function () { /* surfaced by host services */ });
    }
  } catch (ignored) { /* host scheduler unavailable */ }
  return null;
}

/**
 * Cancel a handle returned by defer(), spawn(), delay() or setTimeout().
 * @param {any} handle
 */
function cancel(handle) {
  if (handle === null || handle === undefined) return;
  try {
    if (typeof handle.cancel === "function") {
      handle.cancel();
      return;
    }
    var s = scheduler();
    if (s && typeof s.cancel === "function") {
      s.cancel(handle);
      return;
    }
    clearTimeout(handle);
  } catch (ignored) { /* already fired or torn down */ }
}

/**
 * Schedule `fn` after `seconds`, returning a cancellable handle.
 * @param {number} seconds
 * @param {() => any} fn
 * @returns {any}
 */
function delay(seconds, fn) {
  var s = scheduler();
  if (s && typeof s.delay === "function") return s.delay(seconds, fn);
  return setTimeout(fn, Math.max(0, seconds * 1000));
}

/**
 * One recoverable wait that resolves false when any signal aborts it.
 * @param {number} seconds
 * @param {Array<any>} [signals]
 * @returns {{ promise: Promise<boolean>, cancel: () => void }}
 */
function startWait(seconds, signals) {
  /** @type {any[]} */
  var list = [];
  (signals || []).forEach(function (signal) {
    if (signal) list.push(signal);
  });
  /** @type {any} */
  var handle = null;
  var settled = false;
  /** @type {any[]} */
  var disposers = [];
  /** @type {(ok: boolean) => void} */
  var settle = function () {};
  /** @type {Promise<boolean>} */
  var promise = new Promise(function (/** @type {(ok: boolean) => void} */ resolve) {
    settle = function (ok) {
      if (settled) return;
      settled = true;
      if (!ok) cancel(handle);
      disposers.forEach(function (dispose) {
        try { dispose(); } catch (ignored) { /* listener detached */ }
      });
      resolve(ok);
    };
    list.forEach(function (/** @type {any} */ sig) {
      if (settled || !sig) return;
      if (sig.aborted) {
        settle(false);
        return;
      }
      if (typeof sig.addEventListener === "function") {
        var onAbort = function () { settle(false); };
        sig.addEventListener("abort", onAbort, { once: true });
        disposers.push(function () {
          try { sig.removeEventListener("abort", onAbort); } catch (ignored) { /* detached */ }
        });
      }
    });
    if (!settled) {
      handle = delay(seconds, function () { settle(true); });
    }
  });
  return { promise: promise, cancel: function () { settle(false); } };
}

/**
 * Coalesce repeated triggers into one delayed call. Cancels the pending call
 * when the host task signal is aborted or the caller cancels explicitly.
 * @param {number} seconds
 * @param {() => any} fn
 * @returns {{ trigger: () => void, cancel: () => void }}
 */
function debounce(seconds, fn) {
  /** @type {any} */
  var handle = null;
  /** @type {(() => void) | null} */
  var detach = null;
  function clearDetach() {
    if (!detach) return;
    var off = detach;
    detach = null;
    try { off(); } catch (ignored) { /* already detached */ }
  }
  return {
    trigger: function () {
      cancel(handle);
      handle = null;
      clearDetach();
      var signal = taskSignal();
      if (signal && signal.aborted) return;
      if (signal && typeof signal.addEventListener === "function") {
        var current = signal;
        var onAbort = function () {
          cancel(handle);
          handle = null;
          clearDetach();
        };
        current.addEventListener("abort", onAbort, { once: true });
        detach = function () {
          try { current.removeEventListener("abort", onAbort); } catch (ignored) { /* detached */ }
        };
      }
      handle = delay(seconds, function () {
        handle = null;
        clearDetach();
        var live = taskSignal();
        if (live && live.aborted) return;
        fn();
      });
    },
    cancel: function () {
      clearDetach();
      cancel(handle);
      handle = null;
    }
  };
}

/**
 * Coalesce high-frequency events with a leading call and one trailing call
 * inside a ~24ms window so pointer drags never refresh chrome per raw event.
 * @param {number} seconds
 * @param {() => any} fn
 * @returns {{ trigger: () => void, cancel: () => void }}
 */
function throttle(seconds, fn) {
  var waitMs = Math.max(0, Number(seconds) * 1000 || 0);
  /** @type {any} */
  var handle = null;
  var lastRun = 0;
  var trailing = false;
  function now() {
    try { return Date.now(); } catch (ignored) { return 0; }
  }
  function runTrailing() {
    handle = null;
    var signal = taskSignal();
    if (signal && signal.aborted) { trailing = false; return; }
    trailing = false;
    lastRun = now();
    fn();
  }
  function clearPending() {
    cancel(handle);
    handle = null;
    trailing = false;
  }
  return {
    trigger: function () {
      var signal = taskSignal();
      if (signal && signal.aborted) return;
      var current = now();
      var elapsed = current - lastRun;
      if ((!handle && lastRun === 0) || elapsed >= waitMs) {
        if (handle) { cancel(handle); handle = null; }
        trailing = false;
        lastRun = current;
        fn();
        return;
      }
      trailing = true;
      cancel(handle);
      handle = delay(Math.max(0, waitMs - elapsed) / 1000, runTrailing);
    },
    cancel: clearPending
  };
}

module.exports = {
  taskSignal: taskSignal,
  defer: defer,
  spawn: spawn,
  cancel: cancel,
  delay: delay,
  startWait: startWait,
  debounce: debounce,
  throttle: throttle
};
