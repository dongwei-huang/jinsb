// Disable App Library - Cyanide RepoTweaks edition (v1.0.0).
//
// Removes the App Library page that sits after the last Home Screen page by
// clearing the trailing custom view controllers on the root folder controller
// and the root folder view, then refreshing the root folder layout.
//
// Cyanide's RepoTweaks JS runtime has no hook/swizzle API, so unlike Cyanide's
// native Disable App Library tweak this script only uses the iOS 27 setter
// path. It runs inside Cyanide and talks to SpringBoard through RemoteCall
// (r_msg2 / r_msg2_main). The page stays hidden until SpringBoard restarts or
// a respring; turning the tweak off does not restore the page by itself.

(() => {
  "use strict";

  var VERSION = "1.0.0";
  var POLL_MS = 3000;
  var BLIND_EVERY = 5;   // passes between blind setter calls when no getter exists

  var SETTERS = ["setTrailingCustomViewControllers:", "_setTrailingCustomViewControllers:"];
  var GETTERS = ["trailingCustomViewControllers", "_trailingCustomViewControllers"];

  var state = "";
  var messages = {};
  var pass = 0;

  function isPtr(v) {
    if (v === null || v === undefined) return false;
    if (typeof v === "number") return v !== 0;
    if (typeof v === "boolean") return false;
    if (typeof v === "string") return v !== "" && v !== "0" && v !== "0x0";
    return true;
  }

  function toNum(v) {
    if (typeof v === "number") return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    if (typeof v === "string") return parseInt(v, 16);
    return NaN;
  }

  function logOnce(key, text) {
    if (messages[key]) return;
    messages[key] = true;
    log("[AppLibrary] " + text);
  }

  function cls(name) {
    try { return r_class(name); } catch (e) { return "0x0"; }
  }

  function responds(obj, sel) {
    if (!isPtr(obj)) return false;
    try { return !!r_responds(obj, sel); } catch (e) { return false; }
  }

  function msg(obj, sel, a1, a2, a3, a4) {
    if (!isPtr(obj)) return "0x0";
    try {
      return r_msg2(obj, sel,
                    a1 === undefined ? 0 : a1,
                    a2 === undefined ? 0 : a2,
                    a3 === undefined ? 0 : a3,
                    a4 === undefined ? 0 : a4);
    } catch (e) { return "0x0"; }
  }

  function msgMain(obj, sel, a1, a2, a3, a4) {
    if (!isPtr(obj)) return "0x0";
    try {
      return r_msg2_main(obj, sel,
                         a1 === undefined ? 0 : a1,
                         a2 === undefined ? 0 : a2,
                         a3 === undefined ? 0 : a3,
                         a4 === undefined ? 0 : a4);
    } catch (e) { return "0x0"; }
  }

  function resolve() {
    var ctrl = msg(cls("SBIconController"), "sharedInstance");
    var mgr = isPtr(ctrl) ? msg(ctrl, "iconManager") : "0x0";
    var rootFC = isPtr(mgr) ? msg(mgr, "rootFolderController") : "0x0";
    var rootView = "0x0";
    if (isPtr(rootFC)) {
      if (responds(rootFC, "rootFolderView"))
        rootView = msgMain(rootFC, "rootFolderView");
      if (!isPtr(rootView) && responds(rootFC, "rootFolderViewIfLoaded"))
        rootView = msgMain(rootFC, "rootFolderViewIfLoaded");
      if (!isPtr(rootView) && responds(rootFC, "folderView"))
        rootView = msgMain(rootFC, "folderView");
      if (!isPtr(rootView) && responds(rootFC, "view"))
        rootView = msgMain(rootFC, "view");
    }
    return { mgr: mgr, rootFC: rootFC, rootView: rootView };
  }

  // 0 -> known empty, >0 -> known count, -1 -> no readable getter.
  function trailingCount(obj) {
    if (!isPtr(obj)) return -1;
    for (var i = 0; i < GETTERS.length; i++) {
      if (!responds(obj, GETTERS[i])) continue;
      var arr = msgMain(obj, GETTERS[i]);
      if (!isPtr(arr)) return 0;
      var n = toNum(msgMain(arr, "count"));
      return isFinite(n) ? n : -1;
    }
    return -1;
  }

  function hasSetter(obj) {
    if (!isPtr(obj)) return false;
    for (var i = 0; i < SETTERS.length; i++) {
      if (responds(obj, SETTERS[i])) return true;
    }
    return false;
  }

  function emptyArray() {
    var arrCls = cls("NSArray");
    if (!isPtr(arrCls)) return "0x0";
    var arr = msg(arrCls, "new");
    if (!isPtr(arr)) arr = msg(arrCls, "array");
    return isPtr(arr) ? arr : "0x0";
  }

  function clearTarget(obj, emptyArr) {
    for (var i = 0; i < SETTERS.length; i++) {
      if (!responds(obj, SETTERS[i])) continue;
      msgMain(obj, SETTERS[i], emptyArr);
      return true;
    }
    return false;
  }

  function refreshLayout(mgr, rootFC, rootView) {
    if (isPtr(mgr)) {
      if (responds(mgr, "setNeedsRelayout:"))
        msgMain(mgr, "setNeedsRelayout:", 1);
      if (responds(mgr, "layoutIconListsWithAnimationType:forceRelayout:"))
        msgMain(mgr, "layoutIconListsWithAnimationType:forceRelayout:", 0, 1);
      else if (responds(mgr, "relayout"))
        msgMain(mgr, "relayout");
    }
    if (isPtr(rootFC) && responds(rootFC, "currentIconListView")) {
      var cur = msg(rootFC, "currentIconListView");
      if (isPtr(cur) && responds(cur, "setNeedsLayout"))
        msgMain(cur, "setNeedsLayout");
    }
    if (isPtr(rootView) && responds(rootView, "setNeedsLayout"))
      msgMain(rootView, "setNeedsLayout");
    if (isPtr(rootFC) && responds(rootFC, "view")) {
      var fcView = msgMain(rootFC, "view");
      if (isPtr(fcView) && fcView !== rootView && responds(fcView, "setNeedsLayout"))
        msgMain(fcView, "setNeedsLayout");
    }
  }

  function apply() {
    pass++;
    var r = resolve();
    var targets = [r.rootFC, r.rootView];
    var anySetter = false;
    var changed = false;
    var skippedUnknown = false;
    var emptyArr = "0x0";

    for (var i = 0; i < targets.length; i++) {
      var obj = targets[i];
      if (!isPtr(obj) || !hasSetter(obj)) continue;
      anySetter = true;
      var count = trailingCount(obj);
      if (count === 0) continue;
      if (count < 0 && (pass % BLIND_EVERY) !== 1) {
        // No getter to read the current state: clear blindly, but not every pass.
        skippedUnknown = true;
        continue;
      }
      if (!isPtr(emptyArr)) emptyArr = emptyArray();
      if (!isPtr(emptyArr)) {
        logOnce("noarray", "Could not allocate an empty NSArray.");
        return;
      }
      if (clearTarget(obj, emptyArr)) changed = true;
    }

    if (changed) {
      refreshLayout(r.mgr, r.rootFC, r.rootView);
      if (state !== "applied") {
        state = "applied";
        log("[AppLibrary] App Library page disabled.");
      }
      return;
    }
    if (anySetter) {
      if (state !== "applied" && !skippedUnknown) {
        state = "applied";
        log("[AppLibrary] App Library page already hidden.");
      }
      return;
    }
    if (!isPtr(r.rootFC) && !isPtr(r.rootView)) {
      logOnce("notready", "Root folder not found yet; will retry.");
      return;
    }
    if (state !== "unsupported") {
      state = "unsupported";
      log("[AppLibrary] This iOS build has no trailing-controller setter; App Library was not changed. Use Cyanide's built-in Disable App Library tweak instead.");
    }
  }

  function tick() {
    try { apply(); } catch (e) { logOnce("err", "apply failed: " + e); }
    setTimeout(tick, POLL_MS);
  }

  if (typeof r_class !== "function" || typeof r_msg2_main !== "function") {
    log("[AppLibrary] Cyanide JS bridge is not available.");
    return;
  }

  log("[AppLibrary] Running v" + VERSION + " (Cyanide RepoTweaks).");
  setTimeout(tick, 0);
})();
