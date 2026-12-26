// Runs a page in the Mac's own WebKit (Safari's engine), in a window off the screen: no simulator, nothing of the user's
// Safari, no stored data, no video sound. For layout and scripted clicks; it has no real touches. On 2026-12-26 it showed the
// popups half off the screen at phone size, which Chrome didn't.
//   swiftc -O tools/webkit-check.swift -o /tmp/webkit-check
//   /tmp/webkit-check http://127.0.0.1:8095/ 390 780 1 steps.json      (a dev server; 1 = phone: iPhone user agent, touch device)
// steps.json: [{"wait": 12, "js": "return document.title", "shot": "/tmp/a.png"}, ...]: after wait seconds js runs (await works), a
// returned string is printed, and shot saves a picture. The profile is "Tester" (ptest1): add it to the dev server's /sync/ first.
// On a phone's page send a touchstart first (Lampa ignores clicks before one): document.dispatchEvent(new Event('touchstart',{bubbles:true}))
import Cocoa
import WebKit
let a = CommandLine.arguments
let app = NSApplication.shared; app.setActivationPolicy(.prohibited)
let W = Double(a[2])!, H = Double(a[3])!, mobile = a[4] == "1"
let cfg = WKWebViewConfiguration(); cfg.websiteDataStore = .nonPersistent(); cfg.mediaTypesRequiringUserActionForPlayback = .all
let st = "{\\\"list\\\":[{\\\"id\\\":\\\"p1\\\",\\\"name\\\":\\\"Me\\\",\\\"color\\\":0},{\\\"id\\\":\\\"ptest1\\\",\\\"name\\\":\\\"Tester\\\",\\\"color\\\":0}],\\\"current\\\":\\\"ptest1\\\",\\\"chosen\\\":true,\\\"synced\\\":true,\\\"dataV\\\":-5}"
var boot = "if(!localStorage.getItem('ruby_profiles'))localStorage.setItem('ruby_profiles',\"\(st)\");"
if mobile { boot += "Object.defineProperty(navigator,'maxTouchPoints',{get:function(){return 5}});window.ontouchstart=null;" }
cfg.userContentController.addUserScript(WKUserScript(source: boot, injectionTime: .atDocumentStart, forMainFrameOnly: true))
let v = WKWebView(frame: NSRect(x: 0, y: 0, width: W, height: H), configuration: cfg)
if mobile { v.customUserAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1" }
let win = NSWindow(contentRect: NSRect(x: -9000, y: -9000, width: W, height: H), styleMask: .borderless, backing: .buffered, defer: false)
win.contentView = v; win.orderBack(nil)
// without this WebKit sees a hidden window and pauses animation frames: empty rows, popups stopped half-way
typealias F = @convention(c) (AnyObject, Selector, Bool) -> Void
let sel = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
if v.responds(to: sel) { unsafeBitCast(v.method(for: sel), to: F.self)(v, sel, false) } else { print("no occlusion switch") }
let steps = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: a[5]))) as! [[String: Any]]
v.load(URLRequest(url: URL(string: a[1])!))
func next(_ i: Int) {
  if i >= steps.count { exit(0) }
  let s = steps[i]
  DispatchQueue.main.asyncAfter(deadline: .now() + (s["wait"] as? Double ?? 0.5)) {
    v.callAsyncJavaScript(s["js"] as? String ?? "return ''", arguments: [:], in: nil, in: .page) { r in
      switch r { case .success(let x): if let t = x as? String, !t.isEmpty { print("\(i)", t) }
                 case .failure(let e): print("\(i) ERROR", (e as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? e.localizedDescription) }
      guard let n = s["shot"] as? String else { return next(i + 1) }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { v.takeSnapshot(with: nil) { img, _ in
        if let t = img?.tiffRepresentation, let b = NSBitmapImageRep(data: t) { try? b.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: n)) }
        next(i + 1) } }
    }
  }
}
next(0); app.run()
