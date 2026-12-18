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
            AccountSwitches.set(deviceKey, newValue)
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
            AccountSwitches.set(groupPagesDeviceKey, newValue)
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
            AccountSwitches.set(groupByPlaceDeviceKey, newValue)
            NotificationCenter.default.post(name: changed, object: nil)
        }
    }

    static var groupByPlaceOnServer: Bool {
        ClientConfigService.shared.config.activityFeed?.groupByPlace ?? true
    }

    static var groupsByPlace: Bool { pagesGroups && groupByPlaceOnServer && groupByPlaceOnThisPhone }

    static let groupByPlaceRowTitle = "Group friends at the same place"
    static let groupByPlaceRowDetail = "Friends' activity at one place becomes one card you swipe; needs grouped activity above"

    // MARK: One card per place, nudged order (Wes, 2026-12-18)

    /// A person's visits to one place as one card that moves up with each
    /// visit, and the feed recent first with small nudges for new places,
    /// first visits and photos. Same two switches: the server's
    /// `activityFeed.smartOrder` (the server also refuses it when off) and
    /// this phone's toggle. Off: every visit its own row, in time order.
    static let smartOrderDeviceKey = "activityFeed.smartOrder"

    static var smartOrderOnThisPhone: Bool {
        get { UserDefaults.standard.object(forKey: smartOrderDeviceKey) as? Bool ?? true }
        set {
            AccountSwitches.set(smartOrderDeviceKey, newValue)
            NotificationCenter.default.post(name: changed, object: nil)
        }
    }

    static var smartOrderOnServer: Bool {
        ClientConfigService.shared.config.activityFeed?.smartOrder ?? true
    }

    static var ordersSmartly: Bool { smartOrderOnServer && smartOrderOnThisPhone }

    /// The feed's `order` parameter
    static var orderParameter: String { ordersSmartly ? "smart" : "recent" }

    static let smartOrderRowTitle = "One card per place"
    static let smartOrderRowDetail = "Repeat visits to one place become one card that moves up; new places and first visits come first"

    /// The "•••" on each card (save, share, show fewer, mute, hide). The
    /// server's `activityFeed.cardMenu` hides it, no release. Missing = on.
    static var showsCardMenu: Bool {
        ClientConfigService.shared.config.activityFeed?.cardMenu ?? true
    }

    static let rowTitle = "Lively activity feed"
    static let rowDetail = "Big cards and a little motion for check-ins, places and photos"
}
