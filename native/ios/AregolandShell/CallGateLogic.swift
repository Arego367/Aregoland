import Foundation

/// The call gate of the sleeping iPhone as pure Swift (5452) — Foundation
/// only, no CallKit or PushKit, so `native/ios/checks/CallGateLogicCheck.swift`
/// compiles it alone on the Mac before every Apple build (`xcode_project` in
/// devices/apple-common.sh).
///
/// The wake rule itself is the core's (card App part `ringgate`, `allowed`);
/// this is its thin adapter (ceo 5444c, option A), the same as the Android
/// plugin's `CallGateLogic.kt` (`mirror` + `allows`) and the service worker's
/// `src/sw-call-gate.ts`. All three replay the core's `gate` steps in
/// `native/shared/generated/vectors/ring-gate.json`.
enum CallGateLogic {
    /// What the shell keeps of the mirrored `set_call_contacts` payload
    /// (`{"allowStrangers":…,"rooms":[…],"groupRooms":[…]}`, native-call-gate.ts).
    /// The lists keep their order: the blinded tag is tried room by room.
    struct Mirror: Equatable {
        let allowStrangers: Bool
        let rooms: [String]
        let groupRooms: [String]
    }

    /// JavaScript truthiness of a JSONSerialization value, as the core reads the flag:
    /// missing or JSON null → false; a number (true/false come as 1/0) → not 0 and not NaN;
    /// text → not empty; an array or object → true.
    static func truthy(_ v: Any?) -> Bool {
        guard let v, !(v is NSNull) else { return false }
        if let n = v as? NSNumber { return n.doubleValue != 0 && !n.doubleValue.isNaN }
        if let s = v as? String { return !s.isEmpty }
        return true
    }

    /// Only text can match a room: numbers, null, arrays and objects in a list are dropped.
    static func texts(_ v: Any?) -> [String] {
        (v as? [Any])?.compactMap { $0 as? String } ?? []
    }

    /// The parsed payload object → the mirror.
    static func mirror(_ payload: [String: Any]) -> Mirror {
        Mirror(allowStrangers: truthy(payload["allowStrangers"]),
               rooms: texts(payload["rooms"]),
               groupRooms: texts(payload["groupRooms"]))
    }

    /// The stored payload text → the mirror; nil when it is no JSON object.
    static func mirror(json: String) -> Mirror? {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] else { return nil }
        return mirror(obj)
    }

    /// May a call wake for `room`: strangers allowed → yes; no room → no; a contact
    /// room → yes; a group ring also in a group room.
    static func allows(_ m: Mirror, room: String?, groupRing: Bool) -> Bool {
        if m.allowStrangers { return true }
        guard let room, !room.isEmpty else { return false }
        if m.rooms.contains(room) { return true }
        return groupRing && m.groupRooms.contains(room)
    }
}
