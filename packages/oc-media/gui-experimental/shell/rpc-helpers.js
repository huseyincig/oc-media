"use strict";

// Compatibility re-export: canonical self-contained rpc-helpers lives in the
// root so bare-VM consumers can load it without a require hook; shell modules
// share the same module instance through this re-export.
module.exports = require("../rpc-helpers.js");
