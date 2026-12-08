import UIKit

/// Manage Store → Your store widget (Wes, 2026-11-30): "instead of stores
/// having their own app, a store creates their own widget inside of
/// circles." The owner turns it on, picks what it shows (points, specials,
/// where to find them, shop links, redeem a code, alerts, and since
/// 2026-12-01 a rider garage and a Rider Builds wall), its color and
/// icon, and shares the install link or QR that walks customers through
/// install → add → pin → press and hold. Each change saves at once.
final class StoreWidgetEditViewController: BaseViewController {
    private let venueId: String
    private let venueName: String
    private var settings: StoreWidgetOwnerSettings?

    private enum Section: Int, CaseIterable {
        case widget, shows, findUs, shop, share
        var title: String? {
            switch self {
            case .widget: return "Your widget"
            case .shows: return "What it shows"
            case .findUs: return "Circles it uses"
            case .shop: return "Shop links"
            case .share: return "Get it to your customers"
            }
        }
    }

    private enum WidgetRow: Int, CaseIterable { case enabled, tagline, color, icon, address }
    private enum ShowRow: Int, CaseIterable { case points, specials, events, shop, redeem, alerts, garage, builds
        var title: String {
            switch self {
            case .points: return "Points & next reward"
            case .specials: return "Specials & announcements"
            case .events: return "Find us at (events, shows)"
            case .shop: return "Shop links"
            case .redeem: return "Redeem a code"
            case .alerts: return "Follow & store alerts"
            case .garage: return "Rider garage (builds & rides)"
            case .builds: return "Rider builds"
            }
        }
    }
    private enum ShareRow: Int, CaseIterable { case members, shareLink, showQR, preview }

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .insetGrouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 56
        return table
    }()

    init(venueId: String, venueName: String) {
        self.venueId = venueId
        self.venueName = venueName
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private var config: StoreWidgetOwnerSettings.Config? { settings?.config }
    private var isOn: Bool { config?.enabled == true }
    private var sections: StoreWidgetOwnerSettings.Sections { config?.sections ?? .init() }
    private var shopLinks: [StoreWidgetOwnerSettings.ShopLink] { config?.shopLinks ?? [] }
    private var canEdit: Bool { settings?.access?.allowed ?? true }
    private var slug: String? { config?.slug ?? settings?.suggestedSlug }
    private var installURL: URL? {
        settings?.installUrl.flatMap(URL.init(string:)) ?? slug.flatMap(StoreWidgetEditorCopy.installURL(slug:))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Your Store Widget"
        navigationItem.largeTitleDisplayMode = .never
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "Cell")
        tableView.register(SwitchTableViewCell.self, forCellReuseIdentifier: "SwitchCell")
        view.addSubview(tableView)
        view.sendSubviewToBack(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        updateHeader()
    }

    override func loadData(completion: (() -> Void)? = nil) {
        StoreWidgetOwnerService.shared.load(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let settings):
                    self.settings = settings
                    self.updateHeader()
                    self.tableView.reloadData()
                case .failure(let error):
                    self.showErrorWithRetry(error) { self.loadData(completion: completion) }
                }
                completion?()
            }
        }
    }

    /// The wash and the widget's own icon and color over the page (2026-12-08)
    private let chrome = RichListChrome(compactTitle: "Your Store Widget")

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    private var headerText: String {
        """
        Your store's app, inside FavCircles. Customers add your widget, pin it to the FavCircles icon, \
        and press and hold the icon to reach you in one tap: points, specials, where to find you.

        \(StoreWidgetEditorCopy.accessLine(settings?.access))
        """
    }

    /// Rich: the big title over the explanation, in the widget's icon and color
    private func updateHeader() {
        guard chrome.isRich else {
            tableView.tableHeaderView = headerView()
            return
        }
        let hex = config?.accentHex ?? ""
        let tint = hex.isEmpty ? RichStyle.Tint.blue : UIColor(hex: hex)
        chrome.hero.configure(title: "Your Store Widget", subtitle: headerText,
                              symbol: config?.symbolName ?? "app.badge", tint: tint)
        chrome.heroDidChange()
    }

    private func headerView() -> UIView {
        let label = UILabel()
        label.numberOfLines = 0
        label.font = .preferredFont(forTextStyle: .subheadline)
        label.textColor = .secondaryLabel
        label.text = headerText
        let container = UIView(frame: CGRect(x: 0, y: 0, width: view.bounds.width, height: 10))
        label.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(label)
        NSLayoutConstraint.activate([
            label.topAnchor.constraint(equalTo: container.topAnchor, constant: 16),
            label.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 20),
            label.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -20),
            label.bottomAnchor.constraint(equalTo: container.bottomAnchor, constant: -4)
        ])
        let size = container.systemLayoutSizeFitting(CGSize(width: view.bounds.width, height: 0),
                                                     withHorizontalFittingPriority: .required,
                                                     verticalFittingPriority: .fittingSizeLevel)
        container.frame.size.height = size.height
        return container
    }

    // MARK: - Saving

    private func save(_ fields: [String: Any]) {
        guard canEdit else { return presentUpgrade() }
        StoreWidgetOwnerService.shared.update(venueId: venueId, fields) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let updated):
                    // A PUT may answer with just the config; keep the rest
                    self.settings = StoreWidgetOwnerSettings(
                        config: updated.config ?? self.settings?.config,
                        suggestedSlug: updated.suggestedSlug ?? self.settings?.suggestedSlug,
                        members: updated.members ?? self.settings?.members,
                        access: updated.access ?? self.settings?.access,
                        circles: updated.circles ?? self.settings?.circles,
                        installUrl: updated.installUrl ?? self.settings?.installUrl)
                    self.updateHeader()
                    self.tableView.reloadData()
                case .failure(let error):
                    if case .httpError(let status, _) = error, status == 402 || status == 403 {
                        self.presentUpgrade()
                    } else {
                        self.showError(error)
                    }
                    self.tableView.reloadData()
                }
            }
        }
    }

    private func presentUpgrade() {
        let paywall = OwnerPaywallViewController()
        paywall.venueId = venueId
        paywall.onSubscribed = { [weak self] in self?.loadData() }
        navigationController?.pushViewController(paywall, animated: true)
    }

    // MARK: - Actions

    private func editTagline() {
        AlertPresenter.showTextInput(
            title: "Tagline",
            message: "One line under your name, e.g. \u{201C}ATV parts, gear and rides\u{201D}.",
            placeholder: "Points, specials and more",
            initialText: config?.tagline,
            from: self
        ) { [weak self] text in
            let line = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            self?.save(["tagline": String(line.prefix(80))])
        }
    }

    private func pick(_ title: String, choices: [StoreWidgetEditorCopy.Choice], key: String) {
        AlertPresenter.showActionSheet(
            title: title,
            actions: choices.map { choice in
                (title: choice.title, style: .default, handler: { [weak self] in self?.save([key: choice.value]) })
            },
            from: self
        )
    }

    private func editAddress() {
        AlertPresenter.showTextInput(
            title: "Widget web address",
            message: "api.favcircles.com/app/widget/store-\u{2026} \u{2014} letters, numbers and dashes.",
            placeholder: "yourstore",
            initialText: slug,
            autocapitalization: .none,
            from: self
        ) { [weak self] text in
            guard let self else { return }
            guard let slug = StoreWidgetEditorCopy.normalizedSlug(text ?? "") else {
                return self.showError("Use 2 to 30 lowercase letters, numbers or dashes.")
            }
            self.save(["slug": slug])
        }
    }

    private enum CircleRow: Int, CaseIterable {
        case events, rides
        var key: String { self == .events ? "eventsCircleId" : "ridesCircleId" }
        var title: String { self == .events ? "Find us at" : "Places to ride" }
        var emptyMessage: String {
            self == .events
                ? "Make a public circle of the shows, events or places you'll be at, then pick it here."
                : "Make a public circle of the trails and riding areas you recommend, then pick it here."
        }
        var message: String {
            self == .events
                ? "The public places in this circle show as \u{201C}Find us at\u{201D} on your widget."
                : "Riders pick from these places when they log a ride in their garage."
        }
    }

    private func chosenCircle(_ row: CircleRow) -> String? {
        row == .events ? config?.eventsCircleId : config?.ridesCircleId
    }

    private func pickCircle(_ row: CircleRow) {
        let circles = settings?.circles ?? []
        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = circles.map { circle in
            (title: circle.name, style: .default, handler: { [weak self] in self?.save([row.key: circle.id]) })
        }
        if chosenCircle(row) != nil {
            actions.append((title: "None", style: .destructive, handler: { [weak self] in self?.save([row.key: NSNull()]) }))
        }
        AlertPresenter.showActionSheet(
            title: row.title,
            message: circles.isEmpty ? row.emptyMessage : row.message,
            actions: actions,
            from: self
        )
    }

    private func addShopLink() {
        guard shopLinks.count < 6 else { return showError("Up to 6 shop links.") }
        AlertPresenter.showMultiFieldInput(
            title: "Add a shop link",
            fields: [("Title, e.g. Shop parts", .default, nil), ("Web address", .URL, nil)],
            confirmTitle: "Add",
            from: self
        ) { [weak self] values in
            guard let self else { return }
            guard let link = StoreWidgetEditorCopy.shopLink(title: values.first ?? nil, url: values.count > 1 ? values[1] : nil) else {
                return self.showError("Add a short title and a web address like knightatv.com.")
            }
            self.saveShopLinks(self.shopLinks + [link])
        }
    }

    private func saveShopLinks(_ links: [StoreWidgetOwnerSettings.ShopLink]) {
        save(["shopLinks": links.map { ["title": $0.title, "url": $0.url] }])
    }

    private func shareLink() {
        guard let url = installURL else { return }
        AnalyticsService.shared.logEvent("store_widget_link_shared", parameters: ["venue_id": venueId])
        let text = "Add \(venueName) to FavCircles: points, specials and where to find us, one tap from your Home Screen."
        let sheet = UIActivityViewController(activityItems: [text, url], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        present(sheet, animated: true)
    }

    private func showQR() {
        guard let url = installURL, let qr = QRCodeRenderer.image(for: url.absoluteString) else { return }
        let image = QRCodeRenderer.withLogo(qr)
        let viewer = UIViewController()
        viewer.view.backgroundColor = .systemBackground
        viewer.title = "Scan to add \(venueName)"
        let imageView = UIImageView(image: image)
        imageView.contentMode = .scaleAspectFit
        imageView.translatesAutoresizingMaskIntoConstraints = false
        let caption = UILabel()
        caption.text = "Print it for your counter, booth or receipts. Scanning opens your widget, or the App Store with your widget waiting."
        caption.numberOfLines = 0
        caption.textAlignment = .center
        caption.font = .preferredFont(forTextStyle: .subheadline)
        caption.textColor = .secondaryLabel
        caption.translatesAutoresizingMaskIntoConstraints = false
        viewer.view.addSubview(imageView)
        viewer.view.addSubview(caption)
        NSLayoutConstraint.activate([
            imageView.centerXAnchor.constraint(equalTo: viewer.view.centerXAnchor),
            imageView.topAnchor.constraint(equalTo: viewer.view.safeAreaLayoutGuide.topAnchor, constant: 32),
            imageView.widthAnchor.constraint(equalTo: viewer.view.widthAnchor, multiplier: 0.75),
            imageView.heightAnchor.constraint(equalTo: imageView.widthAnchor),
            caption.topAnchor.constraint(equalTo: imageView.bottomAnchor, constant: 20),
            caption.leadingAnchor.constraint(equalTo: viewer.view.leadingAnchor, constant: 28),
            caption.trailingAnchor.constraint(equalTo: viewer.view.trailingAnchor, constant: -28)
        ])
        viewer.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .action, primaryAction: UIAction { [weak viewer] _ in
            let sheet = UIActivityViewController(activityItems: [image], applicationActivities: nil)
            viewer?.present(sheet, animated: true)
        })
        let nav = UINavigationController(rootViewController: viewer)
        viewer.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak nav] _ in
            nav?.dismiss(animated: true)
        })
        present(nav, animated: true)
    }

    private func preview() {
        guard let slug = config?.slug else { return }
        // Opens the real widget, the way a customer sees it (and adds it for the owner)
        NotificationCenter.default.post(name: .navigateToHomeWidget, object: "store-\(slug)")
    }
}

// MARK: - Table

extension StoreWidgetEditViewController: UITableViewDataSource, UITableViewDelegate {
    func numberOfSections(in tableView: UITableView) -> Int { settings == nil ? 0 : Section.allCases.count }

    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        Section(rawValue: section)?.title
    }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        switch Section(rawValue: section) {
        case .widget: return isOn ? nil : "Off: no one can add it. Customers who already did keep it."
        case .findUs: return "Find us at: the shows, events and places you'll be at. Places to ride: the trails riders can pick when they log a ride."
        case .shows: return "Rider garage lets customers keep a build log and ride log for their vehicles. Rider builds shows the builds they share; remove any from the build's menu."
        case .share: return "The link and QR walk customers through it: get FavCircles, add your widget, pin it to the icon, press and hold."
        default: return nil
        }
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        switch Section(rawValue: section) {
        case .widget: return WidgetRow.allCases.count
        case .shows: return ShowRow.allCases.count
        case .findUs: return CircleRow.allCases.count
        case .shop: return shopLinks.count + 1
        case .share: return isOn ? ShareRow.allCases.count : 1
        case nil: return 0
        }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = makeCell(indexPath)
        richStyle(cell, at: indexPath)
        return cell
    }

    /// Rich: a colored tile on every row and the card over the wash
    private func richStyle(_ cell: UITableViewCell, at indexPath: IndexPath) {
        guard chrome.isRich, let section = Section(rawValue: indexPath.section) else { return }
        typealias T = RichStyle.Tint
        let tile: (String, UIColor)
        switch section {
        case .widget:
            switch WidgetRow(rawValue: indexPath.row) {
            case .enabled: tile = ("power", isOn ? T.green : T.gray)
            case .tagline: tile = ("text.quote", T.blue)
            case .color: tile = ("paintpalette.fill", T.pink)
            case .icon: tile = (config?.symbolName ?? "storefront.fill", T.purple)
            default: tile = ("link", T.indigo)
            }
        case .shows:
            switch ShowRow(rawValue: indexPath.row) {
            case .points: tile = ("star.circle.fill", T.yellow)
            case .specials: tile = ("megaphone.fill", T.orange)
            case .events: tile = ("calendar", T.purple)
            case .shop: tile = ("bag.fill", T.green)
            case .redeem: tile = ("ticket.fill", T.pink)
            case .alerts: tile = ("bell.fill", T.red)
            case .garage: tile = ("wrench.and.screwdriver.fill", T.indigo)
            default: tile = ("photo.stack.fill", T.teal)
            }
        case .findUs: tile = ("circle.grid.2x2.fill", T.teal)
        case .shop: tile = indexPath.row < shopLinks.count ? ("bag.fill", T.green) : ("plus", T.blue)
        case .share:
            switch isOn ? ShareRow(rawValue: indexPath.row) : nil {
            case .members: tile = ("person.2.fill", T.purple)
            case .shareLink: tile = ("square.and.arrow.up", T.blue)
            case .showQR: tile = ("qrcode", T.indigo)
            case .preview: tile = ("eye.fill", T.teal)
            case nil: tile = ("info.circle.fill", T.gray)
            }
        }
        if var content = cell.contentConfiguration as? UIListContentConfiguration {
            VenueRichRows.style(cell, &content, symbol: tile.0, tint: tile.1)
            cell.contentConfiguration = content
        } else {
            cell.applyRichSettingsStyle(symbol: tile.0, tint: tile.1)
        }
    }

    private func makeCell(_ indexPath: IndexPath) -> UITableViewCell {
        switch Section(rawValue: indexPath.section) {
        case .widget:
            let row = WidgetRow(rawValue: indexPath.row)
            if row == .enabled {
                let cell = tableView.dequeueReusableCell(withIdentifier: "SwitchCell", for: indexPath) as! SwitchTableViewCell
                cell.configure(title: "Widget on", isOn: isOn) { [weak self] on in self?.save(["enabled": on]) }
                return cell
            }
            let cell = valueCell(indexPath)
            var content = UIListContentConfiguration.valueCell()
            switch row {
            case .tagline:
                content.text = "Tagline"
                content.secondaryText = config?.tagline?.isEmpty == false ? config?.tagline : "Add one"
            case .color:
                content.text = "Color"
                content.secondaryText = StoreWidgetEditorCopy.title(forColor: config?.accentHex)
            case .icon:
                content.text = "Icon"
                content.secondaryText = StoreWidgetEditorCopy.title(forIcon: config?.symbolName)
                content.image = UIImage(systemName: config?.symbolName ?? "storefront.fill")
            case .address:
                content.text = "Web address"
                content.secondaryText = slug.map { "store-\($0)" } ?? "Choose one"
            default: break
            }
            cell.contentConfiguration = content
            return cell
        case .shows:
            let row = ShowRow(rawValue: indexPath.row)!
            let cell = tableView.dequeueReusableCell(withIdentifier: "SwitchCell", for: indexPath) as! SwitchTableViewCell
            cell.configure(title: row.title, isOn: value(row)) { [weak self] on in
                guard let self else { return }
                var next = self.sections
                switch row {
                case .points: next.points = on
                case .specials: next.specials = on
                case .events: next.events = on
                case .shop: next.shop = on
                case .redeem: next.redeem = on
                case .alerts: next.alerts = on
                case .garage: next.garage = on
                case .builds: next.builds = on
                }
                self.save(["sections": next.asBody])
            }
            return cell
        case .findUs:
            let cell = valueCell(indexPath)
            var content = UIListContentConfiguration.valueCell()
            let circleRow = CircleRow(rawValue: indexPath.row) ?? .events
            content.text = circleRow.title
            let chosen = settings?.circles?.first { $0.id == chosenCircle(circleRow) }
            content.secondaryText = chosen?.name ?? "None"
            cell.contentConfiguration = content
            return cell
        case .shop:
            let cell = valueCell(indexPath)
            var content = UIListContentConfiguration.subtitleCell()
            if indexPath.row < shopLinks.count {
                let link = shopLinks[indexPath.row]
                content.text = link.title
                content.secondaryText = link.url
                content.image = UIImage(systemName: "bag")
                cell.accessoryType = .none
            } else {
                content.text = "Add a link"
                content.textProperties.color = Constants.Colors.primary
                content.image = UIImage(systemName: "plus.circle")
            }
            cell.contentConfiguration = content
            return cell
        case .share:
            let cell = valueCell(indexPath)
            var content = UIListContentConfiguration.valueCell()
            switch ShareRow(rawValue: indexPath.row) {
            case .members:
                content.text = StoreWidgetEditorCopy.membersLine(settings?.members)
                content.image = UIImage(systemName: "person.2")
                cell.accessoryType = .none
                cell.selectionStyle = .none
            case .shareLink:
                content.text = "Share the link"
                content.image = UIImage(systemName: "square.and.arrow.up")
            case .showQR:
                content.text = "Show QR code"
                content.image = UIImage(systemName: "qrcode")
            case .preview:
                content.text = "See it as a customer"
                content.image = UIImage(systemName: "eye")
            case nil: break
            }
            if !isOn {
                content.text = "Turn the widget on to share it"
                content.image = UIImage(systemName: "info.circle")
                cell.selectionStyle = .none
                cell.accessoryType = .none
            }
            cell.contentConfiguration = content
            return cell
        case nil:
            return UITableViewCell()
        }
    }

    private func valueCell(_ indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "Cell", for: indexPath)
        cell.accessoryType = .disclosureIndicator
        cell.selectionStyle = .default
        return cell
    }

    private func value(_ row: ShowRow) -> Bool {
        switch row {
        case .points: return sections.points
        case .specials: return sections.specials
        case .events: return sections.events
        case .shop: return sections.shop
        case .redeem: return sections.redeem
        case .alerts: return sections.alerts
        case .garage: return sections.garage
        case .builds: return sections.builds
        }
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        switch Section(rawValue: indexPath.section) {
        case .widget:
            switch WidgetRow(rawValue: indexPath.row) {
            case .tagline: editTagline()
            case .color: pick("Color", choices: StoreWidgetEditorCopy.colors, key: "accentHex")
            case .icon: pick("Icon", choices: StoreWidgetEditorCopy.icons, key: "symbolName")
            case .address: editAddress()
            default: break
            }
        case .findUs:
            pickCircle(CircleRow(rawValue: indexPath.row) ?? .events)
        case .shop:
            if indexPath.row >= shopLinks.count { addShopLink() }
        case .share:
            guard isOn else { return }
            switch ShareRow(rawValue: indexPath.row) {
            case .shareLink: shareLink()
            case .showQR: showQR()
            case .preview: preview()
            default: break
            }
        default: break
        }
    }

    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        guard Section(rawValue: indexPath.section) == .shop, indexPath.row < shopLinks.count else { return nil }
        let remove = UIContextualAction(style: .destructive, title: "Remove") { [weak self] _, _, done in
            guard let self else { return done(false) }
            var links = self.shopLinks
            links.remove(at: indexPath.row)
            self.saveShopLinks(links)
            done(true)
        }
        return UISwipeActionsConfiguration(actions: [remove])
    }
}
