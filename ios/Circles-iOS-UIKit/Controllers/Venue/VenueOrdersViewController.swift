import UIKit

/// The store's order-ahead orders (Business, 2026-10-20): New (accept with a
/// ready time, or decline), Accepted (mark ready), Ready (picked up). Oldest
/// first, refreshed every 20 s and whenever an order push arrives. Paid at
/// the counter, so the estimate is a guide, not a charge.
final class VenueOrdersViewController: BaseViewController {

    override var enablesPullToRefresh: Bool { true }
    override var reloadsDataOnAppear: Bool { true }

    static let ordersChanged = Notification.Name.venueOrdersChanged

    private let venueId: String
    private var orders: [StoreOrder] = []
    private var poller: Timer?
    private var observer: NSObjectProtocol?
    private let chrome = RichListChrome(compactTitle: "Orders")
    private var storeName: String?

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.separatorStyle = .none
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 110
        table.sectionFooterHeight = UITableView.automaticDimension
        table.contentInset.bottom = 24
        return table
    }()

    init(venueId: String) {
        self.venueId = venueId
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }

    override func viewDidLoad() {
        super.viewDidLoad()
        if navigationController?.viewControllers.first === self {
            navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        }
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "History", primaryAction: UIAction { [weak self] _ in self?.showHistory() })
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        tableView.register(VenueDetailCardCell.self, forCellReuseIdentifier: VenueDetailCardCell.reuseId)
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        tableView.refreshControl = refreshControl
        chrome.install(in: self, tableView: tableView)
        chrome.hero.configure(title: "Orders", subtitle: nil, symbol: "bag.fill", tint: RichStyle.Tint.orange)
        observer = NotificationCenter.default.addObserver(forName: Self.ordersChanged, object: nil, queue: .main) { [weak self] _ in
            self?.loadData()
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        poller?.invalidate()
        poller = nil
    }

    override func loadData(completion: (() -> Void)? = nil) {
        OrderService.shared.storeOrders(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { completion?(); return }
                switch result {
                case .success(let orders):
                    self.orders = orders
                    self.renderHero()
                    self.tableView.reloadData()
                case .failure(let error):
                    self.showError(error.serverMessage ?? "Couldn\u{2019}t load orders.")
                }
                self.poller?.invalidate()
                self.poller = Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in
                    if self?.view.window != nil { self?.loadData() }
                }
                completion?()
            }
        }
    }

    /// The store's name and what's open
    private func renderHero() {
        // The name stays once seen, so the header doesn't flip when the list empties
        if let name = orders.first?.venueName { storeName = name }
        chrome.hero.configure(title: storeName ?? "Orders",
                              subtitle: VenueListCopy.ordersSummary(new: orders(in: 0).count, accepted: orders(in: 1).count,
                                                                    ready: orders(in: 2).count),
                              symbol: "bag.fill", tint: RichStyle.Tint.orange)
        chrome.heroDidChange()
    }

    // New · Accepted · Ready
    private static let groups: [(status: String, title: String)] = [("placed", "New"), ("accepted", "Accepted"), ("ready", "Ready for pickup")]
    private static let groupSymbols: [(symbol: String, tone: VenueListCopy.Tone)] = [("bell.badge.fill", .new), ("flame.fill", .active), ("checkmark.seal.fill", .ready)]
    private func orders(in section: Int) -> [StoreOrder] { orders.filter { $0.status == Self.groups[section].status } }

    // MARK: - Actions

    private func actions(for order: StoreOrder, from view: UIView) {
        var actions: [(title: String, style: UIAlertAction.Style, handler: () -> Void)] = []
        // A web guest left a phone number; the counter may need to call about the order
        if let phone = order.customer?.phone, let url = URL(string: "tel:\(phone.filter { $0.isNumber || $0 == "+" })") {
            actions.append((title: "Call \(phone)", style: .default, handler: { UIApplication.shared.open(url) }))
        }
        switch order.status {
        case "placed":
            actions.append((title: "Accept\u{2026}", style: .default, handler: { [weak self] in self?.chooseReadyTime(order, from: view) }))
            actions.append((title: "Ready now", style: .default, handler: { [weak self] in self?.act(order, .ready) }))
            actions.append((title: "Decline\u{2026}", style: .destructive, handler: { [weak self] in self?.decline(order) }))
        case "accepted":
            actions.append((title: "Mark ready", style: .default, handler: { [weak self] in self?.act(order, .ready) }))
            actions.append((title: "Picked up", style: .default, handler: { [weak self] in self?.act(order, .picked_up) }))
            actions.append((title: "Cancel the order\u{2026}", style: .destructive, handler: { [weak self] in self?.decline(order) }))
        case "ready":
            actions.append((title: "Picked up", style: .default, handler: { [weak self] in self?.act(order, .picked_up) }))
        default:
            return
        }
        let message = [order.summary, OrderCardCheckRules.cardLine(order.card)].compactMap { $0 }.joined(separator: "\n")
        AlertPresenter.showActionSheet(title: "\(order.customerName)\u{2019}s order", message: message, actions: actions, from: self, sourceView: view)
    }

    private func chooseReadyTime(_ order: StoreOrder, from view: UIView) {
        let minutes = [10, 15, 20, 30, 45, 60]
        AlertPresenter.showActionSheet(
            title: "Ready in\u{2026}", message: order.pickup.asap ? "They asked for as soon as possible." : "They asked for \(OrderStatusViewController.timeText(order.pickup.at) ?? "a set time").",
            actions: minutes.map { m in (title: "\(m) minutes", style: .default, handler: { [weak self] in self?.act(order, .accept, readyIn: m) }) },
            from: self, sourceView: view)
    }

    private func decline(_ order: StoreOrder) {
        AlertPresenter.showTextInput(title: "Tell \(order.customerName) why", message: "They\u{2019}re told right away.",
                                     placeholder: "Sold out of the special, closing early\u{2026}", confirmTitle: "Decline", from: self) { [weak self] reason in
            self?.act(order, .decline, reason: reason)
        }
    }

    private func act(_ order: StoreOrder, _ action: OrderService.StoreAction, readyIn: Int? = nil, reason: String? = nil) {
        OrderService.shared.act(venueId: venueId, orderId: order.orderId, action: action, readyInMinutes: readyIn, reason: reason) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success:
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    self.loadData()
                case .failure(let error):
                    self.showError(error.serverMessage ?? "Couldn\u{2019}t update that order.")
                    self.loadData()
                }
            }
        }
    }

    private func showHistory() {
        OrderService.shared.storeOrders(venueId: venueId, history: true) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                let done = ((try? result.get()) ?? []).filter { !$0.isOpen }.prefix(20)
                let text = done.isEmpty ? "No finished orders yet." : done.map { o in
                    "\(OrderStatusViewController.timeText(o.createdAt) ?? "") \u{00B7} \(o.customerName) \u{00B7} \(o.statusLabel)\n\(o.summary)"
                }.joined(separator: "\n\n")
                AlertPresenter.showInfo(title: "Recent orders", message: text, from: self)
            }
        }
    }
}

extension VenueOrdersViewController: UITableViewDataSource, UITableViewDelegate {
    func numberOfSections(in tableView: UITableView) -> Int { Self.groups.count }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        max(section == 0 ? 1 : 0, orders(in: section).count)
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        let count = orders(in: section).count
        guard section == 0 || count > 0 else { return nil }
        return RichSectionHeader(title: "\(Self.groups[section].title)\(count > 0 ? " (\(count))" : "")",
                                 symbol: Self.groupSymbols[section].symbol, tint: Self.groupSymbols[section].tone.tint)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        section == 0 || !orders(in: section).isEmpty ? RichSectionHeader.height : .leastNonzeroMagnitude
    }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        section == 0 && orders(in: 0).isEmpty == false ? "Answer within 30 minutes or the order expires and the customer is told." : nil
    }

    func tableView(_ tableView: UITableView, heightForFooterInSection section: Int) -> CGFloat {
        section == 0 && !orders(in: 0).isEmpty ? UITableView.automaticDimension : .leastNonzeroMagnitude
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let list = orders(in: indexPath.section)
        guard indexPath.row < list.count else {
            let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
            var card = RichRowCard(title: "No new orders")
            card.subtitle = "New orders show here, with a push and an email to you and your managers."
            card.leading = .symbol("tray", RichStyle.Tint.gray)
            card.trailing = .none
            cell.configure(card)
            cell.selectionStyle = .none
            return cell
        }
        let o = list[indexPath.row]
        let cell = tableView.dequeueReusableCell(withIdentifier: VenueDetailCardCell.reuseId, for: indexPath) as! VenueDetailCardCell
        let group = Self.groupSymbols[indexPath.section]
        var card = VenueDetailCardCell.Model(title: o.customerName, leading: .symbol(group.symbol, group.tone.tint))
        if let pill = VenueListCopy.orderPill(o.status) { card.pill = (pill.text, pill.tone.tint) }
        var chips: [RichChip] = []
        if o.test == true { chips.append(RichChip("TEST", symbol: "hammer.fill", tint: RichStyle.Tint.purple)) }
        else if o.isWeb { chips.append(RichChip("Web", symbol: "globe", tint: RichStyle.Tint.indigo)) }
        chips.append(o.pickup.asap
            ? RichChip("ASAP", symbol: "bolt.fill", tint: RichStyle.Tint.orange)
            : RichChip("Pickup \(OrderStatusViewController.timeText(o.pickup.at) ?? "")", symbol: "clock", tint: RichStyle.Tint.blue))
        card.chips = chips
        // Every item on its own line, with its note: what the counter makes
        card.body = VenueListCopy.orderItems(o)
        var notes: [String] = []
        if o.test == true && o.isWeb { notes.append("Web order") }
        if o.status == "accepted", let ready = OrderStatusViewController.timeText(o.readyAt) { notes.append("Ready by \(ready)") }
        if let note = o.note { notes.append("Note: \(note)") }
        if let paid = OrderPaymentMath.teamLine(o.payment) { notes.append(paid) }
        else if let est = OrderCart.estimateText(total: o.estimate, partial: o.estimateIsPartial) { notes.append("\(est) at the counter") }
        // The card they added (checked for $0, not charged): match it at pickup
        if let cardLine = OrderCardCheckRules.cardLine(o.card) { notes.append(cardLine) }
        card.footnote = notes.isEmpty ? nil : notes.joined(separator: "\n")
        card.value = VenueListCopy.orderAmount(o).map { ($0, Constants.Colors.label) }
        cell.configure(card)
        cell.selectionStyle = .default
        return cell
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let list = orders(in: indexPath.section)
        guard indexPath.row < list.count, let cell = tableView.cellForRow(at: indexPath) else { return }
        actions(for: list[indexPath.row], from: cell)
    }
}

/// Order ahead on/off, the usual prep time and a line for customers (Business)
final class VenueOrderingSettingsViewController: BaseViewController {

    override var showsLoadingIndicator: Bool { false }
    override var loadsDataOnViewDidLoad: Bool { false }

    var onSaved: ((StoreOrdering) -> Void)?
    /// The menu was added or changed from here (Wes, 2026-12-05: "there should be a button here to add your menu items")
    var onMenuSaved: ((VenueStorefront) -> Void)?

    private let venueId: String
    private var ordering: StoreOrdering
    private var hasMenu: Bool
    private var menu: StorefrontMenu?
    private let websiteMenuURL: String?
    private lazy var menuButton = hasMenu ? UIButton.secondaryButton(title: "Edit your \(label.lowercased())") : UIButton.primaryButton(title: "Add your \(label.lowercased())")
    private lazy var noMenuHint = VenueFormLayout.hintLabel(
        "Add your full \(label.lowercased()) first; customers order from it. Photograph it, choose its PDF, read it from your website, or type it in.")
    private let label: String
    private let venueName: String
    private lazy var tryButton = UIButton.secondaryButton(title: "Try it as a customer")
    private lazy var tryHint = VenueFormLayout.hintLabel(
        "See it the way customers do: order from your menu, then accept it in Orders. Test orders are marked TEST and nobody is charged.")
    private lazy var pageButton = UIButton.secondaryButton(title: "Your ordering page")
    /// "Take payment online": the store's own Square (2026-12-05)
    private lazy var paymentsButton = UIButton.secondaryButton(title: "Take payment online")
    private let page: StorefrontOrderingPage?
    private let enabledSwitch = UISwitch()
    private let cardSwitch = UISwitch()
    private let leadStepper = UIStepper()
    private let leadLabel = UILabel()
    private lazy var noteField = VenueFormLayout.textField(placeholder: "Call if you\u{2019}re running late", text: ordering.note ?? "")
    private lazy var saveButton = UIButton.primaryButton(title: "Save")

    init(venueId: String, venueName: String, storefront: VenueStorefront?) {
        self.venueId = venueId
        self.venueName = venueName
        self.ordering = storefront?.ordering ?? StoreOrdering()
        self.menu = storefront?.menu
        self.label = storefront?.offeringsLabel ?? "Menu"
        self.hasMenu = !(storefront?.menu?.isEmpty ?? true)
        self.page = storefront?.orderingPage
        self.websiteMenuURL = storefront?.actions?.menu
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Online ordering"
        view.backgroundColor = Constants.Colors.background
        let stack = VenueFormLayout.install(in: view)
        stack.addArrangedSubview(VenueFormLayout.hintLabel(
            "Customers order from your full menu in the app and pick up at the counter. They pay you there, as usual: FavCircles takes no cut and handles no payments."))
        enabledSwitch.isOn = ordering.enabled
        enabledSwitch.isEnabled = hasMenu || ordering.enabled
        stack.addArrangedSubview(VenueFormLayout.toggleRow("Take orders in the app", enabledSwitch))
        noMenuHint.isHidden = hasMenu
        stack.addArrangedSubview(noMenuHint)
        menuButton.setImage(UIImage(systemName: hasMenu ? "list.bullet.rectangle" : "doc.text.viewfinder"), for: .normal)
        menuButton.addTarget(self, action: #selector(menuTapped), for: .touchUpInside)
        stack.addArrangedSubview(menuButton)
        leadStepper.minimumValue = 5
        leadStepper.maximumValue = 120
        leadStepper.stepValue = 5
        leadStepper.value = Double(ordering.leadMinutes)
        leadStepper.addTarget(self, action: #selector(leadChanged), for: .valueChanged)
        leadLabel.font = .systemFont(ofSize: 16)
        let leadRow = UIStackView(arrangedSubviews: [leadLabel, UIView(), leadStepper])
        leadRow.alignment = .center
        stack.addArrangedSubview(VenueFormLayout.field("Usual prep time", leadRow,
            hint: VenueFormLayout.hintLabel("The earliest pickup customers can choose. You set the actual ready time when you accept each order.")))
        stack.addArrangedSubview(VenueFormLayout.field("A line for customers (optional)", noteField))
        // "Require a card to order" (2026-12-04): shown only where the server
        // offers it (a super-user during the test period), or while it's on
        if ordering.cardCheck?.available == true || ordering.requireCard {
            cardSwitch.isOn = ordering.requireCard
            cardSwitch.isEnabled = ordering.cardCheck?.available == true || ordering.requireCard
            stack.addArrangedSubview(VenueFormLayout.toggleRow("Require a card to order", cardSwitch))
            stack.addArrangedSubview(VenueFormLayout.hintLabel(
                "Customers add a card with Apple Pay or on your web page. It\u{2019}s checked for $0 and never charged; they still pay you at the counter. You see their name and card (Visa \u{2022}\u{2022}4242) on each order, which stops prank orders."))
        }
        saveButton.addTarget(self, action: #selector(saveTapped), for: .touchUpInside)
        stack.addArrangedSubview(saveButton)
        stack.addArrangedSubview(VenueFormLayout.hintLabel(
            "Want customers to pay when they order? Connect your Square account and the money goes straight to it."))
        paymentsButton.setImage(UIImage(systemName: "creditcard"), for: .normal)
        paymentsButton.addTarget(self, action: #selector(paymentsTapped), for: .touchUpInside)
        stack.addArrangedSubview(paymentsButton)
        // Shown once there's a menu, including one just added from here
        stack.addArrangedSubview(tryHint)
        tryButton.setImage(UIImage(systemName: "bag"), for: .normal)
        tryButton.addTarget(self, action: #selector(tryTapped), for: .touchUpInside)
        stack.addArrangedSubview(tryButton)
        tryHint.isHidden = !hasMenu
        tryButton.isHidden = !hasMenu
        if page != nil {
            stack.addArrangedSubview(VenueFormLayout.hintLabel(
                "Customers without the app order from your web page, with the same menu and the same Orders list. Link it from your website or social pages."))
            pageButton.setImage(UIImage(systemName: "globe"), for: .normal)
            pageButton.addTarget(self, action: #selector(pageTapped), for: .touchUpInside)
            stack.addArrangedSubview(pageButton)
        }
        leadChanged()
    }

    @objc private func paymentsTapped() {
        navigationController?.pushViewController(VenuePaymentsViewController(venueId: venueId, venueName: venueName), animated: true)
    }

    /// The full menu editor (scan photos or a PDF, read the website, or type it)
    @objc private func menuTapped() {
        let editor = VenueMenuEditorViewController(venueId: venueId, label: label, menu: menu)
        editor.websiteMenuURL = websiteMenuURL
        editor.onSaved = { [weak self] fresh in
            guard let self else { return }
            self.menu = fresh.menu
            self.hasMenu = !(fresh.menu?.isEmpty ?? true)
            self.enabledSwitch.isEnabled = self.hasMenu || self.enabledSwitch.isOn
            self.noMenuHint.isHidden = self.hasMenu
            self.tryHint.isHidden = !self.hasMenu
            self.tryButton.isHidden = !self.hasMenu
            self.menuButton.setTitle(self.hasMenu ? "Edit your \(self.label.lowercased())" : "Add your \(self.label.lowercased())", for: .normal)
            self.onMenuSaved?(fresh)
        }
        navigationController?.pushViewController(editor, animated: true)
    }

    @objc private func pageTapped() {
        let vc = VenueOrderPageViewController(venueId: venueId, venueName: venueName, page: page, orderingOn: enabledSwitch.isOn)
        navigationController?.pushViewController(vc, animated: true)
    }

    /// The owner orders from their own menu (marked TEST), then sees it in Orders
    @objc private func tryTapped() {
        guard let menu, !menu.isEmpty else { return }
        var settings = StoreOrdering(enabled: true, leadMinutes: Int(leadStepper.value), note: ordering.note,
                                     requireCard: ordering.cardCheck?.working == true)
        // With the card switch on, the test order runs the card check too
        settings.cardPublishableKey = ordering.cardCheck?.publishableKey
        settings.applePayMerchantId = ordering.cardCheck?.applePayMerchantId
        // Taking payment online: the test order is paid the same way (a real
        // card on the store's own Square; declined or cancelled releases it)
        if let payment = ordering.payment, payment.isOnline {
            settings.payment = payment
            settings.requireCard = false
        }
        let menuVC = PlaceMenuViewController(menu: menu, label: label, placeName: venueName,
                                             ordering: settings, venueId: venueId, testOrder: true)
        let nav = UINavigationController(rootViewController: menuVC)
        nav.modalPresentationStyle = .pageSheet
        present(nav, animated: true)
    }

    @objc private func leadChanged() {
        leadLabel.text = "\(Int(leadStepper.value)) minutes"
    }

    @objc private func saveTapped() {
        var next = StoreOrdering(enabled: enabledSwitch.isOn, leadMinutes: Int(leadStepper.value),
                                 note: (noteField.text ?? "").trimmingCharacters(in: .whitespaces).isEmpty ? nil : noteField.text,
                                 requireCard: cardSwitch.isOn)
        // Sent only when this person may change it (OrderService.saveOrdering);
        // turning it off is always allowed
        if ordering.cardCheck?.available == true || (ordering.requireCard && !cardSwitch.isOn) {
            next.cardCheck = OrderCardCheckSetting(available: true, on: cardSwitch.isOn, working: false)
        }
        let loading = AlertPresenter.showLoading(message: "Saving\u{2026}", from: self)
        OrderService.shared.saveOrdering(venueId: venueId, next) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self else { return }
                    switch result {
                    case .success(let saved):
                        self.onSaved?(saved)
                        self.navigationController?.popViewController(animated: true)
                    case .failure(let error):
                        self.showError(error.serverMessage ?? "Couldn\u{2019}t save. Try again.")
                    }
                }
            }
        }
    }
}
