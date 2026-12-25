"""PyKrita plugin entry point registering the authenticated oc_krita_bridge server."""
import os
import sys

try:
    from krita import Extension, Krita
except Exception:  # Allow import in non-Krita test environments.
    Extension = object
    Krita = None

try:
    from PyQt5.QtCore import QTimer
    from PyQt5.QtWidgets import QApplication
except ImportError:
    try:
        from PyQt6.QtCore import QTimer
        from PyQt6.QtWidgets import QApplication
    except ImportError:
        QTimer = None
        QApplication = None

try:
    from . import bridge_server
except Exception:
    import bridge_server

_EXTENSION = None


def _is_background_mode():
    return os.environ.get("OC_KRITA_BACKGROUND", "").strip().lower() in ("1", "true", "yes")


def _hide_qwindow(window):
    if window is None:
        return
    try:
        qwin = window.qwindow() if hasattr(window, "qwindow") else window
        if qwin is not None and hasattr(qwin, "hide"):
            qwin.hide()
    except Exception:
        pass


def _hide_all_krita_windows():
    if Krita is None:
        return
    try:
        inst = Krita.instance()
        for win in (inst.windows() or []):
            _hide_qwindow(win)
    except Exception:
        pass
    try:
        if QApplication is not None:
            for widget in (QApplication.topLevelWidgets() or []):
                if hasattr(widget, "hide"):
                    widget.hide()
    except Exception:
        pass


class OcKritaBridgeExtension(Extension):
    """Krita extension that starts and stops the loopback bridge server."""

    def __init__(self, parent=None):
        try:
            super().__init__(parent)
        except Exception:
            pass
        self._server = None
        self.last_error = None
        self._background = _is_background_mode()

    def _configure_background_hiding(self):
        if not self._background:
            return
        try:
            if QApplication is not None:
                QApplication.setQuitOnLastWindowClosed(False)
        except Exception:
            pass
        try:
            if Krita is not None:
                notifier = Krita.instance().notifier()
                if notifier is not None:
                    notifier.setActive(True)
                    if hasattr(notifier, "windowCreated"):
                        notifier.windowCreated.connect(self._schedule_hide)
        except Exception:
            pass
        self._schedule_hide()

    def _schedule_hide(self):
        if not self._background:
            return
        _hide_all_krita_windows()
        if QTimer is not None:
            for delay_ms in (0, 50, 250):
                try:
                    QTimer.singleShot(delay_ms, _hide_all_krita_windows)
                except Exception:
                    pass

    def setup(self):
        self._configure_background_hiding()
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
        if self._background:
            _hide_qwindow(window)
            self._schedule_hide()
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
