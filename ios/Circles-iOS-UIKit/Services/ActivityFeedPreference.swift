import Foundation
import UIKit

/// Whether the Activity feed is the lively one (hero cards, motion) or the
/// compact list (Wes, 2026-11-16: "can we switch back easy?"). Two switches,
/// both on by default: the server's `activityFeed.alive` (off = every phone
/// goes back on next launch, no release) AND this phone's own toggle under
/// Settings → Data. Reduce Motion keeps the cards and drops the motion.
enum ActivityFeedPreference {
    static let deviceKey = "activityFeed.lively"
    static let changed = Notification.Name.activityFeedPreferenceChanged

    /// This phone's toggle (default on)
    static var livelyOnThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: deviceKey) as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: deviceKey)
            NotificationCenter.default.post(name: changed, object: nil)
        }
    }

    /// The server's switch (missing = on)
    static var liveOnServer: Bool {
        ClientConfigService.shared.config.activityFeed?.alive ?? true
    }

    /// Hero cards on?
    static var isLively: Bool { liveOnServer && livelyOnThisPhone }

    /// Motion on? (the cards without the choreography when Reduce Motion is set)
    static var animates: Bool { isLively && !UIAccessibility.isReduceMotionEnabled }

    // MARK: Grouped activities you swipe through (Wes, 2026-11-24)

    /// A burst of one person's activities as one card you swipe through,
    /// instead of small rows opening under it. Same two switches: the
    /// server's `activityFeed.groupPages` and this phone's toggle. Needs the
    /// lively feed; off, groups open the small rows they always did.
    static let groupPagesDeviceKey = "activityFeed.groupPages"

    static var groupPagesOnThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: groupPagesDeviceKey) as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: groupPagesDeviceKey)
            NotificationCenter.default.post(name: changed, object: nil)
        }
    }

    static var groupPagesOnServer: Bool {
        ClientConfigService.shared.config.activityFeed?.groupPages ?? true
    }

    static var pagesGroups: Bool { isLively && groupPagesOnServer && groupPagesOnThisPhone }

    static let groupPagesRowTitle = "Swipe through grouped activity"
    static let groupPagesRowDetail = "A few activities by one person become one card you swipe; needs the lively feed"

    // MARK: Different people at one place, one card (Wes, 2026-12-16)

    /// Friends' activity at the same place, close in time, as one card you
    /// swipe through (Logic/ActivityPlaceGrouping). Same two switches: the
    /// server's `activityFeed.groupByPlace` and this phone's toggle. It uses
    /// the swipeable card, so it needs "Swipe through grouped activity" (and
    /// with it the lively feed); off, the feed is one card per person as before.
    static let groupByPlaceDeviceKey = "activityFeed.groupByPlace"

    static var groupByPlaceOnThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: groupByPlaceDeviceKey) as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: groupByPlaceDeviceKey)
            NotificationCenter.default.post(name: changed, object: nil)
        }
    }

    static var groupByPlaceOnServer: Bool {
        ClientConfigService.shared.config.activityFeed?.groupByPlace ?? true
    }

    static var groupsByPlace: Bool { pagesGroups && groupByPlaceOnServer && groupByPlaceOnThisPhone }

    static let groupByPlaceRowTitle = "Group friends at the same place"
    static let groupByPlaceRowDetail = "Friends' activity at one place becomes one card you swipe; needs grouped activity above"

    static let rowTitle = "Lively activity feed"
    static let rowDetail = "Big cards and a little motion for check-ins, places and photos"
}
