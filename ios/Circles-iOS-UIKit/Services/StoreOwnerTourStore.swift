import Foundation
import FavWidgetsCore

/// Where the owner tour's progress lives (2026-12-12): this phone for speed,
/// the account document `store_owner_tour` so a reinstall or a new phone picks
/// up where they left off (settings survive reinstall). One entry per store.
enum StoreOwnerTourStore {
    static let documentId = "store_owner_tour"

    private struct Document: Codable { var stores: [String: StoreOwnerTourProgress] }

    private static var key: String { "storeOwnerTour_\(AuthService.shared.getUserId() ?? "unknown")" }

    private static func localAll() -> [String: StoreOwnerTourProgress] {
        guard let data = UserDefaults.standard.data(forKey: key),
              let stores = try? JSONDecoder().decode([String: StoreOwnerTourProgress].self, from: data) else { return [:] }
        return stores
    }

    private static func saveLocal(_ stores: [String: StoreOwnerTourProgress]) {
        if let data = try? JSONEncoder().encode(stores) { UserDefaults.standard.set(data, forKey: key) }
    }

    /// This phone's copy (nil = never started here)
    static func local(venueId: String) -> StoreOwnerTourProgress? { localAll()[venueId] }

    /// The phone's copy merged with the account's
    static func load(venueId: String, storeName: String, completion: @escaping (StoreOwnerTourProgress) -> Void) {
        let base = local(venueId: venueId) ?? StoreOwnerTourProgress(venueId: venueId, storeName: storeName)
        Task {
            let remote: StoreOwnerTourProgress?
            if let loaded = try? await HomeWidgetsAPIDataStore().load(id: documentId),
               let document = try? JSONDecoder().decode(Document.self, from: loaded.payload) {
                remote = document.stores[venueId]
            } else {
                remote = nil
            }
            let merged = base.merged(with: remote)
            await MainActor.run {
                var all = localAll()
                all[venueId] = merged
                saveLocal(all)
                completion(merged)
            }
        }
    }

    /// Saved on the phone at once, then on the account
    static func save(_ progress: StoreOwnerTourProgress) {
        var all = localAll()
        all[progress.venueId] = progress.merged(with: all[progress.venueId])
        saveLocal(all)
        let mine = all[progress.venueId] ?? progress
        Task {
            let store = HomeWidgetsAPIDataStore()
            var existing: WidgetDocument?
            do { existing = try await store.load(id: documentId) } catch { return } // offline: the phone has it
            var document = existing.flatMap { try? JSONDecoder().decode(Document.self, from: $0.payload) } ?? Document(stores: [:])
            document.stores[mine.venueId] = mine.merged(with: document.stores[mine.venueId])
            guard let payload = try? JSONEncoder().encode(document) else { return }
            _ = try? await store.save(id: documentId, document: WidgetDocument(version: existing?.version ?? 0, payload: payload, schemaVersion: 1))
        }
    }
}
