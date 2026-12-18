import Foundation
import MediaPlayer
import MusicKit
import FavWidgetsCore

/// Plays what a Wake Up alarm picked from Apple Music in the Music app (Wes,
/// 2026-12-18: "add the ability for our widget alarm to turn on the Apple
/// Music"). Music the person owns (bought, synced, or their own playlists)
/// plays without a subscription through the Media Player library; Apple
/// Music's own catalog needs one and goes through MusicKit.
enum AppleMusicAlarmPlayer {

    /// Starts it; false when it couldn't (not found, no access, no subscription).
    @MainActor
    static func play(_ choice: AppleMusicChoice) async -> Bool {
        switch choice.source {
        case .library: return playLibrary(choice)
        case .catalog: return await playCatalog(choice)
        }
    }

    // MARK: Their own music (no subscription needed)

    @MainActor
    private static func playLibrary(_ choice: AppleMusicChoice) -> Bool {
        guard MPMediaLibrary.authorizationStatus() == .authorized, let persistentId = UInt64(choice.id) else { return false }
        let query: MPMediaQuery
        let property: String
        switch choice.kind {
        case .playlist:
            query = MPMediaQuery.playlists()
            property = MPMediaPlaylistPropertyPersistentID
        case .album:
            query = MPMediaQuery.albums()
            property = MPMediaItemPropertyAlbumPersistentID
        case .song, .station:
            query = MPMediaQuery.songs()
            property = MPMediaItemPropertyPersistentID
        }
        query.addFilterPredicate(MPMediaPropertyPredicate(value: NSNumber(value: persistentId), forProperty: property))
        guard let items = query.items, !items.isEmpty else { return false }
        let player = MPMusicPlayerController.systemMusicPlayer
        player.setQueue(with: MPMediaItemCollection(items: items))
        player.play()
        return true
    }

    // MARK: Apple Music's catalog (subscription)

    @MainActor
    private static func playCatalog(_ choice: AppleMusicChoice) async -> Bool {
        guard MusicAuthorization.currentStatus == .authorized else { return false }
        let id = MusicItemID(choice.id)
        let player = SystemMusicPlayer.shared
        do {
            switch choice.kind {
            case .playlist:
                guard let item = try await MusicCatalogResourceRequest<Playlist>(matching: \.id, equalTo: id).response().items.first else { return false }
                player.queue = [item]
            case .album:
                guard let item = try await MusicCatalogResourceRequest<Album>(matching: \.id, equalTo: id).response().items.first else { return false }
                player.queue = [item]
            case .station:
                guard let item = try await MusicCatalogResourceRequest<Station>(matching: \.id, equalTo: id).response().items.first else { return false }
                player.queue = [item]
            case .song:
                guard let item = try await MusicCatalogResourceRequest<Song>(matching: \.id, equalTo: id).response().items.first else { return false }
                player.queue = [item]
            }
            try await player.play()
            return true
        } catch {
            Logger.debug("🎵 Apple Music alarm play failed: \(error.localizedDescription)")
            return false
        }
    }
}
