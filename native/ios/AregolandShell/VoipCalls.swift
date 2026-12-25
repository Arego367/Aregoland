#if os(iOS)
import CallKit
import CryptoKit
import Foundation
import PushKit

/// Incoming calls on the iPhone (cover sheet 3375cm) — the counterpart of the
/// Android plugin's AregolandFcmService call path, IncomingCallNotifier,
/// CallGateLogic and CallContactsStore, through PushKit and CallKit.
///
/// The server sends the PushKit token a content-free push (3375cl): `_t`
/// (call, callcancel, callaccept, callreject), the blinded room `rn`/`rt` (905a)
/// and on the ring the call type. Apple requires EVERY VoIP push to be reported
/// to CallKit at once, so the contact gate cannot drop a ring silently as
/// Android does: a ring that is not allowed is reported and ended in the same
/// moment, and so is a cancel/accept/reject for a call this device no longer
/// rings. To the page go the same plugin events as on Android — `callIncoming`,
/// `callAccepted`, `callRejected` `{room, callType, cid}` and `pushWakeup` for
/// the follow-ups — buffered 120 s for a cold start and handed out again at
/// every `drain_pending_call_events`.
final class VoipCalls: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
    static let shared = VoipCalls()

    private static let tokenKey = "push.voipToken"
    private static let contactsKey = "calls.contacts"
    private static let bufferTtl: TimeInterval = 120

    private let registry = PKPushRegistry(queue: .main)
    private let provider: CXProvider
    private let controller = CXCallController()

    private struct Ringing {
        let uuid: UUID
        let room: String?
        let callType: String
        var answered = false
        var endedByPage = false
    }
    private var calls: [UUID: Ringing] = [:]
    /// 538q / 3489: the room the visible page already rings for itself, and when.
    /// A ring push for it arriving inside the window would open CallKit's call
    /// screen over the open app (the page went „hidden" mid-call, iOS held its
    /// camera and microphone). Android's IncomingCallNotifier skips it the same way.
    private var claimedRoom: String?
    private var claimedAt = Date.distantPast
    static let claimWindow: TimeInterval = 8
    private var buffer: [(at: Date, event: String, payload: [String: Any])] = []
    private var nextCid = 1

    private override init() {
        let config = CXProviderConfiguration()
        config.supportsVideo = true
        config.maximumCallsPerCallGroup = 1
        config.maximumCallGroups = 1
        config.supportedHandleTypes = [.generic]
        config.includesCallsInRecents = false // no names land in the phone's call list
        provider = CXProvider(configuration: config)
        super.init()
        provider.setDelegate(self, queue: .main)
    }

    /// At app start (ShellAppDelegate): ask PushKit for the VoIP token.
    func start() {
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
    }

    static var token: String { UserDefaults.standard.string(forKey: tokenKey) ?? "" }

    // MARK: PushKit

    func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
        let hex = credentials.token.map { String(format: "%02x", $0) }.joined()
        NSLog("push: PushKit token arrived") // never the token itself
        guard hex != Self.token else { return }
        UserDefaults.standard.set(hex, forKey: Self.tokenKey)
        ShellEvents.shared.trigger("voipTokenChanged", ["token": hex])
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        UserDefaults.standard.removeObject(forKey: Self.tokenKey)
    }

    func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload,
                      for type: PKPushType, completion: @escaping () -> Void) {
        let data = payload.dictionaryPayload
        let kind = data["_t"] as? String ?? "call"
        // 3509p: a plain tag only among the contact rooms; a group ring (tag under
        // the group label) among the contact rooms and the rooms of my real
        // groups — the same co-member's DIRECT call never meets the group set.
        let nonce = data["rn"] as? String, expected = data["rt"] as? String
        var isGroupRing = false
        var resolved = Self.resolve(nonce: nonce, expected: expected, candidates: storedRooms)
        if resolved == nil, let hit = Self.resolveGroup(nonce: nonce, expected: expected, candidates: storedRooms + storedGroupRooms) {
            resolved = hit
            isGroupRing = true
        }
        if resolved == nil, kind != "call" {
            // cancel/accept/reject of a group ring are blinded plain: find the room, ring nothing.
            resolved = Self.resolve(nonce: nonce, expected: expected, candidates: storedGroupRooms)
        }
        let room = resolved ?? data["room"] as? String // a server from before 905a
        let groupRing = isGroupRing
        let callType = (data["callType"] as? String) == "video" ? "video" : "audio"
        // NSLog, not print: PushKit starts the app in the background, where only the system log is read
        NSLog("push: VoIP %@ room=%@", kind, room == nil ? "unresolved" : "known")

        if kind == "call" {
            let uuid = UUID()
            let update = CXCallUpdate()
            update.remoteHandle = CXHandle(type: .generic, value: "Aregoland")
            update.localizedCallerName = NotifShared.text(callType == "video" ? "call_incoming_title_video" : "call_incoming_title")
            update.hasVideo = callType == "video"
            update.supportsHolding = false
            update.supportsGrouping = false
            update.supportsUngrouping = false
            update.supportsDTMF = false
            provider.reportNewIncomingCall(with: uuid, update: update) { [weak self] error in
                defer { completion() }
                guard let self, error == nil else { return }
                if let room, Self.claimed(room: room, claimedRoom: self.claimedRoom, claimedAt: self.claimedAt, now: Date()) {
                    // Apple demands the report; the open page rings already — end it at once.
                    self.provider.reportCall(with: uuid, endedAt: nil, reason: .answeredElsewhere)
                    NSLog("push: VoIP call for a room the visible page rings ended")
                    return
                }
                if !self.mayRing(room, groupRing: groupRing) {
                    // Apple demands the report; the gate ends it at once (Android: dropped).
                    self.provider.reportCall(with: uuid, endedAt: nil, reason: .unanswered)
                    NSLog("push: VoIP call outside the contact gate ended")
                    return
                }
                self.calls[uuid] = Ringing(uuid: uuid, room: room, callType: callType)
                if let room { self.emit("callIncoming", ["room": room, "callType": callType]) }
            }
            return
        }

        // callcancel / callaccept / callreject: end the ringing call this concerns.
        let reason: CXCallEndedReason = kind == "callaccept" ? .answeredElsewhere
            : kind == "callreject" ? .declinedElsewhere : .remoteEnded
        // 6751: a push whose room did not resolve ends only a ring without a room:
        // a ring with a known room would resolve its own cancel, so this one is another call's.
        let match = calls.values.first { !$0.answered && $0.room == room }
        if let room { emit("pushWakeup", ["_t": kind, "room": room]) }
        if let match {
            calls[match.uuid] = nil
            provider.reportCall(with: match.uuid, endedAt: nil, reason: reason)
            completion()
        } else {
            // Nothing rings here any more, yet the push must be reported: report and end at once.
            let uuid = UUID()
            let update = CXCallUpdate()
            update.remoteHandle = CXHandle(type: .generic, value: "Aregoland")
            provider.reportNewIncomingCall(with: uuid, update: update) { [weak self] _ in
                self?.provider.reportCall(with: uuid, endedAt: nil, reason: reason)
                completion()
            }
        }
    }

    // MARK: CallKit

    func providerDidReset(_ provider: CXProvider) {
        calls.removeAll()
    }

    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        guard var call = calls[action.callUUID] else { action.fail(); return }
        call.answered = true
        calls[action.callUUID] = call
        if let room = call.room {
            emit("callIncoming", ["room": room, "callType": call.callType])
            emit("callAccepted", ["room": room, "callType": call.callType])
        }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        if let call = calls.removeValue(forKey: action.callUUID), !call.endedByPage, let room = call.room {
            // Declined on the CallKit screen, or hung up there: the page tells the caller.
            emit("callRejected", ["room": room, "callType": call.callType])
        }
        action.fulfill()
    }

    // MARK: what the page hands over / asks for

    /// `set_call_contacts` — `{"allowStrangers":bool,"rooms":[…],"groupRooms":[…]}` (native-call-gate.ts).
    func saveContacts(_ json: String) {
        UserDefaults.standard.set(json, forKey: Self.contactsKey)
    }

    /// The page ended the call (`notify_call_ended`): end the CallKit call too.
    func pageEndedCall() {
        for (uuid, var call) in calls {
            call.endedByPage = true
            calls[uuid] = call
            controller.request(CXTransaction(action: CXEndCallAction(call: uuid))) { _ in }
        }
    }

    /// The page shows the ring itself (`cancel_incoming_call_notification`): CallKit's ring ends.
    func pageTookRing(room: String?) {
        if let room, !room.isEmpty {
            claimedRoom = room
            claimedAt = Date()
        }
        for (uuid, call) in calls where !call.answered && (room == nil || call.room == room) {
            calls[uuid] = nil
            provider.reportCall(with: uuid, endedAt: nil, reason: .answeredElsewhere)
        }
    }

    /// `set_incoming_caller_name` — the page found the name from the room.
    func setCallerName(_ name: String) {
        for call in calls.values where !call.answered {
            let update = CXCallUpdate()
            update.localizedCallerName = name
            provider.reportCall(with: call.uuid, updated: update)
        }
    }

    /// `drain_pending_call_events`: every event of the last 120 s once more.
    func drain() {
        buffer.removeAll { Date().timeIntervalSince($0.at) > Self.bufferTtl }
        for entry in buffer { ShellEvents.shared.trigger(entry.event, entry.payload) }
    }

    // MARK: inside

    private func emit(_ event: String, _ payload: [String: Any]) {
        var payload = payload
        payload["cid"] = nextCid
        nextCid += 1
        buffer.removeAll { Date().timeIntervalSince($0.at) > Self.bufferTtl }
        buffer.append((Date(), event, payload))
        ShellEvents.shared.trigger(event, payload)
    }

    /// The mirrored payload (5452: read by CallGateLogic, the core's `gate` steps); nil = nothing handed over yet.
    private var contacts: CallGateLogic.Mirror? {
        guard let raw = UserDefaults.standard.string(forKey: Self.contactsKey) else { return nil }
        return CallGateLogic.mirror(json: raw)
    }

    private var storedRooms: [String] { contacts?.rooms ?? [] }
    /// 3509p: rooms that admit only a group ring (`groupRooms`, native-call-gate.ts).
    private var storedGroupRooms: [String] { contacts?.groupRooms ?? [] }

    /// Nothing handed over yet → rings (fail-open, the shell's own state); after
    /// that the core's rule over the resolved room (CallGateLogic.allows, 5452).
    private func mayRing(_ room: String?, groupRing: Bool) -> Bool {
        guard let contacts else { return true }
        return CallGateLogic.allows(contacts, room: room, groupRing: groupRing)
    }

    /// 538q: does the visible page ring for `room` itself (claimed inside the window)?
    static func claimed(room: String, claimedRoom: String?, claimedAt: Date, now: Date) -> Bool {
        room == claimedRoom && now.timeIntervalSince(claimedAt) < claimWindow
    }

    /// rt = base64url(SHA-256(rn ‖ U+0000 ‖ room)[0..<16]) — as CallGateLogic.kt.
    /// Reference vectors (with call-room-token.ts and the server): nonce `Tk9OQ0UtMTIzNA`, room `aaaa1111:bbbb2222` →
    /// plain `Y5wB74qehsHvnU5mbJ9UqQ`, group `urI8iustFliQ1iczdcRXDw`.
    static func tag(nonce: String, room: String) -> String {
        let digest = SHA256.hash(data: Data("\(nonce)\u{0}\(room)".utf8))
        return NotifShared.base64url(Data(digest.prefix(16)))
    }

    static func resolve(nonce: String?, expected: String?, candidates: [String]) -> String? {
        guard let nonce, !nonce.isEmpty, let expected, !expected.isEmpty else { return nil }
        return candidates.first { !$0.isEmpty && tag(nonce: nonce, room: $0) == expected }
    }

    /// 3509p: a group ring's room is blinded under this label (call-room-token.ts `GROUP_RING_LABEL`).
    static let groupRingLabel = "group-ring"

    static func resolveGroup(nonce: String?, expected: String?, candidates: [String]) -> String? {
        guard let nonce, !nonce.isEmpty, let expected, !expected.isEmpty else { return nil }
        return candidates.first { !$0.isEmpty && tag(nonce: nonce, room: "\(groupRingLabel)\u{0}\($0)") == expected }
    }
}
#endif
