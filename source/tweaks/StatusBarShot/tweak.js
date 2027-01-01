// StatusBarShot - double-tap the status bar to take a screenshot, as PhoneHelper does.
// The script lives in SpringBoard. It hooks the windows SpringBoard draws its status bars in and follows the touches
// that end there: a touch that stayed on one spot is a tap; two taps within 0.35 s take a screenshot with iOS's own
// -[UIApplication takeScreenshot] (the one RealActionButton calls). A single tap still scrolls the page to the top.
// The windows are the two Triggr watches for its status bar tap trigger: SBStatusBarWindow (iOS 17 and later) and
// UIStatusBarWindow (earlier). iOS 27 keeps them.
const MAX_TIME = 400;          // ms a tap may last
const MAX_MOVE = 14;           // points a tap may wander
const DOUBLE_GAP = 350;        // ms between the two taps (Triggr uses the same window)
const TRIPLE_GAP = 500;
const COALESCE = 45;           // ms: one touch seen by both hooked windows counts once
const COOLDOWN = 700;          // ms after a screenshot before another one can start

let on = true, down = null, lastTap = 0, quietUntil = 0, taps = [];

function shoot() {
  const now = Date.now();
  if (now < quietUntil) return;
  quietUntil = now + COOLDOWN;
  try { if (pref("haptic")) cls("UINotificationFeedbackGenerator").alloc().init().notificationOccurred_(0); } catch (e) { }
  try {
    cls("UIApplication").sharedApplication().takeScreenshot();
    log("StatusBarShot: screenshot");
  } catch (e) { log("StatusBarShot: " + e); }
}

function countTap() {
  const now = Date.now();
  if (!on || now - lastTap < COALESCE) return;
  lastTap = now;
  const triple = String(pref("gesture")) === "Triple tap", need = triple ? 3 : 2, span = triple ? TRIPLE_GAP : DOUBLE_GAP;
  taps = taps.filter(t => now - t < span);
  taps.push(now);
  if (taps.length < need) return;
  taps = [];
  shoot();
}

function look(event) {
  if (!on || Number(event.type()) !== 0) return;                   // 0: touches
  const set = event.allTouches();
  if (!set || Number(set.count()) !== 1) { down = null; return; }  // one finger only
  const touch = set.anyObject();
  if (!touch) return;
  const phase = Number(touch.phase()), win = touch.window();
  if (!win) { down = null; return; }
  const point = touch.locationInView_(win), x = Number(point[0]), y = Number(point[1]), now = Date.now();
  if (phase === 0) { down = { x: x, y: y, at: now }; return; }     // began
  if (phase === 4) { down = null; return; }                        // cancelled
  if (phase !== 3 || !down) return;                                // only the end of a touch counts
  const from = down; down = null;
  if (now - from.at > MAX_TIME) return;                            // a hold
  const dx = x - from.x, dy = y - from.y;
  if (dx * dx + dy * dy > MAX_MOVE * MAX_MOVE) return;             // a drag or a swipe, not a tap
  countTap();
}

function watch(name) {
  try {
    return hook(name, "sendEvent:", (self, orig, event) => {
      try { look(event); } catch (e) { }
      orig();
    });
  } catch (e) { return false; }
}

let hooked = 0;
if (watch("SBStatusBarWindow")) hooked++;                          // iOS 17 and later: the bar is in a plain window of its own
if (watch("UIStatusBarWindow")) hooked++;                          // iOS 16 and earlier
if (!hooked) throw new Error("StatusBarShot: no status bar window (SBStatusBarWindow / UIStatusBarWindow) in SpringBoard");

onSwitch(state => { on = state; taps = []; down = null; });
