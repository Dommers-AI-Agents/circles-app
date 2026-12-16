import UIKit

/// The owner tour's outline (Wes, 2026-12-12: "an outline of what it's walking
/// them through, and walk through those aspects point by point and then
/// return to the tutorial outline to show them they are beginning the next
/// step. And make sure they know how to get back to that tutorial.")
///
/// The first time: a personal welcome. Then every chapter with a tick when
/// it's done and "Next" on the one to do; Start opens it on the real screen
/// (StoreOwnerTour.run) and it comes back here with the next one lit. "See
/// your website" opens the store's site in a sheet over the outline. The
/// footer says where the tour lives (Manage Store → Owner tour).
final class StoreOwnerTourViewController: BaseViewController, UITableViewDataSource, UITableViewDelegate {

    let venue: AdminVenue
    let websiteUrl: String?
    private var progress: StoreOwnerTourProgress
    private let firstVisit: Bool
    /// "Your store page: done. Next up: Your website." after a chapter
    private var bannerLine: String?
    /// The plan screen pushed on top: not them leaving the tour
    private var showingPlan = false

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private enum Section: Int, CaseIterable { case start, aiSetup, chapters, footer }

    private lazy var chrome = RichListChrome(compactTitle: "Owner tour")
    private let tableView = UITableView(frame: .zero, style: .insetGrouped)

    init(venue: AdminVenue, progress: StoreOwnerTourProgress, websiteUrl: String?, firstVisit: Bool) {
        self.venue = venue
        self.progress = progress
        self.websiteUrl = websiteUrl
        self.firstVisit = firstVisit
        super.init(nibName: nil, bundle: nil)
        hidesBottomBarWhenPushed = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        tableView.translatesAutoresizingMaskIntoConstraints = false
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "Chapter")
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "Plain")
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        configureHero()
        if !chrome.isRich { title = "Owner tour" }
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Done", style: .done, target: self, action: #selector(doneTapped))
        if firstVisit { UINotificationFeedbackGenerator().notificationOccurred(.success) }
        // Business already on: that step is done
        if venue.ownerPremium == true && !progress.done.contains(.business) {
            progress.markDone(.business)
            StoreOwnerTourStore.save(progress)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Popped off, or another tab chosen (not a chapter's screen, not the
        // website sheet): they left the tour for now. A new account's own
        // first run, which waited, starts then.
        let coveredBySheet = presentedViewController != nil || navigationController?.presentedViewController != nil
        if !StoreOwnerTour.shared.isRunningChapter && !coveredBySheet && !showingPlan { StoreOwnerTour.shared.leftOutline() }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        showingPlan = false
    }

    private func configureHero() {
        let words = StoreOwnerTourCopy.welcome(ownerFirstName: progress.ownerFirstName, storeName: venue.venueName,
                                               firstVisit: firstVisit && progress.doneCount == 0)
        chrome.hero.configure(title: words.title, subtitle: words.message, symbol: "storefront.fill",
                              tint: RichStyle.Tint.forKey(venue.venueName))
        chrome.heroDidChange()
        if !chrome.isRich { title = words.title }
    }

    // MARK: - Chapters coming back

    /// A chapter's screen closed: tick it (when they finished it), say what's
    /// next, light the next row
    func chapterEnded(_ chapter: StoreOwnerChapter, finished: Bool) {
        if finished {
            progress.markDone(chapter)
            StoreOwnerTourStore.save(progress)
            bannerLine = StoreOwnerTourCopy.afterChapter(chapter, next: progress.next)
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        } else {
            bannerLine = nil
        }
        configureHero()
        tableView.reloadData()
        if progress.isComplete && finished {
            AlertPresenter.showInfo(title: StoreOwnerTourCopy.finishedTitle,
                                    message: StoreOwnerTourCopy.finishedMessage(storeName: venue.venueName), from: self)
            return
        }
        guard let next = progress.next, let row = StoreOwnerChapter.allCases.firstIndex(of: next) else { return }
        let path = IndexPath(row: row, section: Section.chapters.rawValue)
        tableView.scrollToRow(at: path, at: .middle, animated: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            guard let cell = self?.tableView.cellForRow(at: path) else { return }
            UIView.animate(withDuration: 0.25, animations: { cell.transform = CGAffineTransform(scaleX: 1.03, y: 1.03) }) { _ in
                UIView.animate(withDuration: 0.25) { cell.transform = .identity }
            }
        }
    }

    // MARK: - Actions

    private func start(_ chapter: StoreOwnerChapter) {
        StoreOwnerTour.shared.run(chapter, from: self)
    }

    @objc private func startNextTapped() {
        start(progress.next ?? StoreOwnerChapter.allCases[0])
    }

    @objc private func websiteTapped() {
        guard let url = websiteUrl.flatMap(URL.init(string:)) else { return }
        StoreOwnerTour.shared.openWebsite(url, from: self)
    }

    /// "Turn on Business" from its chapter: the plan screen; Back lands here
    func openBusinessPlan() {
        let paywall = OwnerPaywallViewController()
        paywall.venueId = venue.venueId
        AnalyticsService.shared.logEvent("store_owner_tour_business")
        showingPlan = true
        navigationController?.pushViewController(paywall, animated: true)
    }

    @objc private func doneTapped() {
        navigationController?.popViewController(animated: true)
    }

    // MARK: - Table

    func numberOfSections(in tableView: UITableView) -> Int { Section.allCases.count }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        switch Section(rawValue: section) {
        case .start: return 1
        case .aiSetup: return 1
        case .chapters: return StoreOwnerChapter.allCases.count
        case .footer: return 1
        case .none: return 0
        }
    }

    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        switch Section(rawValue: section) {
        case .chapters:
            return "The tour · " + StoreOwnerTourCopy.progressLine(done: progress.doneCount, total: StoreOwnerChapter.allCases.count)
        default: return nil
        }
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        switch Section(rawValue: indexPath.section) {
        case .start: return startCell()
        case .aiSetup: return aiSetupCell()
        case .chapters: return chapterCell(StoreOwnerChapter.allCases[indexPath.row], number: indexPath.row + 1, at: indexPath)
        default: return footerCell()
        }
    }

    /// The progress, what's next, and the website
    private func startCell() -> UITableViewCell {
        let cell = UITableViewCell(style: .default, reuseIdentifier: nil)
        cell.selectionStyle = .none
        VenueRichRows.card(cell)

        let total = StoreOwnerChapter.allCases.count
        let bar = UIProgressView(progressViewStyle: .default)
        bar.progressTintColor = Constants.Colors.primary
        bar.setProgress(Float(progress.doneCount) / Float(total), animated: false)

        let line = UILabel()
        line.numberOfLines = 0
        line.font = .systemFont(ofSize: 15, weight: .semibold)
        line.textColor = Constants.Colors.label
        if let bannerLine {
            line.text = bannerLine
        } else if let next = progress.next {
            line.text = progress.doneCount == 0 ? "First up: \(next.title)" : "Next up: \(next.title)"
        } else {
            line.text = StoreOwnerTourCopy.finishedMessage(storeName: venue.venueName)
        }

        let stack = UIStackView(arrangedSubviews: [bar, line])
        stack.axis = .vertical
        stack.spacing = 12
        if let next = progress.next {
            let go = UIButton.primaryButton(title: progress.doneCount == 0 ? "Start the tour" : "Continue: \(next.title)")
            go.addTarget(self, action: #selector(startNextTapped), for: .touchUpInside)
            stack.addArrangedSubview(go)
        }
        if websiteUrl != nil {
            let site = UIButton.secondaryButton(title: "See your website")
            site.setImage(UIImage(systemName: "globe"), for: .normal)
            site.addTarget(self, action: #selector(websiteTapped), for: .touchUpInside)
            stack.addArrangedSubview(site)
        }
        stack.translatesAutoresizingMaskIntoConstraints = false
        cell.contentView.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: cell.contentView.topAnchor, constant: 16),
            stack.bottomAnchor.constraint(equalTo: cell.contentView.bottomAnchor, constant: -16),
            stack.leadingAnchor.constraint(equalTo: cell.contentView.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: cell.contentView.trailingAnchor, constant: -16)
        ])
        return cell
    }

    /// "Prefer to talk it through?": the store set up by chatting with Claude or ChatGPT (2026-12-15)
    private func aiSetupCell() -> UITableViewCell {
        let cell = UITableViewCell(style: .default, reuseIdentifier: nil)
        cell.selectionStyle = .none
        VenueRichRows.card(cell)
        let tile = UIImageView(image: RichStyle.iconTile(symbol: "bubble.left.and.text.bubble.right.fill", tint: RichStyle.Tint.purple, size: 40))
        tile.setContentHuggingPriority(.required, for: .horizontal)
        let title = UILabel()
        title.text = StoreAISetupCopy.cardTitle
        title.font = .systemFont(ofSize: 16, weight: .bold)
        title.textColor = Constants.Colors.label
        let message = UILabel()
        message.text = StoreAISetupCopy.cardMessage(storeName: venue.venueName)
        message.font = .systemFont(ofSize: 14)
        message.textColor = Constants.Colors.secondaryLabel
        message.numberOfLines = 0
        let words = UIStackView(arrangedSubviews: [title, message])
        words.axis = .vertical
        words.spacing = 3
        let top = UIStackView(arrangedSubviews: [tile, words])
        top.alignment = .top
        top.spacing = 12
        let button = UIButton.secondaryButton(title: "Set up with Claude, ChatGPT or Grok")
        button.addTarget(self, action: #selector(aiSetupTapped), for: .touchUpInside)
        let stack = UIStackView(arrangedSubviews: [top, button])
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        cell.contentView.addSubview(stack)
        NSLayoutConstraint.activate([
            tile.widthAnchor.constraint(equalToConstant: 40),
            tile.heightAnchor.constraint(equalToConstant: 40),
            stack.topAnchor.constraint(equalTo: cell.contentView.topAnchor, constant: 14),
            stack.bottomAnchor.constraint(equalTo: cell.contentView.bottomAnchor, constant: -14),
            stack.leadingAnchor.constraint(equalTo: cell.contentView.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: cell.contentView.trailingAnchor, constant: -16)
        ])
        return cell
    }

    @objc private func aiSetupTapped() {
        StoreAISetupViewController.present(venue: venue, goals: StoreOwnerGoal.parse(progress.goals ?? venue.ownerGoals), from: self)
    }

    private func chapterCell(_ chapter: StoreOwnerChapter, number: Int, at indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "Chapter", for: indexPath)
        var config = cell.defaultContentConfiguration()
        config.text = "\(number). \(chapter.title)"
        // The steps that serve what they said matters most say so
        let goalLine = StoreOwnerTourCopy.goalLine(chapter, goals: StoreOwnerGoal.parse(progress.goals ?? venue.ownerGoals))
        config.secondaryText = goalLine.map { "\(chapter.summary)\n\($0)" } ?? chapter.summary
        config.secondaryTextProperties.color = Constants.Colors.secondaryLabel
        config.secondaryTextProperties.numberOfLines = 0
        config.textProperties.font = .systemFont(ofSize: 16, weight: .semibold)
        let status = progress.status(of: chapter)
        let tint: UIColor = status == .done ? RichStyle.Tint.green : (status == .next ? Constants.Colors.primary : RichStyle.Tint.gray)
        config.image = UIImage(systemName: status == .done ? "checkmark" : chapter.symbol)
        config.imageProperties.tintColor = tint
        VenueRichRows.style(cell, &config, symbol: status == .done ? "checkmark" : chapter.symbol, tint: tint)
        cell.contentConfiguration = config

        switch status {
        case .done:
            let label = UILabel()
            label.text = "Done"
            label.font = .systemFont(ofSize: 13, weight: .semibold)
            label.textColor = RichStyle.Tint.green
            label.sizeToFit()
            cell.accessoryView = label
        case .next:
            let pill = PaddedPillLabel()
            RichStyle.stylePill(pill, text: "Next", tint: Constants.Colors.primary, size: 12)
            pill.sizeToFit()
            cell.accessoryView = pill
        case .later:
            cell.accessoryView = nil
            cell.accessoryType = .disclosureIndicator
        }
        if status != .later { cell.accessoryType = .none }
        cell.accessibilityLabel = "\(chapter.title), \(status == .done ? "done" : status == .next ? "next" : "step \(number)")"
        return cell
    }

    /// Where the tour lives, and the way out for now
    private func footerCell() -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "Plain", for: IndexPath(row: 0, section: Section.footer.rawValue))
        var config = cell.defaultContentConfiguration()
        config.text = progress.isComplete ? "Done" : "Finish later"
        config.secondaryText = StoreOwnerTourCopy.whereToFindIt
        config.secondaryTextProperties.numberOfLines = 0
        config.secondaryTextProperties.color = Constants.Colors.secondaryLabel
        config.image = UIImage(systemName: "bookmark.fill")
        config.imageProperties.tintColor = RichStyle.Tint.orange
        VenueRichRows.style(cell, &config, symbol: "bookmark.fill", tint: RichStyle.Tint.orange)
        cell.contentConfiguration = config
        cell.accessoryView = nil
        cell.accessoryType = .none
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        switch Section(rawValue: indexPath.section) {
        case .chapters: start(StoreOwnerChapter.allCases[indexPath.row])
        case .footer: doneTapped()
        default: break
        }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }
}
