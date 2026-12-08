import UIKit

/// Manage Store → Bring a friend (Business, 2026-11-09): on/off, the points
/// for the inviter and the friend, and how many friends were brought in.
final class VenueReferralsViewController: BaseViewController {

    private let venueId: String
    private var settings: StoreReferralSettings
    private var stats: StoreReferralStats?
    /// The store's coupons, for the friend's-coupon row words (2026-11-14)
    private var coupons: [VenueCoupon] = []
    var onChanged: ((StoreReferralSettings) -> Void)?

    override var enablesPullToRefresh: Bool { true }

    private let chrome = RichListChrome(compactTitle: "Bring a friend")

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.separatorStyle = .none
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 72
        table.contentInset.bottom = 24
        return table
    }()

    init(venueId: String, settings: StoreReferralSettings?) {
        self.venueId = venueId
        self.settings = settings ?? .off
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        renderHero()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    /// On or off, and what it pays
    private func renderHero() {
        chrome.hero.configure(title: "Bring a friend", subtitle: StoreReferralCopy.summary(settings),
                              symbol: "person.2.fill", tint: RichStyle.Tint.green)
        chrome.heroDidChange()
    }

    /// The results as value rows once a friend came in, else one line
    private var resultRows: [(title: String, value: String, symbol: String, tint: UIColor)] {
        guard let stats, stats.friendsBrought > 0 else { return [] }
        return [("Friends brought in", "\(stats.friendsBrought)", "person.2.fill", RichStyle.Tint.green),
                ("This month", "\(stats.thisMonth)", "calendar", RichStyle.Tint.blue),
                ("Points paid", "\(stats.pointsPaid)", "star.fill", RichStyle.Tint.yellow)]
    }

    override func setupRefreshControl() { tableView.refreshControl = refreshControl }

    override func loadData(completion: (() -> Void)? = nil) {
        RewardsService.shared.fetchReferrals(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                completion?()
                guard let self else { return }
                switch result {
                case .success(let data):
                    self.settings = data.settings
                    self.stats = data.stats
                    self.tableView.reloadData()
                    self.renderHero()
                case .failure(let error):
                    self.showError(error)
                }
            }
        }
        RewardsService.shared.fetchCoupons(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let coupons) = result else { return }
                self.coupons = coupons
                self.tableView.reloadData()
            }
        }
    }

    private func pickCoupon(from sourceView: UIView) {
        VenueCouponPicker.present(venueId: venueId, current: settings.couponId, from: self, sourceView: sourceView) { [weak self] couponId, coupon in
            guard let self else { return }
            if let coupon, !self.coupons.contains(where: { $0.couponId == coupon.couponId }) { self.coupons.append(coupon) }
            var next = self.settings
            next.couponId = couponId
            self.save(next)
        }
    }

    private func save(_ next: StoreReferralSettings) {
        let previous = settings
        settings = next
        tableView.reloadData()
        RewardsService.shared.updateReferrals(venueId: venueId, settings: next) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let saved):
                    self.settings = saved
                    self.tableView.reloadData()
                    self.renderHero()
                    self.onChanged?(saved)
                case .failure(let error):
                    self.settings = previous
                    self.tableView.reloadData()
                    self.showError(error)
                }
            }
        }
    }

    private func setEnabled(_ isOn: Bool) {
        var next = settings
        next.enabled = isOn
        save(next)
    }

    private func editPoints(referrer: Bool) {
        let current = referrer ? settings.referrerPoints : settings.friendPoints
        AlertPresenter.showTextInput(title: referrer ? "Points for the inviter" : "Points for the new customer",
                                     message: "Paid when the friend's first purchase is scanned.",
                                     placeholder: "\(current)", initialText: "\(current)", keyboardType: .numberPad,
                                     confirmTitle: "Save", from: self) { [weak self] text in
            guard let self, let text, let points = Int(text.trimmingCharacters(in: .whitespaces)), points >= 0 else { return }
            var next = self.settings
            if referrer { next.referrerPoints = points } else { next.friendPoints = points }
            self.save(next)
        }
    }
}

extension VenueReferralsViewController: UITableViewDataSource, UITableViewDelegate {
    func numberOfSections(in tableView: UITableView) -> Int { 2 }
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { section == 0 ? 4 : max(resultRows.count, 1) }
    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        section == 0
            ? RichSectionHeader(title: "Bring a friend", symbol: "gearshape.fill", tint: RichStyle.Tint.gray)
            : RichSectionHeader(title: "Results", symbol: "chart.bar.fill", tint: RichStyle.Tint.indigo)
    }
    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat { RichSectionHeader.height }
    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? { section == 0 ? StoreReferralCopy.explanation + " " + StoreReferralCopy.couponExplanation : nil }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        cell.selectionStyle = .default
        var card: RichRowCard
        if indexPath.section == 1 {
            if let result = resultRows[safe: indexPath.row] {
                card = RichRowCard(title: result.title)
                card.leading = .symbol(result.symbol, result.tint)
                card.trailing = .value(result.value, Constants.Colors.label)
            } else {
                card = RichRowCard(title: StoreReferralCopy.statsLine(stats))
                card.leading = .symbol("chart.bar.fill", RichStyle.Tint.gray)
                card.trailing = .none
            }
            cell.selectionStyle = .none
        } else if indexPath.row == 0 {
            card = RichRowCard(title: "On")
            card.leading = .symbol("power", settings.enabled ? RichStyle.Tint.green : RichStyle.Tint.gray)
            card.trailing = .toggle(settings.enabled)
            cell.selectionStyle = .none
        } else if indexPath.row == 3 {
            card = RichRowCard(title: StoreReferralCopy.couponRowTitle)
            card.subtitle = VenueCouponPicker.title(for: settings.couponId, in: coupons)
            card.leading = .symbol("ticket.fill", RichStyle.Tint.orange)
            card.trailing = .chevron
        } else {
            let referrer = indexPath.row == 1
            card = RichRowCard(title: referrer ? "The inviter gets" : "The new customer gets")
            card.subtitle = StoreReferralCopy.pointsLine(referrer ? settings.referrerPoints : settings.friendPoints)
            card.leading = .symbol(referrer ? "person.fill.badge.plus" : "person.fill.checkmark", referrer ? RichStyle.Tint.blue : RichStyle.Tint.teal)
            card.trailing = .chevron
        }
        cell.configure(card)
        cell.onToggle = { [weak self] isOn in self?.setEnabled(isOn) }
        return cell
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard indexPath.section == 0, indexPath.row > 0 else { return }
        if indexPath.row == 3 { pickCoupon(from: tableView.cellForRow(at: indexPath) ?? tableView); return }
        editPoints(referrer: indexPath.row == 1)
    }
}
