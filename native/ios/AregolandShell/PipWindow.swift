#if os(iOS)
import AVFoundation
import AVKit
import CoreMedia
import UIKit

/// 5060bb (designer sheet Bildschirm-teilen-iPhone-Stopp-5060 #bauvorlage, Aras
/// Q953–Q955): the iPhone app's small window while the person shares the
/// screen and is in another app — the system's picture-in-picture with the
/// tile of the person speaking (initials in the accent circle, name, speaking
/// sign), drawn here, because the page cannot be shown in it.
///
/// iOS allows no button of our own in that window. The system's pause control
/// ENDS the share (Q953) — the same end as „Teilen beenden" in the call.
/// A tap on the window and the system's „back to app" bring the person back
/// into the call; X and swiping aside only hide the window, the share goes on
/// (it comes again the next time the person leaves the app).
///
/// It starts with the share (ScreenCapture, once the extension came) and ends
/// with it. The tile comes from the page with each picture request
/// (`screen_capture_frame {tile}`, screen-capture.ts `setScreenSharePipTile`).
/// Nothing leaves the device and nothing is stored: a picture in memory.
@MainActor
final class PipWindow: NSObject {

    static let shared = PipWindow()

    struct Tile: Equatable {
        var name: String
        /// 5060bm: as the call screen draws them (empty → taken from the name).
        var initials: String = ""
        var speaking: Bool
    }

    private var host: UIView?
    private var layer: AVSampleBufferDisplayLayer?
    private var controller: AVPictureInPictureController?
    private var tile = Tile(name: "", speaking: false)
    private var refresh: Timer?
    /// Called when the person ends the share from the window (pause control).
    private var onStop: (() -> Void)?
    private var possibleWatch: NSKeyValueObservation?
    private var resignWatch: NSObjectProtocol?

    private static let size = CGSize(width: 240, height: 320)

    /// The share runs: the window is armed — iOS opens it when the person leaves the app.
    func start(onStop: @escaping () -> Void) {
        guard AVPictureInPictureController.isPictureInPictureSupported() else {
            print("AregoScreen pip: not supported on this device")
            return
        }
        stop()
        self.onStop = onStop
        guard let window = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
            .flatMap({ $0.windows }).first(where: { $0.isKeyWindow }) else {
            print("AregoScreen pip: no key window")
            return
        }
        // The layer must stand visibly in the window for iOS to take it into the small
        // window (5060be: a 2-px, nearly transparent one was never taken). It lies under
        // the page — the call screen covers it — at full opacity, and takes no touches.
        let view = UIView(frame: CGRect(x: 0, y: 0, width: 120, height: 160))
        view.isUserInteractionEnabled = false
        let display = AVSampleBufferDisplayLayer()
        display.frame = view.bounds
        display.videoGravity = .resizeAspect
        view.layer.addSublayer(display)
        window.insertSubview(view, at: 0)
        host = view
        layer = display
        let source = AVPictureInPictureController.ContentSource(sampleBufferDisplayLayer: display, playbackDelegate: self)
        let pip = AVPictureInPictureController(contentSource: source)
        pip.delegate = self
        pip.canStartPictureInPictureAutomaticallyFromInline = true
        // 5060bm: a live call — no ±10-s skip buttons, only pause and back to the app.
        pip.requiresLinearPlayback = true
        controller = pip
        possibleWatch = pip.observe(\.isPictureInPicturePossible, options: [.initial, .new]) { pip, _ in
            print("AregoScreen pip possible: \(pip.isPictureInPicturePossible)")
        }
        // Leaving the app: start it ourselves too, in case iOS does not on its own.
        resignWatch = NotificationCenter.default.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in
                guard let pip = PipWindow.shared.controller, !pip.isPictureInPictureActive else { return }
                print("AregoScreen pip on leave: possible=\(pip.isPictureInPicturePossible)")
                if pip.isPictureInPicturePossible { pip.startPictureInPicture() }
            }
        }
        armAudio()
        draw()
        // The window becomes possible only once the layer has a picture — say when.
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 800_000_000)
            print("AregoScreen pip after first picture: possible=\(pip.isPictureInPicturePossible)")
            guard !pip.isPictureInPicturePossible else { return }
            let session = AVAudioSession.sharedInstance()
            do {
                try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetooth, .allowBluetoothA2DP])
                try session.setActive(true)
                print("AregoScreen pip audio not mixing: \(session.category.rawValue)")
            } catch {
                print("AregoScreen pip audio not mixing failed: \(error.localizedDescription)")
            }
            try? await Task.sleep(nanoseconds: 800_000_000)
            print("AregoScreen pip without mixing: possible=\(pip.isPictureInPicturePossible)")
        }
        // A still picture is shown again every second, so the window never stands empty.
        refresh = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.draw() }
        }
        print("AregoScreen pip armed")
    }

    /// 5060bi: iOS offers the small window only to an app whose audio session can
    /// play; nobody set the shell's (SoloAmbient — the call's sound runs in WebKit's
    /// own processes). While the share runs it is playAndRecord — never .playback,
    /// which would cut the call's microphone; no forced speaker — mixing with the call
    /// first, and only if iOS still says no, without mixing (both logged). The session
    /// as it was comes back when the share ends.
    private var savedAudio: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

    private func armAudio() {
        let session = AVAudioSession.sharedInstance()
        print("AregoScreen pip audio before: \(session.category.rawValue) \(session.mode.rawValue)")
        savedAudio = (session.category, session.mode, session.categoryOptions)
        do {
            try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .allowBluetooth, .allowBluetoothA2DP])
            try session.setActive(true)
        } catch {
            print("AregoScreen pip audio failed: \(error.localizedDescription)")
        }
        print("AregoScreen pip audio now: \(session.category.rawValue) \(session.mode.rawValue)")
    }

    private func restoreAudio() {
        guard let (category, mode, options) = savedAudio else { return }
        savedAudio = nil
        try? AVAudioSession.sharedInstance().setCategory(category, mode: mode, options: options)
    }

    /// The speaker changed (or speaks / stops speaking).
    func update(_ next: Tile) {
        guard next != tile else { return }
        tile = next
        if layer != nil { draw() }
    }

    /// The share ended: the window goes.
    func stop() {
        refresh?.invalidate()
        refresh = nil
        possibleWatch = nil
        if let resignWatch { NotificationCenter.default.removeObserver(resignWatch) }
        resignWatch = nil
        if let pip = controller, pip.isPictureInPictureActive { pip.stopPictureInPicture() }
        controller = nil
        layer?.flushAndRemoveImage()
        layer = nil
        host?.removeFromSuperview()
        host = nil
        onStop = nil
        restoreAudio()
    }

    // MARK: drawing

    private func draw() {
        guard let layer, let buffer = Self.sampleBuffer(for: tile) else { return }
        if layer.status == .failed { layer.flush() }
        layer.enqueue(buffer)
    }

    private static func picture(for tile: Tile) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        return UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            UIColor(white: 0.08, alpha: 1).setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            // The initials in the accent circle.
            let circle = CGRect(x: size.width / 2 - 48, y: size.height / 2 - 70, width: 96, height: 96)
            UIColor.tintColor.setFill()
            UIBezierPath(ovalIn: circle).fill()
            let initials = tile.initials.isEmpty
                ? tile.name.split(separator: " ").compactMap { $0.first }.prefix(2).map(String.init).joined().uppercased()
                : tile.initials
            let big: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 36, weight: .bold), .foregroundColor: UIColor.white]
            let iSize = (initials as NSString).size(withAttributes: big)
            (initials as NSString).draw(at: CGPoint(x: circle.midX - iSize.width / 2, y: circle.midY - iSize.height / 2), withAttributes: big)
            // The name and the speaking sign on the bottom line.
            let small: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 18, weight: .medium), .foregroundColor: UIColor.white]
            var x: CGFloat = 16
            let y = size.height - 40
            if tile.speaking, let sign = UIImage(systemName: "speaker.wave.2.fill")?.withTintColor(.white, renderingMode: .alwaysOriginal) {
                sign.draw(in: CGRect(x: x, y: y, width: 22, height: 20))
                x += 30
            }
            let name = tile.name as NSString
            name.draw(with: CGRect(x: x, y: y, width: size.width - x - 16, height: 24), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: small, context: nil)
        }
    }

    private static func sampleBuffer(for tile: Tile) -> CMSampleBuffer? {
        guard let cg = picture(for: tile).cgImage else { return nil }
        let w = cg.width, h = cg.height
        var pixels: CVPixelBuffer?
        let attrs: [String: Any] = [kCVPixelBufferCGImageCompatibilityKey as String: true,
                                    kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
                                    kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any]()]
        guard CVPixelBufferCreate(kCFAllocatorDefault, w, h, kCVPixelFormatType_32BGRA, attrs as CFDictionary, &pixels) == kCVReturnSuccess,
              let buffer = pixels else { return nil }
        CVPixelBufferLockBaseAddress(buffer, [])
        let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: w, height: h, bitsPerComponent: 8,
                            bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        ctx?.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        CVPixelBufferUnlockBaseAddress(buffer, [])
        var format: CMVideoFormatDescription?
        guard CMVideoFormatDescriptionCreateForImageBuffer(allocator: kCFAllocatorDefault, imageBuffer: buffer, formatDescriptionOut: &format) == noErr,
              let format else { return nil }
        var timing = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()), decodeTimeStamp: .invalid)
        var sample: CMSampleBuffer?
        guard CMSampleBufferCreateReadyWithImageBuffer(allocator: kCFAllocatorDefault, imageBuffer: buffer, formatDescription: format,
                                                       sampleTiming: &timing, sampleBufferOut: &sample) == noErr, let sample else { return nil }
        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true) as? [NSMutableDictionary] {
            attachments.first?[kCMSampleAttachmentKey_DisplayImmediately as NSString] = true
        }
        return sample
    }
}

// MARK: the system's controls

extension PipWindow: AVPictureInPictureSampleBufferPlaybackDelegate {
    /// Q953: the pause control ends the share.
    nonisolated func pictureInPictureController(_ controller: AVPictureInPictureController, setPlaying playing: Bool) {
        guard !playing else { return }
        Task { @MainActor in
            print("AregoScreen pip: pause → share ends")
            self.onStop?()
        }
    }

    /// A live picture without an end: no seek bar, only the play/pause control.
    nonisolated func pictureInPictureControllerTimeRangeForPlayback(_ controller: AVPictureInPictureController) -> CMTimeRange {
        CMTimeRange(start: .negativeInfinity, duration: .positiveInfinity)
    }

    nonisolated func pictureInPictureControllerIsPlaybackPaused(_ controller: AVPictureInPictureController) -> Bool { false }

    nonisolated func pictureInPictureController(_ controller: AVPictureInPictureController, didTransitionToRenderSize newRenderSize: CMVideoDimensions) {}

    nonisolated func pictureInPictureController(_ controller: AVPictureInPictureController, skipByInterval skipInterval: CMTime,
                                                completion completionHandler: @escaping () -> Void) {
        completionHandler()
    }
}

extension PipWindow: AVPictureInPictureControllerDelegate {
    /// „Back to app": the app comes to the front by itself; the call screen is there.
    nonisolated func pictureInPictureController(_ controller: AVPictureInPictureController,
                                                restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void) {
        completionHandler(true)
    }

    nonisolated func pictureInPictureControllerDidStartPictureInPicture(_ controller: AVPictureInPictureController) {
        print("AregoScreen pip shown")
    }

    nonisolated func pictureInPictureControllerDidStopPictureInPicture(_ controller: AVPictureInPictureController) {
        print("AregoScreen pip hidden")
    }

    nonisolated func pictureInPictureController(_ controller: AVPictureInPictureController, failedToStartPictureInPictureWithError error: Error) {
        print("AregoScreen pip failed: \(error.localizedDescription)")
    }
}
#endif
