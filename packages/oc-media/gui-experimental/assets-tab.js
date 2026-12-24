"use strict";
// Compatibility shim: modular Assets & Brand Explorer lives in ./modules/assets-module.js.
var assetsModule = require("./modules/assets-module.js");
module.exports = {
  renderAssets: assetsModule.renderAssets,
  registerAssetsModule: assetsModule.registerAssetsModule
};
