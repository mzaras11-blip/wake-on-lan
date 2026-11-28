import SwiftUI
import WebKit
import Network

/// Builds a Wake-on-LAN magic packet: 6 bytes of 0xFF followed by the
/// 6-byte MAC address repeated 16 times — 102 bytes total.
/// Mirrors web/packet.js exactly (same input rules: hex digits plus
/// ':', '-', '.' or space separators, exactly 12 hex digits).
enum MagicPacket {
    static func build(mac: String) -> Data? {
        let allowed = CharacterSet(charactersIn: "0123456789abcdefABCDEF:.- ")
        guard mac.unicodeScalars.allSatisfy({ allowed.contains($0) }) else { return nil }
        let hex = mac.filter { $0.isHexDigit }
        guard hex.count == 12 else { return nil }
        var macBytes: [UInt8] = []
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 2)
            guard let byte = UInt8(hex[index..<next], radix: 16) else { return nil }
            macBytes.append(byte)
            index = next
        }
        var data = Data()
        data.append(contentsOf: [UInt8](repeating: 0xFF, count: 6))
        for _ in 0..<16 { data.append(contentsOf: macBytes) }
        return data
    }
}

/// Sends one magic packet as a UDP broadcast. The packet is sent three
/// times back-to-back once the connection is ready — UDP is
/// fire-and-forget, and a single packet can be dropped by a busy range
/// extender or access point.
final class WolSender {
    private var connection: NWConnection?
    private var finished = false
    private let onDone: (Bool, String?) -> Void

    init(onDone: @escaping (Bool, String?) -> Void) {
        self.onDone = onDone
    }

    func send(packet: Data, broadcast: String, port: UInt16) {
        guard let nwPort = NWEndpoint.Port(rawValue: port) else {
            finish(false, "Bad port")
            return
        }
        let conn = NWConnection(host: NWEndpoint.Host(broadcast),
                                port: nwPort,
                                using: .udp)
        connection = conn
        conn.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            switch state {
            case .ready:
                self.sendCopies(conn, packet: packet, remaining: 3)
            case .failed(let error):
                self.finish(false, error.localizedDescription)
            default:
                break
            }
        }
        conn.start(queue: .global(qos: .userInitiated))
    }

    private func sendCopies(_ conn: NWConnection, packet: Data, remaining: Int) {
        guard remaining > 0 else {
            finish(true, nil)
            return
        }
        conn.send(content: packet, completion: .contentProcessed { [weak self] error in
            guard let self else { return }
            if let error {
                self.finish(false, error.localizedDescription)
            } else {
                self.sendCopies(conn, packet: packet, remaining: remaining - 1)
            }
        })
    }

    private func finish(_ ok: Bool, _ message: String?) {
        guard !finished else { return }
        finished = true
        connection?.cancel()
        connection = nil
        onDone(ok, message)
    }
}

/// JS -> native Wake-on-LAN bridge. Web code calls:
///   window.webkit.messageHandlers.wol.postMessage(
///       {mac: "08:BF:B8:3F:B9:A8", broadcast: "192.168.1.255", port: 9})
/// Native answers through:
///   window.onWolResult(mac, ok, messageOrNull)
final class WolBridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?
    private var activeSenders: [WolSender] = []

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.name == "wol",
              let dict = message.body as? [String: Any] else { return }
        let mac = dict["mac"] as? String
        guard let macString = mac,
              let broadcast = dict["broadcast"] as? String,
              let portValue = dict["port"] as? NSNumber,
              let packet = MagicPacket.build(mac: macString) else {
            if let macString = mac {
                report(mac: macString, ok: false, message: "Invalid wake request")
            }
            return
        }
        let port = portValue.uint16Value
        var sender: WolSender!
        sender = WolSender { [weak self] ok, errorMessage in
            guard let self else { return }
            self.activeSenders.removeAll { $0 === sender }
            self.report(mac: macString, ok: ok, message: errorMessage)
        }
        activeSenders.append(sender)
        sender.send(packet: packet, broadcast: broadcast, port: port)
    }

    private func report(mac: String, ok: Bool, message: String?) {
        let messageLiteral: String
        if let message {
            let escaped = message
                .replacingOccurrences(of: "\\", with: "\\\\")
                .replacingOccurrences(of: "'", with: "\\'")
            messageLiteral = "'\(escaped)'"
        } else {
            messageLiteral = "null"
        }
        let js = "if(window.onWolResult)window.onWolResult('\(mac)', \(ok), \(messageLiteral))"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

/// Holds the JS bridge for the web view's lifetime.
final class WebCoordinator: NSObject {
    let wol = WolBridge()
}

/// Full-screen web view hosting the bundled web core at web/index.html.
/// This is the entire app UI — a web-bridge shell whose only native job
/// is sending the UDP magic packet the web layer cannot send itself.
struct WebView: UIViewRepresentable {
    func makeCoordinator() -> WebCoordinator { WebCoordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.add(context.coordinator.wol, name: "wol")

        let webView = WKWebView(frame: .zero, configuration: config)
        context.coordinator.wol.webView = webView
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .clear

        if let url = Bundle.main.url(forResource: "index", withExtension: "html",
                                     subdirectory: "web") {
            // Bundled copy — works fully offline; the only network the
            // app ever touches is the local wake signal itself.
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

/// Root layout: the web view fills the screen over the same deep-navy
/// background the page uses, so no white flash can show while it loads.
struct RootView: View {
    var body: some View {
        WebView()
            .ignoresSafeArea()
            .background(Color(red: 0.039, green: 0.059, blue: 0.086))
    }
}

@main
struct WakeOnLANApp: App {
    var body: some Scene {
        WindowGroup {
            RootView()
        }
    }
}
