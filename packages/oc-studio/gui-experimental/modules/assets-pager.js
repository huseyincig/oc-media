"use strict";

// Fixed-size page windows for the Assets views. Every mounted thumbnail holds a
// media handle, so a view never renders more than one page: all sizes stay well
// under the media-cache LRU limit.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");

var PAGE_SIZES = { list: 30, grid: 24, cards: 12 };

/**
 * Resolve the visible window. A stored page only applies to the filter set it
 * was chosen in; any other filter set drops it, so changing back starts over.
 * @param {any} state @param {"list" | "grid" | "cards"} view @param {string} query @param {any[]} list
 * @returns {{ key: string, page: number, pages: number, items: any[] }}
 */
function pageWindow(state, view, query, list) {
  var key = JSON.stringify([view, state.assetKind || "all", state.assetFolder || "all", state.activeProject || "all", query || ""]);
  if (state.assetPageKey !== key) {
    state.assetPageKey = key;
    state.assetPage = 0;
  }
  var size = PAGE_SIZES[view];
  var pages = Math.max(1, Math.ceil(list.length / size));
  var page = Math.max(0, Math.min(pages - 1, Math.floor(Number(state.assetPage) || 0)));
  return { key: key, page: page, pages: pages, items: list.slice(page * size, (page + 1) * size) };
}

/**
 * Prev / Page X of Y / Next, plus an honest note when the server returned only
 * part of the matching assets. Returns null when there is nothing to say.
 * @param {any} host @param {{ page: number, pages: number }} view @param {number} loaded @param {number} total
 * @param {(host: any, key: string, fallback: string, args?: any) => string} label
 * @param {any[]} [extra] @returns {any}
 */
function renderPager(host, view, loaded, total, label, extra) {
  if (view.pages < 2 && total <= loaded) return null;
  var state = host && host.state ? host.state : {};
  /** @param {string} key @param {string} text @param {string} icon @param {number} next @returns {any} */
  function step(key, text, icon, next) {
    return ui.button({
      key: key, text: text, icon: icon, size: "small", variant: "ghost",
      disabled: next < 0 || next >= view.pages,
      onPress: function () {
        state.assetPage = next;
        teamCards.safeFire(host);
      }
    });
  }
  // Fallbacks arrive interpolated: not every caller's label() fills placeholders.
  var position = label(host, "assets.pageOf", "Page " + (view.page + 1) + " / " + view.pages, { page: view.page + 1, pages: view.pages });
  /** @type {any[]} */
  var children = [
    ui.row({ key: "assets-pager", w: "full", minW: 0, gap: 6, align: "center", wrap: true }, [
      teamCards.clippedText("assets-page-label", position, { size: 11, color: "text-weak", help: position }),
      step("assets-page-prev", label(host, "assets.prevPage", "Prev"), "chevron-left", view.page - 1),
      step("assets-page-next", label(host, "assets.nextPage", "Next"), "chevron-right", view.page + 1)
    ].concat(extra || []))
  ];
  if (total > loaded) {
    var all = state.assetsTruncated ? total + "+" : total;
    var note = label(host, "assets.showingFirst", "Showing first " + loaded + " of " + all + " assets", { shown: loaded, total: all });
    children.push(ui.row({ key: "assets-pager-note", w: "full", minW: 0 }, [
      teamCards.clippedText("assets-page-loaded", note, { size: 11, color: "text-weak", help: note })
    ]));
  }
  return ui.col({ key: "assets-pager-wrap", w: "full", minW: 0, gap: 4 }, children);
}

module.exports = { PAGE_SIZES: PAGE_SIZES, pageWindow: pageWindow, renderPager: renderPager };
