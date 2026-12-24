"""Shared operation error type for oc_krita_bridge modules."""


class OpError(ValueError):
    def __init__(self, message, code="OP_FAILED"):
        super().__init__(message)
        self.code = code
