import UIKit

/// The venue's loyalty ledger: every scan, sign-up, save, and redemption with
/// who and when, plus busiest-hours / busiest-days histograms computed from
/// the timestamps. The owner watching customers scan at the register is the
/// physical version of this screen — a digital punch card, not surveillance.
class VenueActivityViewController: BaseViewController {

    // MARK: - Properties

    private let venueId: String
    private var events: [VenueActivityEvent] = []

    override var enablesPullToRefresh: Bool { true }
    override var emptyStateMessage: String? {
        "No activity yet. Scans, sign-ups, saves, and redemptions will appear here."
    }

    // MARK: - UI

    private let chrome = RichListChrome(compactTitle: "Visits & Scans")
    /// Busiest hours and days, drawn from the events (nil = nothing to chart)
    private var charts: (byHour: [Int], byWeekday: [Int])?

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.separatorStyle = .none
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 76
        table.contentInset.bottom = 24
        return table
    }()

    // MARK: - Init

    init(venueId: String) {
        self.venueId = venueId
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Lifecycle

    override func viewDidLoad() {
        super.viewDidLoad()

        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        tableView.register(VenueHistogramsCell.self, forCellReuseIdentifier: VenueHistogramsCell.reuseId)
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        chrome.hero.configure(title: "Visits & Scans", subtitle: nil, symbol: "qrcode.viewfinder", tint: RichStyle.Tint.green)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    override func setupRefreshControl() {
        tableView.refreshControl = refreshControl
    }

    // MARK: - Data

    override func loadData(completion: (() -> Void)? = nil) {
        RewardsService.shared.getVenueActivity(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                completion?()
                guard let self = self else { return }
                switch result {
                case .success(let data):
                    self.events = data.events
                    self.renderHeader()
                    self.tableView.reloadData()
                    if self.events.isEmpty { self.showEmptyState() } else { self.hideEmptyState() }
                case .failure(let error):
                    self.showError(error)
                }
            }
        }
    }

    // MARK: - Histograms

    private func renderHeader() {
        // Scans that earned nothing are listed but not counted as busy times
        let dates = events.filter { !VenueActivityCopy.attemptTypes.contains($0.type) }.compactMap { $0.createdAt }
        chrome.hero.configure(title: "Visits & Scans", subtitle: VenueListCopy.activitySummary(dates),
                              symbol: "qrcode.viewfinder", tint: RichStyle.Tint.green)
        chrome.heroDidChange()
        guard !dates.isEmpty else {
            charts = nil
            return
        }

        // Device timezone ≈ venue timezone (the owner is at their store)
        let calendar = Calendar.current
        var byHour = [Int](repeating: 0, count: 24)
        var byWeekday = [Int](repeating: 0, count: 7)
        for date in dates {
            byHour[calendar.component(.hour, from: date)] += 1
            byWeekday[calendar.component(.weekday, from: date) - 1] += 1
        }
        charts = (byHour, byWeekday)
    }

    /// A row's tile: purchases green, rewards pink, joins blue, scans that
    /// earned nothing orange
    fileprivate static func tint(for type: String) -> UIColor {
        if VenueActivityCopy.attemptTypes.contains(type) { return RichStyle.Tint.orange }
        switch type {
        case "venue_visit": return RichStyle.Tint.green
        case "redemption", "code_redemption": return RichStyle.Tint.pink
        case "redemption_refund": return RichStyle.Tint.gray
        case "sticker_save": return RichStyle.Tint.yellow
        case "share_conversion": return RichStyle.Tint.purple
        default: return RichStyle.Tint.blue
        }
    }
}

// MARK: - UITableViewDataSource

extension VenueActivityViewController: UITableViewDataSource, UITableViewDelegate {
    // 0: busiest hours and days; 1: every event
    func numberOfSections(in tableView: UITableView) -> Int { 2 }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 0 ? (charts == nil ? 0 : 1) : events.count
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        section == 1 && !events.isEmpty ? RichSectionHeader(title: "Recent activity", symbol: "clock.fill", tint: RichStyle.Tint.blue) : nil
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        section == 1 && !events.isEmpty ? RichSectionHeader.height : 8
    }

    func tableView(_ tableView: UITableView, heightForFooterInSection section: Int) -> CGFloat { .leastNonzeroMagnitude }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        if indexPath.section == 0 {
            let cell = tableView.dequeueReusableCell(withIdentifier: VenueHistogramsCell.reuseId, for: indexPath) as! VenueHistogramsCell
            if let charts { cell.show(byHour: charts.byHour, byWeekday: charts.byWeekday) }
            return cell
        }
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        let event = events[indexPath.row]
        let (verb, icon) = VenueActivityCopy.verb(type: event.type, location: event.location, offerTitle: event.offerTitle)
        var card = RichRowCard(title: event.user?.displayName ?? "A customer")
        card.leading = .symbol(icon, Self.tint(for: event.type))
        card.subtitle = verb
        card.footnote = event.createdAt.map { VenueActivityCopy.time($0) }
        card.trailing = event.points > 0
            ? .value("+\(TapListFormat.numberText(event.points))", RichStyle.Tint.green)
            : .none
        // A scan that earned nothing stays listed, faded
        card.muted = VenueActivityCopy.attemptTypes.contains(event.type)
        cell.configure(card)
        cell.selectionStyle = .none
        return cell
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }
}

/// Busiest hours over busiest days, on the wash like the rows below
private final class VenueHistogramsCell: UITableViewCell {
    static let reuseId = "VenueHistogramsCell"
    private let stack = UIStackView()

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        backgroundColor = .clear
        contentView.backgroundColor = .clear
        selectionStyle = .none
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 6),
            stack.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -6),
            stack.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -16)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func show(byHour: [Int], byWeekday: [Int]) {
        stack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for chart in [HistogramCardView.make(title: "Busiest hours", values: byHour, labels: HistogramCardView.hourLabels),
                      HistogramCardView.make(title: "Busiest days", values: byWeekday, labels: HistogramCardView.dayLabels)] {
            RichStyle.styleCard(chart)
            stack.addArrangedSubview(chart)
        }
    }
}
