"""Loopback-only authenticated HTTP server and Qt main-thread dispatcher for Krita 5.x."""
import hmac
import json
import math
import os
import secrets
import socketserver
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    from PyQt5.QtCore import QCoreApplication, QObject, Qt, pyqtSignal
except ImportError:
    try:
        from PyQt6.QtCore import QCoreApplication, QObject, Qt, pyqtSignal
    except ImportError:
        QCoreApplication = None

        class _FallbackSignal:
            def __init__(self):
                self._slots = []

            def connect(self, slot, *_args):
                self._slots.append(slot)

            def emit(self, value):
                for slot in list(self._slots):
                    slot(value)

        class pyqtSignal:
            def __init__(self, *_args):
                self._name = None

            def __set_name__(self, owner, name):
                self._name = "_signal_" + name

            def __get__(self, instance, owner=None):
                if instance is None:
                    return self
                signal = instance.__dict__.get(self._name)
                if signal is None:
                    signal = _FallbackSignal()
                    instance.__dict__[self._name] = signal
                return signal

        class QObject:
            def __init__(self, *_args, **_kwargs):
                pass

        class _FallbackQt:
            class ConnectionType:
                QueuedConnection = 1

            QueuedConnection = 1

        Qt = _FallbackQt()

try:
    from . import ops as bridge_ops
except Exception:
    import ops as bridge_ops

BRIDGE_VERSION = "1.0.0"
PORT_START = 19797
PORT_END = 19820
MAX_REQUEST_BYTES = 16 * 1024 * 1024
TOKEN_HEADER = "X-OC-Krita-Token"
REQUEST_ID_HEADER = "X-OC-Request-Id"
RPC_PATH = "/v1/rpc"
CANCEL_PATH = "/v1/cancel"
MAX_REQUEST_ID_CHARS = 64
MAX_PENDING_CANCELS = 64
DISCOVERY_FILE_NAME = "oc_krita_bridge.json"
DEFAULT_BRIDGE_TIMEOUT_SECONDS = 30.0
MAX_BRIDGE_TIMEOUT_SECONDS = 600.0
EPOCH_MILLISECONDS_THRESHOLD = 100000000000.0


def _payload_timeout_seconds(payload, now=None):
    if not isinstance(payload, dict): return DEFAULT_BRIDGE_TIMEOUT_SECONDS
    now = time.time() if now is None else now
    candidates = []
    raw_timeout = payload.get("timeoutMs")
    if raw_timeout is not None:
        try: value = float(raw_timeout)
        except (TypeError, ValueError): value = None
        if value is not None and math.isfinite(value) and value > 0: candidates.append(value / 1000.0)
    raw_deadline = payload.get("deadlineMs")
    if raw_deadline is not None:
        try: value = float(raw_deadline)
        except (TypeError, ValueError): value = None
        if value is not None and math.isfinite(value):
            remaining = value / 1000.0 - now if value > EPOCH_MILLISECONDS_THRESHOLD else value / 1000.0
            candidates.append(max(0.0, remaining))
    if not candidates: return DEFAULT_BRIDGE_TIMEOUT_SECONDS
    return max(0.0, min(min(candidates), MAX_BRIDGE_TIMEOUT_SECONDS))


def resolve_discovery_path():
    if sys.platform.startswith("win"):
        base = os.environ.get("APPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Roaming")
        return os.path.join(base, "krita", DISCOVERY_FILE_NAME)
    if sys.platform == "darwin":
        return os.path.join(os.path.expanduser("~"), "Library", "Application Support", "krita", DISCOVERY_FILE_NAME)
    data_home = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
    return os.path.join(data_home, "krita", DISCOVERY_FILE_NAME)


def _path_within(path_value, root_value):
    try:
        return os.path.commonpath([path_value, root_value]) == root_value
    except ValueError:
        return False


def _token_ok(provided, expected):
    try:
        return hmac.compare_digest(str(provided or "").encode("utf-8"), str(expected or "").encode("utf-8"))
    except Exception:
        return False


def _qt_event_loop_ready():
    if QCoreApplication is None:
        return False
    try:
        return QCoreApplication.instance() is not None
    except Exception:
        return False


class MainThreadDispatcher(QObject):
    """Serializes libkis calls onto the Qt main thread with a single-flight lock and deadline fence."""

    _request = pyqtSignal(object)

    def __init__(self, handler):
        try:
            super().__init__()
        except Exception:
            pass
        self._handler = handler
        self._lock = threading.Lock()
        self._state_lock = threading.Lock()
        self._active = {}
        self._pending_cancels = {}
        queued = getattr(getattr(Qt, "ConnectionType", Qt), "QueuedConnection", 1)
        try:
            self._request.connect(self._run_on_main, queued)
        except Exception:
            self._request.connect(self._run_on_main)

    def _release_lock_once(self, envelope):
        with self._state_lock:
            if envelope.get("lock_released"): return False
            envelope["lock_released"] = True
        try:
            self._lock.release()
        except RuntimeError:
            pass
        return True

    def _run_on_main(self, envelope):
        result = {"ok": False, "code": "BRIDGE_TIMEOUT", "error": "Request was retired before dispatch."}
        started = False
        try:
            with self._state_lock:
                if envelope.get("cancelled") or envelope.get("expired"):
                    if envelope.get("result") is None: envelope["result"] = result
                    return
                if time.monotonic() >= envelope.get("deadline", float("inf")):
                    envelope["expired"] = True
                    envelope["cancelled"] = True
                    if envelope.get("result") is None: envelope["result"] = result
                    return
                envelope["started"] = True
                started = True
            try:
                payload = envelope.get("payload")
                deadline = envelope.get("deadline")
                if isinstance(payload, dict) and deadline is not None:
                    payload = dict(payload)
                    payload["_ocDeadlineMonotonic"] = deadline
                    if envelope.get("cancel_event") is not None:
                        payload["_ocCancelEvent"] = envelope["cancel_event"]
                value = self._handler(payload)
                if not isinstance(value, dict): value = {"value": value}
                result = {"ok": True, "data": value}
            except Exception as exc:
                result = {"ok": False, "code": str(getattr(exc, "code", "BRIDGE_ERROR")), "error": "%s: %s" % (type(exc).__name__, exc)}
        finally:
            with self._state_lock:
                if started and not envelope.get("cancelled"):
                    envelope["result"] = result
                elif envelope.get("result") is None:
                    envelope["result"] = result
                envelope["done"] = True
            try:
                envelope["event"].set()
            except Exception:
                pass
            self._release_lock_once(envelope)

    def cancel(self, request_id):
        """Flag a request as cancelled. Callable from any thread; returns True when it was active."""
        release = False
        with self._state_lock:
            envelope = self._active.get(request_id)
            if envelope is None:
                # The cancel notice may overtake its request on a separate connection.
                self._pending_cancels[request_id] = True
                while len(self._pending_cancels) > MAX_PENDING_CANCELS:
                    del self._pending_cancels[next(iter(self._pending_cancels))]
                return False
            envelope["cancel_event"].set()
            if not envelope.get("started") and not envelope.get("done"):
                envelope["cancelled"] = True
                envelope["result"] = {"ok": False, "code": "BRIDGE_CANCELLED", "error": "Request was cancelled before dispatch."}
                release = True
        if release:
            self._release_lock_once(envelope)
            envelope["event"].set()
        return True

    def invoke(self, payload, timeout=None, request_id=None):
        if request_id:
            with self._state_lock:
                if self._pending_cancels.pop(request_id, False):
                    return {"ok": False, "code": "BRIDGE_CANCELLED", "error": "Request was cancelled before dispatch."}
        if not self._lock.acquire(False):
            return {"ok": False, "code": "BRIDGE_BUSY", "error": "Krita bridge is busy processing another request."}
        timeout_seconds = _payload_timeout_seconds(payload) if timeout is None else max(0.0, min(float(timeout), MAX_BRIDGE_TIMEOUT_SECONDS))
        event = threading.Event()
        envelope = {"payload": payload, "event": event, "result": None, "deadline": time.monotonic() + timeout_seconds, "cancelled": False, "expired": False, "started": False, "done": False, "lock_released": False, "cancel_event": None}
        if request_id:
            envelope["cancel_event"] = threading.Event()
            with self._state_lock:
                self._active[request_id] = envelope
        try:
            return self._dispatch_and_wait(envelope, event, timeout_seconds)
        finally:
            if request_id:
                with self._state_lock:
                    if self._active.get(request_id) is envelope:
                        del self._active[request_id]

    def _dispatch_and_wait(self, envelope, event, timeout_seconds):
        try:
            if _qt_event_loop_ready():
                self._request.emit(envelope)
            else:
                self._run_on_main(envelope)
        except Exception:
            with self._state_lock:
                envelope["cancelled"] = True
                envelope["expired"] = True
                if envelope.get("result") is None:
                    envelope["result"] = {"ok": False, "code": "BRIDGE_TIMEOUT", "error": "Request could not be queued and was retired."}
            self._release_lock_once(envelope)
            try: event.set()
            except Exception: pass
            raise
        if not event.wait(timeout_seconds):
            timeout_result = {"ok": False, "code": "BRIDGE_TIMEOUT", "error": "Timed out waiting for Krita main thread."}
            release = False
            with self._state_lock:
                if not envelope.get("done"):
                    envelope["cancelled"] = True
                    envelope["expired"] = True
                    if envelope.get("result") is None: envelope["result"] = timeout_result
                    if not envelope.get("started") and not envelope.get("lock_released"):
                        envelope["lock_released"] = True
                        release = True
                else:
                    event.set()
            if release:
                try: self._lock.release()
                except RuntimeError: pass
            result = envelope.get("result")
            if isinstance(result, dict): return result
            return timeout_result
        with self._state_lock:
            result = envelope.get("result")
        if not isinstance(result, dict):
            return {"ok": False, "code": "BRIDGE_ERROR", "error": "Dispatcher returned no result."}
        return result


class _BridgeHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def server_bind(self):
        # HTTPServer.server_bind() calls socket.getfqdn(), blocking 20+ seconds on macOS.
        socketserver.TCPServer.server_bind(self)
        host, port = self.server_address[:2]
        self.server_name = str(host)
        self.server_port = int(port)


class BridgeServer:
    """Owns the loopback HTTP server, ephemeral token, and discovery file."""

    def __init__(self, port_start=PORT_START, port_end=PORT_END, token=None, discovery_path=None, handler=None, allowed_roots=None):
        self.port_start = int(port_start)
        self.port_end = int(port_end)
        self.token = token or secrets.token_urlsafe(32)
        self.discovery_path = discovery_path or resolve_discovery_path()
        self.handler = handler or bridge_ops.dispatch_op
        self.allowed_roots = allowed_roots
        self.dispatcher = MainThreadDispatcher(self._dispatch_payload)
        self.httpd = None
        self.thread = None
        self.port = None
        self.started_at = None
        self.krita_version = ""

    @property
    def url(self):
        return "http://127.0.0.1:%d" % int(self.port) if self.port is not None else ""

    def _dispatch_payload(self, payload):
        if not isinstance(payload, dict):
            raise ValueError("Bridge request must be a JSON object.")
        op = payload.get("op")
        if not isinstance(op, str) or not op.strip():
            raise ValueError("Bridge request requires a non-empty string op.")
        args = payload.get("args")
        if args is None: args = {}
        if not isinstance(args, dict):
            raise ValueError("Bridge request args must be a JSON object.")
        deadline = payload.get("_ocDeadlineMonotonic")
        handler_args = args
        if deadline is not None:
            handler_args = dict(args)
            handler_args["_oc_deadline_monotonic"] = deadline
        cancel_event = payload.get("_ocCancelEvent")
        if cancel_event is not None:
            handler_args = dict(handler_args)
            handler_args["_oc_cancel_event"] = cancel_event
        allowed_root = payload.get("allowedRoot")
        if allowed_root is not None:
            if not isinstance(allowed_root, str) or not allowed_root.strip() or "\0" in allowed_root:
                raise ValueError("Bridge request allowedRoot must be a non-empty path string.")
            root = os.path.realpath(allowed_root)
            raw_root = str(allowed_root).strip().replace("\\", "/").rstrip("/")
            is_raw_root = not raw_root or (len(raw_root) == 2 and raw_root[0].isalpha() and raw_root[1] == ":")
            if is_raw_root or os.path.dirname(root) == root:
                raise ValueError("Bridge request allowedRoot must not be a filesystem root.")
            configured = self.allowed_roots
            if configured is None:
                raw_roots = os.environ.get("OC_KRITA_ALLOWED_ROOTS", "")
                configured = [part.strip() for part in raw_roots.replace(",", os.pathsep).split(os.pathsep) if part.strip()]
            elif isinstance(configured, str):
                configured = [part.strip() for part in configured.replace(",", os.pathsep).split(os.pathsep) if part.strip()]
            if configured:
                norm_root = os.path.normcase(root)
                roots = [os.path.normcase(os.path.realpath(item)) for item in configured if isinstance(item, str) and item.strip()]
                if not any(_path_within(norm_root, allowed) for allowed in roots):
                    raise ValueError("Bridge request allowedRoot is outside OC_KRITA_ALLOWED_ROOTS.")
            try:
                common = os.path.commonpath([root, os.path.realpath(allowed_root)])
            except ValueError as exc:
                raise ValueError("Invalid allowedRoot path: %s" % exc) from exc
            if common != root:
                raise ValueError("Invalid allowedRoot confinement.")
            allowed_root = root
        return self.handler(op.strip(), handler_args, allowed_root)

    def start(self, krita_version=""):
        if self.httpd is not None: return self.port
        self.krita_version = str(krita_version or "")
        handler_class = _make_handler(self)
        last_error = None
        for port in range(self.port_start, self.port_end + 1):
            try:
                httpd = _BridgeHTTPServer(("127.0.0.1", port), handler_class)
            except OSError as exc:
                last_error = exc
                continue
            self.httpd = httpd
            self.port = port
            break
        if self.httpd is None:
            raise RuntimeError("No free loopback port in %d..%d: %s" % (self.port_start, self.port_end, last_error))
        self.started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        self.thread = threading.Thread(
            target=self.httpd.serve_forever, kwargs={"poll_interval": 0.25},
            name="oc-krita-bridge", daemon=True,
        )
        self.thread.start()
        self._write_discovery()
        return self.port

    def _write_discovery(self):
        payload = {
            "pid": os.getpid(),
            "port": self.port,
            "token": self.token,
            "url": self.url,
            "kritaVersion": self.krita_version,
            "bridgeVersion": BRIDGE_VERSION,
            "startedAt": self.started_at,
        }
        directory = os.path.dirname(self.discovery_path)
        if directory:
            os.makedirs(directory, exist_ok=True)
        temp_path = "%s.%d.%s.tmp" % (self.discovery_path, os.getpid(), secrets.token_hex(6))
        fd = os.open(temp_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(payload, handle, ensure_ascii=False)
            os.replace(temp_path, self.discovery_path)
        except Exception:
            try:
                os.unlink(temp_path)
            except OSError:
                pass
            raise

    def _remove_discovery(self):
        try:
            with open(self.discovery_path, "r", encoding="utf-8") as handle:
                current = json.load(handle)
            if current.get("token") == self.token and int(current.get("pid", -1)) == os.getpid():
                os.unlink(self.discovery_path)
        except Exception:
            pass

    def stop(self):
        httpd, thread = self.httpd, self.thread
        self.httpd = None
        self.thread = None
        if httpd is not None:
            try: httpd.shutdown()
            except Exception: pass
            try: httpd.server_close()
            except Exception: pass
        if thread is not None:
            try: thread.join(timeout=2.0)
            except Exception: pass
        self._remove_discovery()


def _make_handler(bridge):
    class BridgeRequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "OcKritaBridge/" + BRIDGE_VERSION
        timeout = MAX_BRIDGE_TIMEOUT_SECONDS + 60.0

        def log_message(self, format, *args):
            return None

        def handle_one_request(self):
            try:
                return BaseHTTPRequestHandler.handle_one_request(self)
            except (TimeoutError, OSError):
                self.close_connection = True

        def _send_json(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(body)
            except OSError:
                pass

        def _error(self, status, code, error):
            self.close_connection = True
            self._send_json(status, {"ok": False, "code": code, "error": error})

        def _host_ok(self):
            host = (self.headers.get("Host") or "").strip().lower()
            port = int(bridge.port) if bridge.port is not None else -1
            return host in ("127.0.0.1:%d" % port, "localhost:%d" % port)

        def _reject_origin(self):
            if self.headers.get("Origin") is not None:
                self._error(403, "ORIGIN_NOT_ALLOWED", "Requests carrying an Origin header are not allowed.")
                return True
            return False

        def do_POST(self):
            if self._reject_origin(): return
            if not self._host_ok():
                self._error(403, "INVALID_HOST", "Host header must be 127.0.0.1:<port> or localhost:<port>.")
                return
            route = self.path.split("?", 1)[0]
            if route not in (RPC_PATH, CANCEL_PATH):
                self._error(404, "NOT_FOUND", "Not found.")
                return
            if not _token_ok(self.headers.get(TOKEN_HEADER, ""), bridge.token):
                self._error(401, "UNAUTHORIZED", "Invalid or missing X-OC-Krita-Token.")
                return
            raw_length = self.headers.get("Content-Length")
            try:
                length = int(raw_length) if raw_length is not None else -1
            except (TypeError, ValueError):
                length = -1
            if length < 0:
                self._error(411, "LENGTH_REQUIRED", "Content-Length header is required.")
                return
            if length > MAX_REQUEST_BYTES:
                self._error(413, "REQUEST_TOO_LARGE", "Request exceeds the 16 MiB limit.")
                return
            try:
                raw_body = self.rfile.read(length) if length else b""
            except (TimeoutError, OSError):
                self._error(408, "REQUEST_TIMEOUT", "Timed out reading request body.")
                return
            if len(raw_body) != length:
                self._error(400, "INCOMPLETE_BODY", "Request body ended early.")
                return
            try:
                payload = json.loads(raw_body.decode("utf-8")) if raw_body else None
            except Exception:
                self._error(400, "BAD_JSON", "Request body must be valid UTF-8 JSON.")
                return
            if not isinstance(payload, dict):
                self._error(400, "BAD_REQUEST", "Request body must be a JSON object.")
                return
            request_id = (self.headers.get(REQUEST_ID_HEADER) or "").strip()
            if len(request_id) > MAX_REQUEST_ID_CHARS:
                request_id = ""
            if route == CANCEL_PATH:
                if not request_id:
                    self._error(400, "BAD_REQUEST", "A valid X-OC-Request-Id header is required.")
                    return
                self._send_json(200, {"ok": True, "data": {"cancelled": bridge.dispatcher.cancel(request_id)}})
                return
            result = bridge.dispatcher.invoke(payload, timeout=_payload_timeout_seconds(payload), request_id=request_id or None)
            self._send_json(200, result)

        def do_GET(self):
            if self._reject_origin(): return
            self._error(405, "METHOD_NOT_ALLOWED", "Only POST /v1/rpc is supported.")

    return BridgeRequestHandler
