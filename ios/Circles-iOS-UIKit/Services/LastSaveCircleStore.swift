import Foundation
import FavWidgetsCore

/// The circle this person last saved a place into, so Add Place starts on it
/// ("the one you used last, tap to change"). Kept on the account (Wes,
/// 2026-12-11: a coaster scan opened Add Place with no circle picked; the
/// choice lived only in this phone's memory, was lost on every reinstall,
/// and only Add Place's own Save ever wrote it). Every save and every move
/// records it through `record`; UserDefaults is the cache, the account
/// document `last_save_circle` the copy that survives.
enum LastSaveCircleStore {
    static let documentId = "last_save_circle"

    private struct Document: Codable { let circleId: String; let at: String }

    /// The phone's copy (same key Add Place always used)
    private static var key: String { "lastUsedCircleId_\(AuthService.shared.getUserId() ?? "unknown")" }

    static var current: String? {
        let value = UserDefaults.standard.string(forKey: key)
        return (value?.isEmpty ?? true) ? nil : value
    }

    /// A place was saved into, or moved to, this circle
    static func record(_ circleId: String) {
        guard !circleId.isEmpty, AuthService.shared.isLoggedIn else { return }
        let changed = current != circleId
        UserDefaults.standard.set(circleId, forKey: key)
        guard changed else { return }
        Task {
            let store = HomeWidgetsAPIDataStore()
            let existing: WidgetDocument?
            do { existing = try await store.load(id: documentId) } catch { return } // offline: the phone still has it
            guard let payload = try? JSONEncoder().encode(Document(circleId: circleId, at: ISO8601DateFormatter().string(from: Date()))) else { return }
            _ = try? await store.save(id: documentId, document: WidgetDocument(version: existing?.version ?? 0, payload: payload, schemaVersion: 1))
        }
    }

    private static var restoring = false
    /// A fresh install (or a new phone) takes the account's copy. Called when
    /// the app comes to the foreground signed in; does nothing when the phone has one.
    static func restoreIfNeeded() {
        guard AuthService.shared.isLoggedIn, current == nil, !restoring else { return }
        restoring = true
        Task {
            if let loaded = try? await HomeWidgetsAPIDataStore().load(id: documentId),
               let document = try? JSONDecoder().decode(Document.self, from: loaded.payload) {
                await MainActor.run {
                    if current == nil { UserDefaults.standard.set(document.circleId, forKey: key) }
                    restoring = false
                }
                return
            }
            // Nothing on the account yet (saved before this was kept there):
            // the circle of their newest save, which then goes on the account
            APIService.shared.request(endpoint: "users/me/last-save-circle", method: .get) { (result: Result<LastSaveResponse, APIError>) in
                DispatchQueue.main.async {
                    restoring = false
                    if current == nil, case .success(let response) = result, let circleId = response.circleId {
                        record(circleId)
                    }
                }
            }
        }
    }

    private struct LastSaveResponse: Decodable { let success: Bool; let circleId: String? }
}
