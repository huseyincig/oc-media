"""PyKrita plugin entry point registering the authenticated oc_krita_bridge server."""
import sys

try:
    from krita import Extension, Krita
except Exception:  # Allow import in non-Krita test environments.
    Extension = object
    Krita = None

try:
    from . import bridge_server
except Exception:
    import bridge_server

_EXTENSION = None


class OcKritaBridgeExtension(Extension):
    """Krita extension that starts and stops the loopback bridge server."""

    def __init__(self, parent=None):
        try:
            super().__init__(parent)
        except Exception:
            pass
        self._server = None
        self.last_error = None

    def setup(self):
        if self._server is not None:
            return
        try:
            version = ""
            try:
                if Krita is not None:
                    version = str(Krita.instance().version())
            except Exception:
                version = ""
            server = bridge_server.BridgeServer()
            server.start(krita_version=version)
            self._server = server
            self.last_error = None
        except Exception as exc:
            self.last_error = "%s: %s" % (type(exc).__name__, exc)
            self._server = None
            try:
                sys.stderr.write("oc_krita_bridge failed to start: %s\n" % self.last_error)
            except Exception:
                pass

    def createActions(self, window):
        return None

    def stop(self):
        server = self._server
        self._server = None
        if server is not None:
            try:
                server.stop()
            except Exception:
                pass

    @property
    def server(self):
        return self._server


def unload():
    global _EXTENSION
    extension = _EXTENSION
    _EXTENSION = None
    if extension is not None:
        try:
            extension.stop()
        except Exception:
            pass


if Krita is not None:
    try:
        _EXTENSION = OcKritaBridgeExtension(Krita.instance())
        Krita.instance().addExtension(_EXTENSION)
    except Exception:
        _EXTENSION = None
