import UIKit

/// The customer's order-ahead orders (2026-10-28): the open ones first, then
/// what came before. Each row opens the order's status. Before this the
/// status was reachable only right after placing and from the store's push.
///
/// Finished orders can be hidden (Wes, 2026-12-08): swipe one, or "Clear
/// earlier orders". Hiding is only a mark on the order — the store's record,
/// the receipt and points stay — and "Show hidden orders" lists them with a
/// swipe to bring each back. Open orders can't be hidden.
final class MyOrdersViewController: BaseViewController {

    /// The hidden list, pushed from "Show hidden orders"
    private let showsHidden: Bool

    init(showsHidden: Bool = false) {
        self.showsHidden = showsHidden
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var enablesPullToRefresh: Bool { true }
    override var reloadsDataOnAppear: Bool { true }
    override var emptyStateMessage: String? {
        showsHidden ? "No hidden orders." : "No orders yet. Order ahead from a store's menu and it shows here."
    }

    /// The empty screen's way forward (2026-11-02: never a dead end)
    override var emptyStateActionTitle: String? { showsHidden ? nil : NextStep.explore.title }
    override func emptyStateActionTapped() {
        if presentingViewController != nil, navigationController?.viewControllers.first === self {
            dismiss(animated: true) { NextStepNavigator.explore() }
        } else {
            NextStepNavigator.explore()
        }
    }

    private var open: [StoreOrder] = []
    private var past: [StoreOrder] = []
    private var hiddenCount = 0

    /// The rows under the lists: clear and show hidden
    private enum ActionRow { case clearEarlier, showHidden }
    private var actionRows: [ActionRow] {
        guard !showsHidden else { return [] }
        var rows: [ActionRow] = []
        if !past.isEmpty { rows.append(.clearEarlier) }
        if hiddenCount > 0 { rows.append(.showHidden) }
        return rows
    }

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 96
        table.separatorStyle = .none
        table.contentInset.bottom = 24
        return table
    }()
    private lazy var chrome = RichListChrome(compactTitle: showsHidden ? "Hidden Orders" : "My Orders")

    override func viewDidLoad() {
        super.viewDidLoad()
        title = showsHidden ? "Hidden Orders" : "My Orders"
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        configureHero()
        NotificationCenter.default.addObserver(self, selector: #selector(ordersChanged), name: VenueOrdersViewController.ordersChanged, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(hiddenOrdersChanged(_:)), name: .myOrdersHiddenChanged, object: nil)
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    private func configureHero() {
        chrome.hero.configure(title: showsHidden ? "Hidden Orders" : "My Orders",
                              subtitle: OrderListCopy.summary(open: open.count, earlier: past.count, hidden: showsHidden),
                              symbol: showsHidden ? "eye.slash.fill" : "bag.fill",
                              tint: showsHidden ? RichStyle.Tint.gray : RichStyle.Tint.orange)
        chrome.heroDidChange()
    }

    /// The status pill's color: under way, ready, done, or didn't happen
    private static func statusTint(_ status: String) -> UIColor {
        switch status {
        case "placed": return RichStyle.Tint.orange
        case "accepted": return RichStyle.Tint.blue
        case "ready": return RichStyle.Tint.green
        case "picked_up": return RichStyle.Tint.teal
        default: return RichStyle.Tint.gray
        }
    }

    override func setupRefreshControl() {
        tableView.refreshControl = refreshControl
    }

    @objc private func ordersChanged() { loadData() }

    override func loadData(completion: (() -> Void)? = nil) {
        OrderService.shared.mine(hidden: showsHidden) { [weak self] result in
            DispatchQueue.main.async {
                completion?()
                guard let self else { return }
                switch result {
                case .success(let mine):
                    self.apply(mine.orders, hiddenCount: mine.hiddenCount)
                case .failure(let error):
                    self.showError(error)
                }
            }
        }
    }

    private func apply(_ orders: [StoreOrder], hiddenCount: Int) {
        open = orders.filter { $0.isOpen }
        past = orders.filter { !$0.isOpen }
        self.hiddenCount = hiddenCount
        tableView.reloadData()
        configureHero()
        // All hidden is not "no orders": the way back stays on screen
        if orders.isEmpty && actionRows.isEmpty { showEmptyState() } else { hideEmptyState() }
    }

    private func orders(in section: Int) -> [StoreOrder] {
        switch section {
        case 0: return open
        case 1: return past
        default: return []
        }
    }

    private func setHidden(_ order: StoreOrder, hidden: Bool) {
        OrderService.shared.setHidden(order.orderId, hidden: hidden) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success:
                    self.loadData()
                    // The other list is now out of date
                    NotificationCenter.default.post(name: .myOrdersHiddenChanged, object: self)
                case .failure(let error):
                    self.showError(error)
                }
            }
        }
    }

    private func confirmClearEarlier() {
        let count = past.count
        showConfirmation(
            title: "Clear earlier orders?",
            message: "They're hidden from My Orders, not deleted: the store keeps its record and your receipts and points stay. Bring them back from Show hidden orders.",
            confirmTitle: count == 1 ? "Hide 1 order" : "Hide earlier orders"
        ) { [weak self] in
            OrderService.shared.hideEarlier { result in
                DispatchQueue.main.async {
                    guard let self else { return }
                    switch result {
                    case .success: self.loadData()
                    case .failure(let error): self.showError(error)
                    }
                }
            }
        }
    }

    @objc private func hiddenOrdersChanged(_ note: Notification) {
        if (note.object as AnyObject?) !== self { loadData() }
    }
}

extension MyOrdersViewController: UITableViewDataSource, UITableViewDelegate {
    // 0: open, 1: earlier (or hidden), 2: clear / show hidden
    func numberOfSections(in tableView: UITableView) -> Int { 3 }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 2 ? actionRows.count : orders(in: section).count
    }

    private func headerTitle(for section: Int) -> String? {
        guard section < 2, !orders(in: section).isEmpty else { return nil }
        if showsHidden { return section == 1 ? "Hidden" : "Open" }
        return section == 0 ? "Open" : "Earlier"
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        guard let title = headerTitle(for: section) else { return nil }
        return section == 0
            ? RichSectionHeader(title: title, symbol: "clock.fill", tint: RichStyle.Tint.orange)
            : RichSectionHeader(title: title, symbol: showsHidden ? "eye.slash.fill" : "checkmark.circle.fill", tint: RichStyle.Tint.teal)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        headerTitle(for: section) == nil ? 4 : RichSectionHeader.height
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        switch section {
        case 1 where showsHidden && !past.isEmpty:
            return "Swipe left on an order to show it in My Orders again."
        case 1 where !showsHidden && !past.isEmpty:
            return "Swipe left on an order to hide it. Open orders stay until they're done."
        default:
            return nil
        }
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        if indexPath.section == 2 {
            var card: RichRowCard
            switch actionRows[indexPath.row] {
            case .clearEarlier:
                card = RichRowCard(title: "Clear earlier orders")
                card.subtitle = "Hidden, not deleted: receipts and points stay"
                card.leading = .symbol("eye.slash.fill", RichStyle.Tint.gray)
                card.trailing = .none
            case .showHidden:
                card = RichRowCard(title: "Show hidden orders")
                card.leading = .symbol("eye.fill", RichStyle.Tint.blue)
                card.trailing = .value("\(hiddenCount)", Constants.Colors.secondaryLabel)
            }
            cell.configure(card)
            return cell
        }
        let o = orders(in: indexPath.section)[indexPath.row]
        var card = RichRowCard(title: o.venueName)
        let tint = Self.statusTint(o.status)
        card.leading = .symbol(o.isOpen ? "bag.fill" : "bag", o.isOpen ? tint : RichStyle.Tint.forKey(o.venueName))
        card.badge = (o.statusLabel.uppercased(), tint)
        card.subtitle = o.summary
        if o.test == true { card.chips.append(RichChip("Test", symbol: "hammer.fill", tint: RichStyle.Tint.purple)) }
        if !o.pickup.asap, let at = OrderStatusViewController.timeText(o.pickup.at) {
            card.chips.append(RichChip("Pickup \(at)", symbol: "clock", tint: RichStyle.Tint.blue))
        }
        card.footnote = OrderListCopy.footnote(status: o.status,
                                               readyTime: OrderStatusViewController.timeText(o.readyAt),
                                               placedTime: OrderStatusViewController.timeText(o.createdAt))
        if let amount = OrderListCopy.amount(paidCents: o.payment?.total, estimate: o.estimate) {
            card.trailing = .value(amount, Constants.Colors.label)
        }
        cell.configure(card)
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        if indexPath.section == 2 {
            switch actionRows[indexPath.row] {
            case .clearEarlier: confirmClearEarlier()
            case .showHidden: navigationController?.pushViewController(MyOrdersViewController(showsHidden: true), animated: true)
            }
            return
        }
        let o = orders(in: indexPath.section)[indexPath.row]
        navigationController?.pushViewController(OrderStatusViewController(order: o), animated: true)
    }

    /// Finished orders only: swipe to hide, or (on the hidden list) to show again
    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath)
        -> UISwipeActionsConfiguration? {
        guard indexPath.section == 1 else { return nil }
        let order = past[indexPath.row]
        let hide = !showsHidden
        let action = UIContextualAction(style: .normal, title: hide ? "Hide" : "Show") { [weak self] _, _, done in
            self?.setHidden(order, hidden: hide)
            done(true)
        }
        action.image = UIImage(systemName: hide ? "eye.slash" : "eye")
        action.backgroundColor = hide ? .systemGray : Constants.Colors.primary
        return UISwipeActionsConfiguration(actions: [action])
    }
}
