import CoreImage
import CoreMedia
import Foundation
import ImageIO
import Network
import QuartzCore
import ReplayKit

/// 5060 (cards 4.135 / 6.25): the iPhone's whole screen for a call's screen
/// share — the Broadcast Upload Extension the system starts when the person
/// taps „Übertragung starten" in its own sheet (opened by the app,
/// AregolandShell/ScreenCapture.swift). It runs in a process of its own, also
/// while the person is in another app, until the person stops it (the red
/// status bar, Control Center) or the app ends the share.
///
/// The pictures go to the app over the phone's own loopback (127.0.0.1, never
/// a network): the app's port and the share's one-time token lie in the shared
/// keychain group (NotifShared.screenLink — not an App Group, which the App
/// Store Connect key may not register). The first message is the token, every
/// further one a JPEG; each is `[length: 4 bytes, big-endian][bytes]`. At most
/// [maxFps] pictures a second, the long side at most [maxSide] pixels, a new
/// one only once the last went out. Nothing is stored; no sound is taken.
final class SampleHandler: RPBroadcastSampleHandler {

    private static let maxSide: CGFloat = 1280
    private static let maxFps = 12.0
    private static let jpegQuality: CGFloat = 0.7

    private let queue = DispatchQueue(label: "eu.aregoland.broadcast")
    private let context = CIContext(options: [.cacheIntermediates: false])
    private var connection: NWConnection?
    private var ready = false
    private var sending = false
    private var lastSentAt: CFTimeInterval = 0
    private var ended = false

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        guard let link = NotifShared.screenLink(),
              let port = NWEndpoint.Port(rawValue: link.port) else {
            // Started from Control Center, not from a call: nobody waits for it.
            end("no-link")
            return
        }
        let conn = NWConnection(host: .ipv4(.loopback), port: port, using: .tcp)
        connection = conn
        conn.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            switch state {
            case .ready:
                self.send(Data(link.token.utf8)) { ok in
                    if ok { self.ready = true } else { self.end("token-send-failed") }
                }
                self.watchClose(conn)
            case .failed(let error):
                self.end("connect-failed \(error.debugDescription.prefix(80))")
            case .waiting(let error):
                // Nobody listens on the port (the app gave the share up): no retry.
                self.end("connect-waiting \(error.debugDescription.prefix(80))")
            case .cancelled:
                self.end("line-cancelled")
            default:
                break
            }
        }
        conn.start(queue: queue)
    }

    override func broadcastFinished() {
        queue.async {
            if !self.ended { NotifShared.saveScreenEnd("system-stop") }
            self.ended = true
            self.connection?.cancel()
            self.connection = nil
        }
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard sampleBufferType == .video, let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        var orientation = CGImagePropertyOrientation.up
        if let raw = CMGetAttachment(sampleBuffer, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil) as? NSNumber,
           let o = CGImagePropertyOrientation(rawValue: raw.uint32Value) {
            orientation = o
        }
        queue.sync {
            guard ready, !sending, !ended else { return }
            let now = CACurrentMediaTime()
            guard now - lastSentAt >= 1.0 / Self.maxFps else { return }
            lastSentAt = now
            var image = CIImage(cvPixelBuffer: pixels).oriented(orientation)
            let side = max(image.extent.width, image.extent.height)
            if side > Self.maxSide {
                let scale = Self.maxSide / side
                image = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
            }
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let jpeg = context.jpegRepresentation(of: image, colorSpace: space,
                                                       options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): Self.jpegQuality]) else { return }
            sending = true
            send(jpeg) { [weak self] ok in
                guard let self else { return }
                self.sending = false
                if !ok { self.end("send-failed") }
            }
        }
    }

    /// On [queue]. One message: its length, then its bytes.
    private func send(_ payload: Data, done: @escaping (Bool) -> Void) {
        guard let conn = connection else { done(false); return }
        var length = UInt32(payload.count).bigEndian
        var message = Data(bytes: &length, count: 4)
        message.append(payload)
        conn.send(content: message, completion: .contentProcessed { error in done(error == nil) })
    }

    /// The app sends nothing; its side closing means the share ended there.
    private func watchClose(_ conn: NWConnection) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 64) { [weak self] _, _, isComplete, error in
            guard let self else { return }
            if isComplete || error != nil { self.end("app-closed") } else { self.watchClose(conn) }
        }
    }

    /// On [queue] (or before the connection exists): the broadcast ends — the
    /// app ended the share, or there is no share to send to. [why] goes into
    /// the shared keychain (NotifShared.saveScreenEnd); the app puts it into
    /// the call diagnostics (5060h). The system shows
    /// its own note with the reason; the reason is „Teilen in Aregoland beendet." in the
    /// person's language (the texts the page handed over, NotifShared).
    private func end(_ why: String) {
        if ended { return }
        ended = true
        NotifShared.saveScreenEnd(why)
        connection?.cancel()
        connection = nil
        let reason = NotifShared.text("screen_share_ended") // 5060bb (Aras Q954)
        finishBroadcastWithError(NSError(domain: "eu.aregoland.broadcast", code: 1,
                                         userInfo: [NSLocalizedDescriptionKey: reason]))
    }
}
