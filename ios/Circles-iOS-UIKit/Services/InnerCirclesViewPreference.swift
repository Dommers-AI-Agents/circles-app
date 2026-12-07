import Foundation
import FavWidgetsCore

/// Reads and writes `InnerCirclesViewMode` on this phone and on the account
/// (the same per-user document store as the Home Screen shortcuts).
enum InnerCirclesViewPreference {

    private static let cacheKey = "innerCircles.viewMode"

    /// This phone's copy: what to draw at once, before the account answers
    static var cached: InnerCirclesViewMode? {
        UserDefaults.standard.string(forKey: cacheKey).flatMap(InnerCirclesViewMode.init(rawValue:))
    }

    /// Keeps the account's choice on this phone once the screen adopts it
    static func cache(_ mode: InnerCirclesViewMode) {
        UserDefaults.standard.set(mode.rawValue, forKey: cacheKey)
    }

    static func save(_ mode: InnerCirclesViewMode) {
        cache(mode)
        guard AuthService.shared.isLoggedIn else { return }
        Task {
            let store = HomeWidgetsAPIDataStore()
            let current: WidgetDocument?
            do { current = try await store.load(id: InnerCirclesViewMode.documentId) } catch { return } // offline: the cache holds it
            guard let payload = try? JSONEncoder().encode(InnerCirclesViewMode.Document(mode: mode)) else { return }
            let document = WidgetDocument(version: current?.version ?? 0, payload: payload, schemaVersion: 1)
            _ = try? await store.save(id: InnerCirclesViewMode.documentId, document: document)
        }
    }

    /// The account's choice, on the main queue (nil when none or offline).
    /// Doesn't touch the cache: a switch made while this was in flight wins.
    static func fetchAccount(_ completion: @escaping (InnerCirclesViewMode?) -> Void) {
        guard AuthService.shared.isLoggedIn else { completion(nil); return }
        Task {
            let loaded = try? await HomeWidgetsAPIDataStore().load(id: InnerCirclesViewMode.documentId)
            let mode = InnerCirclesViewMode.decode(loaded?.payload)
            await MainActor.run { completion(mode) }
        }
    }
}
