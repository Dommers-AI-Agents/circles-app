import UIKit
import LinkPresentation
import SwiftUI
import FavWidgets
import FavWidgetsCore
import StripeApplePay
import PassKit

/// The app's side of the FavWidgets host contract: data sync, analytics,
/// haptics, sharing, alerts, connections, and postcard delivery. One per
/// signed-in user; the Widgets tab owns it.
final class AppWidgetHost: FavWidgetHost {
    /// The Widgets tab; sheets and alerts present from whatever is on
    /// screen above it (a pushed full view, the Manage sheet), resolved at
    /// call time — the tab itself leaves the window while a page is pushed.
    weak var presenter: UIViewController?

    var presentingViewController: UIViewController? {
        guard let presenter else { return nil }
        var top = presenter.navigationController?.visibleViewController ?? presenter
        while let presented = top.presentedViewController { top = presented }
        return top
    }

    let dataStore: WidgetDataStore
    let userId: String

    init(userId: String) {
        self.userId = userId
        dataStore = AppWidgetHost.makeDataStore(userId: userId)
    }

    /// The per-user document cache, in Application Support so iOS doesn't
    /// purge it under storage pressure — it holds edits made offline that
    /// haven't reached the server yet. Every path that writes widget data
    /// (the tab, the water reminder's "Log a cup") must go through this, so
    /// an offline write lands in the same place the tab resumes from.
    static func makeDataStore(userId: String) -> CachedWidgetDataStore {
        let fm = FileManager.default
        let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? fm.temporaryDirectory
        let directory = support.appendingPathComponent("HomeWidgets", isDirectory: true).appendingPathComponent(userId, isDirectory: true)
        // One-time move from the old Caches location (first build after this change).
        if let caches = fm.urls(for: .cachesDirectory, in: .userDomainMask).first {
            let legacy = caches.appendingPathComponent("HomeWidgets", isDirectory: true).appendingPathComponent(userId, isDirectory: true)
            if fm.fileExists(atPath: legacy.path), !fm.fileExists(atPath: directory.path) {
                try? fm.createDirectory(at: directory.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? fm.moveItem(at: legacy, to: directory)
            }
        }
        return CachedWidgetDataStore(wrapping: HomeWidgetsAPIDataStore(), directory: directory)
    }

    var currentUserId: String? { userId }


    /// Places handed to widgets, kept so `openPlace` can push the real
    /// detail page without a refetch. (Used by AppWidgetHost+Places.)
    var placeCache: [String: Place] = [:]

    // MARK: - UI adapters

    func track(_ event: WidgetAnalyticsEvent) {
        AnalyticsService.shared.logEvent(event.name, parameters: event.parameters)
    }

    func haptic(_ kind: WidgetHaptic) {
        switch kind {
        case .light: UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case .medium: UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        case .success: UINotificationFeedbackGenerator().notificationOccurred(.success)
        case .warning: UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case .selection: UISelectionFeedbackGenerator().selectionChanged()
        }
    }

    func openURL(_ url: URL) {
        UIApplication.shared.open(url)
    }

    func share(_ items: [WidgetShareItem]) {
        let activityItems = items.compactMap(\.activityItem)
        guard let presenter = presentingViewController, !activityItems.isEmpty else { return }
        let activityVC = UIActivityViewController(activityItems: activityItems, applicationActivities: nil)
        activityVC.popoverPresentationController?.sourceView = presenter.view
        presenter.present(activityVC, animated: true)
    }

    func presentAlert(_ alert: WidgetAlert) {
        guard let presenter = presentingViewController else { return }
        AlertPresenter.showInfo(title: alert.title, message: alert.message, from: presenter)
    }

    /// Accepted connections (the `connections` collection — not the legacy
    /// `users/me/friends` array, which is empty for most accounts).
}

extension WidgetShareItem {
    /// What the share sheet gets for this item — the one place a widget
    /// share item becomes an activity item (the host's share and the
    /// widget page's Share button both use it).
    var activityItem: Any? {
        switch self {
        case .text(let text): return text
        case .url(let url): return url
        case .imageJPEG(let data): return UIImage(data: data)
        case .link(let url, let title, let jpeg):
            return LinkPreviewItem(url: url, title: title, image: jpeg.flatMap(UIImage.init(data:)))
        case .file(let url):
            // A local file (an event video) shares as itself
            return url
        }
    }
}

/// A link the share sheet hands Messages with its preview already filled in
/// (title + image), so the recipient gets one tappable bubble showing the
/// image without Messages fetching the page.
final class LinkPreviewItem: NSObject, UIActivityItemSource {
    private let url: URL
    private let metadata: LPLinkMetadata

    init(url shared: URL, title: String, image: UIImage?) {
        // Every link bubble leaves on the address of what it shares
        // (widgets, tabs, places … `Logic/ShareAddress`)
        let url = ShareAddress.branded(shared)
        self.url = url
        let metadata = LPLinkMetadata()
        metadata.originalURL = url
        metadata.url = url
        metadata.title = title
        if let image {
            metadata.imageProvider = NSItemProvider(object: image)
        }
        self.metadata = metadata
        super.init()
    }

    func activityViewControllerPlaceholderItem(_ activityViewController: UIActivityViewController) -> Any { url }

    func activityViewController(_ activityViewController: UIActivityViewController,
                                itemForActivityType activityType: UIActivity.ActivityType?) -> Any? { url }

    func activityViewControllerLinkMetadata(_ activityViewController: UIActivityViewController) -> LPLinkMetadata? { metadata }
}
