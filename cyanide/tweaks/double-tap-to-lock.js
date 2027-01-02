// Double-Tap to Lock - Cyanide RepoTweaks edition (v1.0.0).
//
// Double-tap an empty area of the Home Screen or the Lock Screen to lock the
// device. The Home Screen pages get a transparent "catcher" view at the back
// of each page (behind the icons) that owns a double-tap gesture recognizer
// targeting SpringBoard's _simulateLockButtonPress. The Lock Screen main page
// gets the same gesture recognizer directly.
//
// No hooking is used: this is the Cyanide RepoTweaks JS (r_msg2 / r_msg2_main)
// port of the jinsb tweak. Catchers and gestures stay in SpringBoard until it
// restarts or a respring; turning the tweak off stops maintaining them but
// does not remove them.

(() => {
  "use strict";

  var VERSION = "1.0.0";
  var POLL_MS = 4000;
  var VALIDATE_EVERY = 4;          // re-scan page subviews / cover sheet every N passes
  var CATCHER_TAG = 0x44544c4b;    // 'DTLK'
  var GESTURE_NAME = "CyanideDoubleTapToLock";

  var catchers = [];               // { parent, catcher }
  var lockInstalls = [];           // { view, gesture }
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
    log("[DoubleTap] " + text);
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

  function ns(str) {
    try { return r_nsstr(String(str)); } catch (e) { return "0x0"; }
  }

  function releaseMain(obj) {
    if (isPtr(obj)) msgMain(obj, "release");
  }

  function springBoardApp() {
    var app = msgMain(cls("UIApplication"), "sharedApplication");
    return isPtr(app) ? app : "0x0";
  }

  function makeGesture(sb) {
    if (!isPtr(sb) || !responds(sb, "_simulateLockButtonPress")) return "0x0";
    var grCls = cls("UITapGestureRecognizer");
    if (!isPtr(grCls)) return "0x0";
    var action = "0x0";
    try { action = r_sel("_simulateLockButtonPress"); } catch (e) {}
    if (!isPtr(action)) return "0x0";
    var alloc = msgMain(grCls, "alloc");
    if (!isPtr(alloc)) return "0x0";
    var gr = msgMain(alloc, "initWithTarget:action:", sb, action);
    if (!isPtr(gr)) return "0x0";
    if (responds(gr, "setNumberOfTapsRequired:"))
      msgMain(gr, "setNumberOfTapsRequired:", 2);
    if (responds(gr, "setCancelsTouchesInView:"))
      msgMain(gr, "setCancelsTouchesInView:", 0);
    if (responds(gr, "setDelaysTouchesBegan:"))
      msgMain(gr, "setDelaysTouchesBegan:", 0);
    if (responds(gr, "setDelaysTouchesEnded:"))
      msgMain(gr, "setDelaysTouchesEnded:", 0);
    return gr;
  }

  function nameGesture(gr) {
    if (!responds(gr, "setName:")) return;
    var s = ns(GESTURE_NAME);
    if (!isPtr(s)) return;
    msgMain(gr, "setName:", s);
    releaseMain(s);
  }

  // Finds a gesture recognizer left behind by an earlier run of this script so
  // re-running does not attach a second recognizer (two lock presses in a row
  // could wake the screen right after locking).
  function findNamedGesture(view) {
    if (!responds(view, "gestureRecognizers")) return "0x0";
    var gs = msgMain(view, "gestureRecognizers");
    if (!isPtr(gs)) return "0x0";
    var n = toNum(msgMain(gs, "count"));
    if (!isFinite(n) || n <= 0) return "0x0";
    if (n > 32) n = 32;
    var marker = ns(GESTURE_NAME);
    if (!isPtr(marker)) return "0x0";
    var found = "0x0";
    for (var i = 0; i < n; i++) {
      var g = msgMain(gs, "objectAtIndex:", i);
      if (!isPtr(g) || !responds(g, "name")) continue;
      var name = msgMain(g, "name");
      if (!isPtr(name)) continue;
      if (toNum(msgMain(name, "isEqualToString:", marker))) {
        found = g;
        break;
      }
    }
    releaseMain(marker);
    return found;
  }

  function findCatcher(parent) {
    var subs = msgMain(parent, "subviews");
    if (!isPtr(subs)) return "0x0";
    var n = toNum(msgMain(subs, "count"));
    if (!isFinite(n) || n <= 0) return "0x0";
    if (n > 8) n = 8;
    for (var i = 0; i < n; i++) {
      var v = msgMain(subs, "objectAtIndex:", i);
      if (!isPtr(v)) continue;
      if (toNum(msgMain(v, "tag")) === CATCHER_TAG) return v;
    }
    return "0x0";
  }

  // The catcher starts with a zero frame; give it the page's size through KVC
  // (bounds is a struct, and the JS RemoteCall bridge only passes 8-byte slots).
  function fitCatcher(catcher, parent) {
    if (!responds(parent, "valueForKey:") || !responds(catcher, "setValue:forKey:")) return;
    var key = ns("bounds");
    if (!isPtr(key)) return;
    var bounds = msgMain(parent, "valueForKey:", key);
    if (isPtr(bounds)) msgMain(catcher, "setValue:forKey:", bounds, key);
    releaseMain(key);
  }

  function ensureCatcher(parent, sb) {
    if (!isPtr(parent)) return;
    var idx = -1;
    for (var i = 0; i < catchers.length; i++) {
      if (catchers[i].parent === parent) { idx = i; break; }
    }
    if (idx >= 0 && (pass % VALIDATE_EVERY) !== 1) return;

    var existing = findCatcher(parent);
    if (isPtr(existing)) {
      if (idx >= 0) catchers[idx].catcher = existing;
      else catchers.push({ parent: parent, catcher: existing });
      return;
    }
    if (idx >= 0) catchers.splice(idx, 1);

    var gesture = makeGesture(sb);
    if (!isPtr(gesture)) {
      logOnce("nogesture", "Double-tap gesture could not be created.");
      return;
    }
    nameGesture(gesture);
    var uiViewCls = cls("UIView");
    if (!isPtr(uiViewCls)) { releaseMain(gesture); return; }
    var alloc = msgMain(uiViewCls, "alloc");
    if (!isPtr(alloc)) { releaseMain(gesture); return; }
    var catcher = msgMain(alloc, "init");
    if (!isPtr(catcher)) { releaseMain(gesture); return; }

    if (responds(catcher, "setTag:")) msgMain(catcher, "setTag:", CATCHER_TAG);
    if (responds(catcher, "setAutoresizingMask:")) msgMain(catcher, "setAutoresizingMask:", 18);
    if (responds(catcher, "setUserInteractionEnabled:")) msgMain(catcher, "setUserInteractionEnabled:", 1);
    if (responds(catcher, "addGestureRecognizer:")) msgMain(catcher, "addGestureRecognizer:", gesture);
    releaseMain(gesture);
    fitCatcher(catcher, parent);
    if (responds(parent, "insertSubview:atIndex:"))
      msgMain(parent, "insertSubview:atIndex:", catcher, 0);
    var placed = isPtr(msgMain(catcher, "superview"));
    releaseMain(catcher);
    if (!placed) {
      logOnce("insertfailed", "Home Screen catcher could not be inserted.");
      return;
    }
    catchers.push({ parent: parent, catcher: catcher });
    logOnce("catcher", "Home Screen double-tap catcher installed.");
  }

  function homePageParents() {
    var out = [];
    var ctrl = msg(cls("SBIconController"), "sharedInstance");
    var mgr = isPtr(ctrl) ? msg(ctrl, "iconManager") : "0x0";
    var rootFC = isPtr(mgr) ? msg(mgr, "rootFolderController") : "0x0";
    if (!isPtr(rootFC)) return out;

    if (responds(rootFC, "iconListViewCount") && responds(rootFC, "iconListViewAtIndex:")) {
      var n = toNum(msg(rootFC, "iconListViewCount"));
      if (isFinite(n) && n > 0) {
        if (n > 32) n = 32;
        for (var i = 0; i < n; i++) {
          var list = msg(rootFC, "iconListViewAtIndex:", i);
          if (isPtr(list)) out.push(list);
        }
      }
    }
    if (!out.length && responds(rootFC, "iconListViews")) {
      var lists = msg(rootFC, "iconListViews");
      if (isPtr(lists)) {
        var c = toNum(msg(lists, "count"));
        if (isFinite(c) && c > 0) {
          if (c > 32) c = 32;
          for (var j = 0; j < c; j++) {
            var l = msg(lists, "objectAtIndex:", j);
            if (isPtr(l)) out.push(l);
          }
        }
      }
    }
    var filtered = [];
    for (var k = 0; k < out.length; k++) {
      var dock = false;
      if (responds(out[k], "isDock")) dock = !!toNum(msg(out[k], "isDock"));
      if (!dock) filtered.push(out[k]);
    }
    return filtered;
  }

  function lockScreenView(sb) {
    var windows = msgMain(sb, "windows");
    if (!isPtr(windows)) return "0x0";
    var coverCls = cls("SBCoverSheetWindow");
    if (!isPtr(coverCls)) return "0x0";
    var n = toNum(msgMain(windows, "count"));
    if (!isFinite(n) || n <= 0) return "0x0";
    if (n > 24) n = 24;
    var window = "0x0";
    for (var i = 0; i < n; i++) {
      var w = msgMain(windows, "objectAtIndex:", i);
      if (!isPtr(w)) continue;
      if (responds(w, "isKindOfClass:") && toNum(msgMain(w, "isKindOfClass:", coverCls))) {
        window = w;
        break;
      }
    }
    if (!isPtr(window)) return "0x0";

    var root = msgMain(window, "rootViewController");
    if (!isPtr(root)) return "0x0";
    var cs = "0x0";
    if (responds(root, "coverSheetViewController"))
      cs = msgMain(root, "coverSheetViewController");
    if (!isPtr(cs) && responds(root, "_coverSheetViewController"))
      cs = msgMain(root, "_coverSheetViewController");
    if (!isPtr(cs) && responds(root, "mainPageContentViewController"))
      cs = root;
    if (!isPtr(cs)) return "0x0";

    var page = "0x0";
    if (responds(cs, "mainPageContentViewController"))
      page = msgMain(cs, "mainPageContentViewController");
    if (!isPtr(page) && responds(cs, "_mainPageContentViewController"))
      page = msgMain(cs, "_mainPageContentViewController");
    if (isPtr(page)) {
      var pv = msgMain(page, "view");
      if (isPtr(pv)) return pv;
    }
    return msgMain(cs, "view");
  }

  function ensureLockScreen(sb) {
    // Installed and not a validation pass: skip walking the cover sheet.
    if (lockInstalls.length && (pass % VALIDATE_EVERY) !== 1) return;
    var view = lockScreenView(sb);
    if (!isPtr(view)) return;
    if (lockInstalls.length && lockInstalls[0].view === view) return;
    lockInstalls.length = 0;

    var gr = findNamedGesture(view);
    var owned = false;
    if (!isPtr(gr)) {
      gr = makeGesture(sb);
      if (!isPtr(gr)) {
        logOnce("nolockgesture", "Lock Screen double-tap gesture could not be created.");
        return;
      }
      nameGesture(gr);
      if (!responds(view, "addGestureRecognizer:")) {
        releaseMain(gr);
        return;
      }
      msgMain(view, "addGestureRecognizer:", gr);
      owned = true;
    }
    if (owned) releaseMain(gr);
    lockInstalls.push({ view: view, gesture: gr });
    logOnce("lockscreen", owned ? "Lock Screen double-tap gesture installed."
                                 : "Lock Screen double-tap gesture already present.");
  }

  function apply() {
    pass++;
    var sb = springBoardApp();
    if (!isPtr(sb)) {
      logOnce("nosb", "SpringBoard application not found yet.");
      return;
    }
    if (!responds(sb, "_simulateLockButtonPress")) {
      logOnce("noaction", "This iOS build does not respond to _simulateLockButtonPress; nothing was changed.");
      return;
    }
    var parents = homePageParents();
    // Drop tracked catchers whose page view no longer exists (pointer compare
    // only; no message is sent to an old pointer).
    for (var i = catchers.length - 1; i >= 0; i--) {
      var keep = false;
      for (var j = 0; j < parents.length; j++) {
        if (parents[j] === catchers[i].parent) { keep = true; break; }
      }
      if (!keep) catchers.splice(i, 1);
    }
    for (var k = 0; k < parents.length; k++) ensureCatcher(parents[k], sb);
    ensureLockScreen(sb);
  }

  function tick() {
    try { apply(); } catch (e) { logOnce("err", "apply failed: " + e); }
    setTimeout(tick, POLL_MS);
  }

  if (typeof r_class !== "function" || typeof r_msg2_main !== "function") {
    log("[DoubleTap] Cyanide JS bridge is not available.");
    return;
  }

  log("[DoubleTap] Running v" + VERSION + " (Cyanide RepoTweaks).");
  setTimeout(tick, 0);
})();
