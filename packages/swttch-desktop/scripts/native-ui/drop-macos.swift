import Cocoa
import ApplicationServices

// Only compiled and run by the guarded disposable-runner probe.
let request = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [String: Any]
let resultFile = CommandLine.arguments[2]
let destination = CGPoint(x: request["x"] as! Double, y: request["y"] as! Double)
let paths = request["paths"] as! [String]
let application = NSApplication.shared
application.setActivationPolicy(.accessory)
class SourceView: NSView, NSDraggingSource {
    override func mouseDown(with event: NSEvent) {
        let items = paths.map { path -> NSDraggingItem in
            let item = NSDraggingItem(pasteboardWriter: NSURL(fileURLWithPath: path))
            item.setDraggingFrame(NSRect(x: 10, y: 10, width: 32, height: 32), contents: NSWorkspace.shared.icon(forFile: path))
            return item
        }
        beginDraggingSession(with: items, event: event, source: self)
    }
    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation { .copy }
    func draggingSession(_ session: NSDraggingSession, endedAt screenPoint: NSPoint, operation: NSDragOperation) {
        let urls = session.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: nil) as? [NSURL] ?? []
        let data = try! JSONSerialization.data(withJSONObject: ["operation": operation.rawValue, "paths": paths, "pasteboardPaths": urls.compactMap { $0.path }])
        try! data.write(to: URL(fileURLWithPath: resultFile))
        application.terminate(nil)
    }
}
let window = NSWindow(contentRect: NSRect(x: 10, y: 100, width: 120, height: 80), styleMask: [.titled], backing: .buffered, defer: false)
window.title = "Native file source"
window.level = .floating
window.contentView = SourceView(frame: NSRect(x: 0, y: 0, width: 120, height: 80))
window.makeKeyAndOrderFront(nil)
application.activate(ignoringOtherApps: true)
let screenHeight = NSScreen.screens[0].frame.height
let sourcePoint = CGPoint(x: 60, y: screenHeight - 140)
DispatchQueue.global().asyncAfter(deadline: .now() + 1) {
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: sourcePoint, mouseButton: .left)?.post(tap: .cghidEventTap)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: sourcePoint, mouseButton: .left)?.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: 0.3)
    for step in 1...40 {
        let t = Double(step) / 40
        let point = CGPoint(x: sourcePoint.x + (destination.x - sourcePoint.x) * t, y: sourcePoint.y + (destination.y - sourcePoint.y) * t)
        CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.025)
    }
    Thread.sleep(forTimeInterval: 0.4)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: destination, mouseButton: .left)?.post(tap: .cghidEventTap)
}
DispatchQueue.main.asyncAfter(deadline: .now() + 15) { exit(2) }
application.run()
