import UIKit
import SwiftUI
import Combine
import FavWidgets
import FavWidgetsCore

/// Full-screen page for one widget, pushed from the Widgets tab. Thin
/// UIKit shell around the package's SwiftUI full view.
final class HomeWidgetDetailViewController: BaseViewController {
    /// Which widget this page shows, so a caller can tell whether it is
    /// already on screen before navigating to it.
    var widgetId: String { widget.descriptor.id }

    private let widget: any FavWidget
    private let context: WidgetContext
    private let model: WidgetsTabModel
    private var descriptorSink: AnyCancellable?

    override var loadsDataOnViewDidLoad: Bool { false }
    override var reloadsDataOnAppear: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    init(widget: any FavWidget, context: WidgetContext, model: WidgetsTabModel) {
        self.widget = widget
        self.context = context
        self.model = model
        super.init(nibName: nil, bundle: nil)
        title = widget.descriptor.title
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Constants.Colors.background
        navigationItem.largeTitleDisplayMode = .never
        // The widget can claim Back for itself (a live workout returning to
        // the widget's home page). A custom item is the only way to be asked.
        navigationItem.hidesBackButton = true
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            image: UIImage(systemName: "chevron.backward"),
            style: .plain,
            target: self,
            action: #selector(backTapped)
        )
        // Every widget gets this, including ones that don't exist yet: the
        // button lives on the shell all full views are pushed into, not in
        // any widget's own code.
        navigationItem.rightBarButtonItems = [
            UIBarButtonItem(barButtonSystemItem: .action, target: self, action: #selector(shareTapped)),
            pinButton,
            infoButton
        ]
        refreshPinButton()
        // A store renamed while its page is open: the title follows
        descriptorSink = context.$descriptor
            .map(\.title)
            .removeDuplicates()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] title in self?.title = title }
        // A store page's own "Pin" step pins through the same path
        NotificationCenter.default.addObserver(self, selector: #selector(refreshPinButton),
                                               name: .widgetIconPinsChanged, object: nil)

        let hosting = UIHostingController(rootView: widget.makeFullView(context: context))
        hosting.view.backgroundColor = Constants.Colors.background
        addChild(hosting)
        hosting.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(hosting.view)
        NSLayoutConstraint.activate([
            hosting.view.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            hosting.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            hosting.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            hosting.view.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        hosting.didMove(toParent: self)
    }

    // MARK: - Pin to the Home button

    /// Adds this widget to both long-press menus: the app icon's (the list
    /// Settings → Home Screen Shortcuts edits) and the Home tab's.
    private lazy var pinButton = UIBarButtonItem(image: nil, style: .plain, target: self, action: #selector(pinTapped))

    /// What this widget is and what it does
    private lazy var infoButton: UIBarButtonItem = {
        let item = UIBarButtonItem(image: UIImage(systemName: "info.circle"), style: .plain,
                                   target: self, action: #selector(pinInfoTapped))
        item.accessibilityLabel = "About \(widget.descriptor.title)"
        return item
    }()

    @objc private func pinInfoTapped() {
        let descriptor = widget.descriptor
        let about = WidgetAboutCatalog.about(id: descriptor.id, in: WidgetAboutCatalog.bundled,
                                             fallbackName: descriptor.title, fallbackTagline: descriptor.subtitle,
                                             fallbackDetail: descriptor.shareText)
        let aboutVC = WidgetAboutViewController(about: about, symbolName: descriptor.symbolName,
                                                accent: UIColor(hex: descriptor.accentHex))
        let nav = UINavigationController(rootViewController: aboutVC)
        nav.sheetPresentationController?.detents = [.medium(), .large()]
        nav.sheetPresentationController?.prefersGrabberVisible = true
        AnalyticsService.shared.logEvent("widget_about_opened", parameters: ["widget_id": descriptor.id])
        present(nav, animated: true)
    }

    private var isPinned: Bool { WidgetIconPinner.isPinned(widgetId: widget.descriptor.id) }

    @objc private func refreshPinButton() {
        let pinned = isPinned
        pinButton.image = UIImage(systemName: pinned ? "pin.fill" : "pin")
        pinButton.accessibilityLabel = pinned ? "Unpin from Home Screen shortcuts" : "Pin to Home Screen shortcuts"
    }

    @objc private func pinTapped() {
        let descriptor = widget.descriptor
        if isPinned {
            WidgetIconPinner.unpin(widgetId: descriptor.id)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            AnalyticsService.shared.logEvent("widget_unpinned_home_button", parameters: ["widget_id": descriptor.id])
            AlertPresenter.showBriefMessage("Unpinned.", from: self, duration: 1.2)
            return
        }
        WidgetIconPinner.pin(widgetId: descriptor.id, title: descriptor.title, from: self)
    }

    /// Every widget's share card (WidgetShareKit): the widget's own card when
    /// it has one (FavRun: the latest route), otherwise the generic card —
    /// one tappable bubble that opens this widget (Wes, 2026-10-09).
    @objc private func shareTapped(_ sender: UIBarButtonItem) {
        let descriptor = widget.descriptor
        AnalyticsService.shared.logEvent("widget_shared", parameters: ["widget_id": descriptor.id])
        sender.isEnabled = false
        Task { @MainActor [weak self] in
            guard let self else { return }
            let items = await WidgetShareKit.items(for: self.widget, context: self.context)
            sender.isEnabled = true
            let activityItems = items.compactMap(\.activityItem)
            let share = UIActivityViewController(activityItems: activityItems, applicationActivities: nil)
            // An unanchored activity sheet is a crash on iPad, which is the device
            // App Review uses.
            share.popoverPresentationController?.barButtonItem = sender
            self.present(share, animated: true)
        }
    }

    private weak var previousPopDelegate: UIGestureRecognizerDelegate?

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        offerPinTipIfFirstOpen()
        // Swipe-back stays on for every widget page; it only yields while a
        // widget has claimed Back for itself (a live workout).
        if let gesture = navigationController?.interactivePopGestureRecognizer, gesture.delegate !== self {
            previousPopDelegate = gesture.delegate
            gesture.delegate = self
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if let gesture = navigationController?.interactivePopGestureRecognizer, gesture.delegate === self {
            gesture.delegate = previousPopDelegate
        }
        // Save anything pending as the user leaves.
        let model = self.model
        Task { await model.flushAll() }
    }

    /// First open of this widget: "Pin it" so it's one tap from the app icon
    /// (WidgetPinTip; Wes, 2026-12-18)
    private func offerPinTipIfFirstOpen() {
        let id = widget.descriptor.id
        let seen = Set(UserDefaults.standard.stringArray(forKey: WidgetPinTip.seenKey) ?? [])
        guard WidgetPinTip.shouldShow(widgetId: id, isPinned: isPinned, isStoreWidget: StoreWidgetIds.isStore(id), seen: seen) else { return }
        UserDefaults.standard.set(Array(seen.union([id])), forKey: WidgetPinTip.seenKey)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
            guard let self, self.view.window != nil, self.presentedViewController == nil else { return }
            let banner = WidgetPinTipBanner(title: WidgetPinTip.title(widgetTitle: self.widget.descriptor.title),
                                            message: WidgetPinTip.message,
                                            accent: UIColor(hex: self.widget.descriptor.accentHex))
            banner.onPin = { [weak self] in
                AnalyticsService.shared.logEvent("widget_pin_tip_pinned", parameters: ["widget_id": id])
                self?.pinTapped()
            }
            banner.onSkip = { AnalyticsService.shared.logEvent("widget_pin_tip_skipped", parameters: ["widget_id": id]) }
            banner.show(in: self.navigationController?.view ?? self.view)
            AnalyticsService.shared.logEvent("widget_pin_tip_shown", parameters: ["widget_id": id])
        }
    }

    @objc private func backTapped() {
        if let handle = context.handleBack, handle() { return }
        navigationController?.popViewController(animated: true)
    }
}

extension HomeWidgetDetailViewController: UIGestureRecognizerDelegate {
    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        // A swipe would bypass the widget's own Back handling.
        context.handleBack == nil && (navigationController?.viewControllers.count ?? 0) > 1
    }
}
