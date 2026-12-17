import UIKit
import AVFoundation

/// Something a pooled player can sit in (a YouTube reel cell). The pool tells
/// it when its player goes to another reel.
protocol ReelPlayerHost: AnyObject {
    func playerWasTaken()
}

/// A few YouTube players kept loaded and reused as the person swipes (Wes,
/// 2026-12-15: "the videos run immediately"). Each player loads YouTube's
/// player page once; after that a reel is just a cue, and the reels ahead are
/// cued before they're reached, so a swipe only has to press play. Players
/// not in a cell wait in `parking`, a view behind the reels that stays in the
/// window (a player off-window can be suspended by WebKit).
final class ReelPlayerPool {
    static let capacity = 4

    private let parking: UIView
    private(set) var players: [YouTubeShortPlayerView] = []
    /// The ids the plan wants ready, most important first
    private var wanted: [String] = []

    init(parking: UIView) {
        self.parking = parking
    }

    /// Every player made and its page loading, before any reel needs it.
    func warmUp() {
        while players.count < Self.capacity {
            let player = YouTubeShortPlayerView()
            players.append(player)
            park(player)
        }
    }

    /// Cues the planned clips into players that hold nothing wanted.
    func prepare(_ ids: [String]) {
        wanted = Array(ids.prefix(Self.capacity))
        warmUp()
        for id in wanted where holder(of: id) == nil {
            guard let free = players.first(where: { !isWanted($0) && $0.host == nil })
                    ?? players.first(where: { !isWanted($0) }) else { break }
            take(free)
            free.cue(videoId: id)
        }
    }

    /// A player holding this clip (cued already when the plan saw it coming).
    func player(for id: String) -> YouTubeShortPlayerView {
        if let ready = holder(of: id) { return ready }
        warmUp()
        let spare = players.first(where: { !isWanted($0) && $0.host == nil })
            ?? players.first(where: { !isWanted($0) })
            ?? players.first(where: { $0.host == nil })
            ?? players[players.count - 1]
        take(spare)
        spare.cue(videoId: id)
        return spare
    }

    /// Back in the parking spot, paused (its cell was reused or it was taken).
    func park(_ player: YouTubeShortPlayerView) {
        player.pause()
        player.mute()   // a parked player is never heard; the current reel sets its own sound
        player.removeFromSuperview()
        player.translatesAutoresizingMaskIntoConstraints = true
        player.frame = parking.bounds
        player.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        parking.addSubview(player)
    }

    func pauseAll() { players.forEach { $0.pause(); $0.mute() } }

    private func holder(of id: String) -> YouTubeShortPlayerView? {
        players.first { $0.videoId == id }
    }

    private func isWanted(_ player: YouTubeShortPlayerView) -> Bool {
        player.videoId.map(wanted.contains) ?? false
    }

    private func take(_ player: YouTubeShortPlayerView) {
        player.host?.playerWasTaken()
        player.host = nil
        park(player)
    }
}

/// Friends' Moments buffered ahead: our own short videos, so the next few get
/// an AVPlayer that starts loading before the swipe; the cell takes it.
final class MomentPreloader {
    static let shared = MomentPreloader()
    static let capacity = 3
    private var ready: [(url: String, player: AVPlayer)] = []

    func prepare(_ urls: [String]) {
        let keep = Array(urls.prefix(Self.capacity))
        ready.removeAll { !keep.contains($0.url) }
        for url in keep where !ready.contains(where: { $0.url == url }) {
            guard let address = URL(string: url) else { continue }
            let item = AVPlayerItem(url: address)
            item.preferredForwardBufferDuration = 15
            let player = AVPlayer(playerItem: item)
            player.isMuted = true
            ready.append((url, player))
        }
    }

    /// The buffered player for this video, if one was prepared (it's handed over once).
    func take(_ url: String) -> AVPlayer? {
        guard let index = ready.firstIndex(where: { $0.url == url }) else { return nil }
        return ready.remove(at: index).player
    }
}
