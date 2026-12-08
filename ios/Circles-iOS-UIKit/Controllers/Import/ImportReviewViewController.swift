import UIKit

/// Review screen shown between prepare and execute: one section per source
/// list, with per-place checkmarks and duplicate/unmapped badges. Everything
/// imports into the single per-source circle ("Google Imports", …) — the
/// backend decides that; list names survive on each place as its source list.
/// Nothing is written until the user confirms.
class ImportReviewViewController: BaseViewController {

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private struct ReviewPlace {
        let place: ImportPreviewPlace
        var selected: Bool
    }

    private struct ReviewSection {
        var circleName: String
        var existingCircleId: String?
        var places: [ReviewPlace]

        var selectedCount: Int { places.filter { $0.selected }.count }
    }

    private let source: ImportSource
    private var sections: [ReviewSection]
    private let targetCircleName: String

    private lazy var tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.delegate = self
        table.dataSource = self
        table.allowsSelection = true
        table.separatorStyle = .none
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 84
        table.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        return table
    }()
    private let chrome = RichListChrome(compactTitle: "Review Import")
    /// Each list's header, so its "N of M" can change without reloading the list
    private var headerHosts: [Int: UIView] = [:]

    private lazy var importButton = UIButton.primaryButton(title: "Import")

    private lazy var footerContainer: UIView = {
        let container = UIView()
        container.translatesAutoresizingMaskIntoConstraints = false
        container.backgroundColor = Constants.Colors.background
        return container
    }()

    init(source: ImportSource, preview: ImportPreview) {
        self.source = source
        self.targetCircleName = preview.targetCircleName ?? "Imports"
        self.sections = preview.lists.map { list in
            ReviewSection(
                circleName: list.proposedCircleName,
                existingCircleId: list.existingCircleId,
                // New AND unmapped places start selected (unmapped rows import
                // without a pin — nothing is dropped); duplicates don't
                places: list.places.map { ReviewPlace(place: $0, selected: !$0.isDuplicate) }
            )
        }
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Review Import"

        footerContainer.addSubview(importButton)
        view.addSubview(tableView)
        view.addSubview(footerContainer)

        importButton.addTarget(self, action: #selector(importTapped), for: .touchUpInside)

        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: footerContainer.topAnchor),

            footerContainer.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            footerContainer.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            footerContainer.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            importButton.topAnchor.constraint(equalTo: footerContainer.topAnchor, constant: 12),
            importButton.leadingAnchor.constraint(equalTo: footerContainer.leadingAnchor, constant: 20),
            importButton.trailingAnchor.constraint(equalTo: footerContainer.trailingAnchor, constant: -20),
            importButton.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -12)
        ])

        chrome.install(in: self, tableView: tableView)
        let places = sections.flatMap(\.places).map(\.place)
        chrome.hero.configure(title: "Review Import",
                              subtitle: ImportCopy.reviewSummary(total: places.count,
                                                                 duplicates: places.filter(\.isDuplicate).count,
                                                                 unmapped: places.filter(\.isUnmapped).count,
                                                                 circleName: targetCircleName),
                              symbol: "square.and.arrow.down.fill", tint: RichStyle.Tint.teal)
        updateImportButton()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    // MARK: - State

    private func updateImportButton() {
        let total = sections.reduce(0) { $0 + $1.selectedCount }
        // Swarm: places already saved still get their check-in history, so a
        // re-import with nothing new still has something to bring over
        let historyOnly = sections.reduce(0) { $0 + historyOnlyPlaces(in: $1).count }
        let title: String
        if total > 0 {
            title = "Import \(total) Place\(total == 1 ? "" : "s")"
        } else if historyOnly > 0 {
            title = "Add Check-in History"
        } else {
            title = "Import"
        }
        importButton.setTitle(title, for: .normal)
        let enabled = total > 0 || historyOnly > 0
        importButton.isEnabled = enabled
        importButton.alpha = enabled ? 1.0 : 0.5
    }

    /// Unticked places already in your circles that carry Swarm history: sent
    /// for the history alone, never saved again
    private func historyOnlyPlaces(in section: ReviewSection) -> [ImportPreviewPlace] {
        guard source == .swarm else { return [] }
        return section.places
            .filter { !$0.selected && $0.place.isDuplicate && $0.place.checkIns != nil }
            .map { var place = $0.place; place.historyOnly = true; return place }
    }

    // MARK: - Actions

    @objc private func importTapped() {
        let executeLists: [ImportService.ExecuteList] = sections.compactMap { section in
            let selectedPlaces = section.places.filter { $0.selected }.map { $0.place } + historyOnlyPlaces(in: section)
            guard !selectedPlaces.isEmpty else { return nil }
            return ImportService.ExecuteList(
                circleName: section.circleName,
                existingCircleId: section.existingCircleId,
                places: selectedPlaces
            )
        }
        guard !executeLists.isEmpty else { return }

        let loadingAlert = AlertPresenter.showLoading(message: "Importing…", from: self)

        ImportService.shared.execute(
            source: source,
            lists: executeLists,
            progress: { message in
                DispatchQueue.main.async {
                    loadingAlert.message = message
                }
            },
            completion: { [weak self] result in
                DispatchQueue.main.async {
                    loadingAlert.dismiss(animated: true) {
                        guard let self = self else { return }
                        switch result {
                        case .success(let summary):
                            self.showCompletion(summary)
                        case .failure(let error):
                            self.showError(FriendlyError.message(for: error))
                        }
                    }
                }
            }
        )
    }

    private func showCompletion(_ summary: ImportRunSummary) {
        var message = "Imported \(summary.created) place\(summary.created == 1 ? "" : "s")"
        if summary.circleNames.count == 1 {
            message += " into \"\(summary.circleNames[0])\""
        } else if summary.circleNames.count > 1 {
            message += " across \(summary.circleNames.count) circles"
        }
        message += "."
        if summary.skippedDuplicates > 0 {
            message += " Skipped \(summary.skippedDuplicates) you already had."
        }
        if let history = SwarmImportCopy.historySentence(summary.historyRecorded) {
            message += " " + history
        }
        if !summary.failures.isEmpty {
            message += " \(summary.failures.count) couldn't be imported."
        }

        // Refresh circles home when we land back there
        NotificationCenter.default.post(name: .refreshCircles, object: nil)

        // Rows past the inline-resolution cap imported unmapped — start
        // locating them quietly now
        ImportResolutionQueue.shared.kick()
        ImportPhotoQueue.shared.kick()

        showSuccess(message) { [weak self] in
            self?.dismiss(animated: true)
        }
    }

}

// MARK: - UITableViewDataSource / Delegate

extension ImportReviewViewController: UITableViewDataSource, UITableViewDelegate {

    func numberOfSections(in tableView: UITableView) -> Int {
        sections.count
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        sections[section].places.count
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        let host = UIView()
        headerHosts[section] = host
        fillHeader(host, section: section)
        return host
    }

    /// A list's name and how many of its places are ticked
    private func fillHeader(_ host: UIView, section: Int) {
        host.subviews.forEach { $0.removeFromSuperview() }
        let reviewSection = sections[section]
        let header = RichSectionHeader(title: ImportCopy.sectionTitle(name: reviewSection.circleName,
                                                                      selected: reviewSection.selectedCount,
                                                                      total: reviewSection.places.count),
                                       symbol: "list.bullet", tint: RichStyle.Tint.forKey(reviewSection.circleName))
        header.frame = host.bounds
        header.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        host.addSubview(header)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat { RichSectionHeader.height }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        if source == .swarm && section == sections.count - 1 {
            return "Tap a place to include or exclude it. Places land in your \"\(targetCircleName)\" circle, most-visited first, and each one keeps your check-in count. Places you already have get their check-in history too. Addresses fill in automatically after import. Nothing is posted to your feed."
        }
        return section == sections.count - 1
            ? "Tap a place to include or exclude it. Everything imports into your \"\(targetCircleName)\" circle and appears on your map — you can hide the circle from the map anytime in its settings. Places without a pin yet will be located automatically after import."
            : nil
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        let reviewPlace = sections[indexPath.section].places[indexPath.row]
        let place = reviewPlace.place

        var card = RichRowCard(title: place.name)
        let category = PlaceCategory(rawValue: place.category ?? "") ?? .other
        card.leading = .symbol(category.systemIconName, category.color)

        var detail = place.address ?? ""
        // Swarm: the check-ins say more than a pending address
        if let history = place.checkIns {
            detail = SwarmImportCopy.historyLine(count: history.count, last: history.lastDate)
        }
        if place.isDuplicate {
            card.badge = ("ALREADY SAVED", RichStyle.Tint.orange)
        } else if place.isUnmapped {
            card.badge = ("NO PIN YET", RichStyle.Tint.gray)
            detail = "Location will be found in the background"
        }
        card.subtitle = detail.isEmpty ? nil : detail
        // The list it came from, as tags
        card.chips = (place.tags ?? []).filter { !$0.isEmpty }.prefix(2).map { RichChip($0, symbol: "tag.fill", tint: RichStyle.Tint.forKey($0)) }
        if let notes = place.notes?.trimmingCharacters(in: .whitespacesAndNewlines), !notes.isEmpty {
            card.footnote = "\u{201C}\(notes)\u{201D}"
        }
        card.trailing = .check(reviewPlace.selected)
        card.muted = !reviewPlace.selected
        cell.configure(card)
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)

        sections[indexPath.section].places[indexPath.row].selected.toggle()
        tableView.reloadRows(at: [indexPath], with: .none)
        // The section header carries the "N of M" count
        if let host = headerHosts[indexPath.section] {
            fillHeader(host, section: indexPath.section)
        }
        updateImportButton()
    }

}
