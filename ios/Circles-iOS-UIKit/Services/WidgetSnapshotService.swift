import Foundation
import WidgetKit

/// Keeps the home-screen widget fed: pulls the freshest network activity
/// (friends' recent saves) plus the FavCoin balance, writes the snapshot to
/// the App Group container, and pokes WidgetKit to re-render.
///
/// Refresh points: post-launch side effects and app backgrounding — the widget
/// shows what the user last saw, which is the honest contract for a
/// snapshot-driven widget (no background networking in the widget process).
///
/// Not on every backgrounding (two requests each time; capacity audit,
/// 2026-12-16): only when something it shows changed since the last one
/// (a friend's save or check-in on the stream, this person's own save or
/// check-in, a coin balance change) or the last one is old
/// (`RefreshPacing.widgetSnapshotDue`).
final class WidgetSnapshotService: SSEServiceDelegate {

    static let shared = WidgetSnapshotService()
    private init() {
        SSEService.shared.addDelegate(self)
        let center = NotificationCenter.default
        for name in [Notification.Name.placeAdded, .placeAddedToCircle, .checkInCreated, .rewardBalanceChanged] {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self?.changed = true }
        }
    }

    private var isRefreshing = false
    /// Something the widget shows changed since the last snapshot. Main thread.
    private var changed = false
    /// Whose snapshot was last written, and when. In memory: a launch writes one.
    private var written: (userId: String?, at: Date)?

    func sseService(_ service: SSEService, didReceiveEvent event: SSEEvent) {
        let type = (event.data["type"] as? String) ?? event.type.rawValue
        if RefreshPacing.widgetSnapshotChanged(byStreamEvent: event.type.rawValue)
            || RefreshPacing.widgetSnapshotChanged(byStreamEvent: type) {
            changed = true
        }
    }
    func sseServiceDidConnect(_ service: SSEService) {}
    func sseServiceDidDisconnect(_ service: SSEService, error: Error?) {}

    func refresh() {
        guard AuthService.shared.isLoggedIn else { return }
        guard !isRefreshing else { return }
        let userId = AuthService.shared.getUserId()
        let last = written.flatMap { $0.userId == userId ? $0.at : nil }
        guard RefreshPacing.widgetSnapshotDue(last: last, changed: changed) else {
            Logger.debug("🧩 Widget snapshot: written recently and nothing it shows changed")
            return
        }
        isRefreshing = true
        // A snapshot owed to a change must read the feed after it, not the
        // page launch kept
        let mayReuseFeed = !changed
        changed = false

        var entries: [WidgetSnapshot.Entry] = []
        var coins: Double?
        var activitiesSucceeded = false
        var coinsSucceeded = false
        let group = DispatchGroup()

        group.enter()
        ActivityService.shared.getNetworkActivities(limit: 20, reuseRecent: mayReuseFeed) { result in
            if case .success(let response) = result {
                activitiesSucceeded = true
                entries = response.activities
                    .filter { $0.type == .placeAdded || $0.type == .checkIn }
                    .prefix(6)
                    .map { activity in
                        var subtitleParts: [String] = []
                        if let actorName = activity.actor?.displayName, !actorName.isEmpty {
                            subtitleParts.append(actorName)
                        }
                        if let circleName = activity.circleName, !circleName.isEmpty {
                            subtitleParts.append(circleName)
                        }
                        return WidgetSnapshot.Entry(
                            placeId: activity.targetType == "place" ? activity.targetId : nil,
                            title: activity.targetName,
                            subtitle: subtitleParts.joined(separator: " · "),
                            timestamp: activity.timestamp
                        )
                    }
            }
            group.leave()
        }

        group.enter()
        PiggyBankAPIService.shared.getPiggyBank { result in
            if case .success(let response) = result {
                coinsSucceeded = true
                let bank = response.bank
                coins = bank.confirmedCoins + bank.pendingCoins + bank.settledOnChain
            }
            group.leave()
        }

        group.notify(queue: .global(qos: .utility)) { [weak self] in
            self?.isRefreshing = false
            // Offline both fail at once; the last good snapshot stays on the
            // widget instead of an empty card.
            guard WidgetSnapshotPolicy.shouldReplace(activitiesSucceeded: activitiesSucceeded, coinsSucceeded: coinsSucceeded) else {
                Logger.debug("🧩 Widget snapshot: nothing came back, keeping the last one")
                // Still owed: the next backgrounding tries again
                DispatchQueue.main.async { self?.changed = true }
                return
            }
            WidgetSnapshotStore.save(WidgetSnapshot(
                generatedAt: Date(),
                entries: entries,
                coinBalance: coins
            ))
            WidgetCenter.shared.reloadAllTimelines()
            DispatchQueue.main.async { self?.written = (userId, Date()) }
        }
    }

    func clearOnLogout() {
        written = nil
        WidgetSnapshotStore.clear()
        WidgetCenter.shared.reloadAllTimelines()
    }
}
