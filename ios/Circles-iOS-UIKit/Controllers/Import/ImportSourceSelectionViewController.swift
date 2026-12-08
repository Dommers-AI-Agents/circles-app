import UIKit
import UniformTypeIdentifiers

/// Entry screen for importing saved places from other platforms.
/// Presents the supported sources with per-source instructions, then routes
/// into file picking: Mapstr's export, Google Takeout, and Swarm's data
/// export (Wes, 2026-11-09: no Foursquare sign-in; people download their own
/// data and bring it here).
class ImportSourceSelectionViewController: BaseViewController {

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private var pendingSource: ImportSource?

    private struct SourceOption {
        let source: ImportSource
        let icon: String
        let tint: UIColor
        let subtitle: String
        let instructions: String
        let actionTitle: String
    }

    private let options: [SourceOption] = [
        SourceOption(
            source: .mapstr,
            icon: "map.fill",
            tint: RichStyle.Tint.orange,
            subtitle: "Import from Mapstr's email export",
            instructions: "In Mapstr:\n\n1. Open your Profile tab\n2. Tap Settings → \"Manage your data\"\n3. Tap \"Export your data\"\n4. Mapstr emails your places to you\n5. Save the .geojson attachment to Files, then pick it here\n\nTip: you can also open the attachment directly with Circles from Mail.",
            actionTitle: "Choose File"
        ),
        SourceOption(
            source: .googleMaps,
            icon: "globe",
            tint: RichStyle.Tint.blue,
            subtitle: "Import from Google Takeout",
            instructions: "In Google Takeout (takeout.google.com):\n\n1. Deselect all, then select only \"Saved\"\n2. Export and download the ZIP\n3. In the Files app, long-press the ZIP → Uncompress\n4. Pick the CSV files inside (one per list) here\n\nEverything lands in one import circle, with each list as a filterable tag.",
            actionTitle: "Choose Files"
        ),
        SourceOption(
            source: .swarm,
            icon: "checkmark.seal.fill",
            tint: RichStyle.Tint.pink,
            subtitle: "Import your check-ins from Swarm's data export",
            instructions: SwarmImportInstructions.steps,
            actionTitle: "Choose File"
        )
    ]

    private lazy var tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .grouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.delegate = self
        table.dataSource = self
        table.separatorStyle = .none
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 84
        table.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        return table
    }()
    private let chrome = RichListChrome(compactTitle: "Import Places")

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Import Places"
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .close,
            target: self,
            action: #selector(closeTapped)
        )

        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        chrome.hero.configure(title: "Import Places",
                              subtitle: "Bring your saved places from \(ImportCopy.orList(options.map(\.source.displayName))). You review everything first.",
                              symbol: "square.and.arrow.down.fill", tint: RichStyle.Tint.teal)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    @objc private func closeTapped() {
        dismiss(animated: true)
    }

    // MARK: - Source handling

    private func handleSelection(_ option: SourceOption) {
        AlertPresenter.showConfirmation(
            title: "Import from \(option.source.displayName)",
            message: option.instructions,
            confirmTitle: option.actionTitle,
            isDestructive: false,
            from: self,
            onConfirm: { [weak self] in
                self?.presentDocumentPicker(for: option.source)
            }
        )
    }

    private func presentDocumentPicker(for source: ImportSource) {
        pendingSource = source

        var types: [UTType]
        switch source {
        case .mapstr:
            // Mapstr emails its export as a .zip containing the GeoJSON
            types = [.json, .zip]
            if let geojson = UTType(filenameExtension: "geojson") {
                types.append(geojson)
            }
        case .googleMaps:
            // Takeout delivers a .zip of per-list CSVs
            types = [.commaSeparatedText, .zip]
        case .swarm:
            // The zip Foursquare emails, or its checkins files once unzipped
            types = [.zip, .json, .commaSeparatedText]
        }

        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        picker.allowsMultipleSelection = (source == .googleMaps || source == .swarm)
        picker.delegate = self
        present(picker, animated: true)
    }

    // MARK: - File parsing

    /// Shared entry point: also used by SceneDelegate when an export file is
    /// opened with Circles from Mail or the Files app.
    func importFiles(at urls: [URL], source: ImportSource) {
        var lists: [ImportList] = []
        var mapstrPlaces: [ImportPlaceCandidate] = []
        var swarmFiles: [(name: String, data: Data)] = []

        for url in urls {
            let filename = url.lastPathComponent
            do {
                let rawData = try Data(contentsOf: url)

                // Both platforms deliver zipped exports — expand in place and
                // route each contained file by its own extension
                let files: [(name: String, data: Data)]
                if filename.lowercased().hasSuffix(".zip") {
                    let entries = ZipExtractor.extract(rawData)
                    guard !entries.isEmpty else {
                        throw ImportParsingError.unreadableFile(filename)
                    }
                    files = entries.map { ($0.filename, $0.data) }
                } else {
                    files = [(filename, rawData)]
                }

                for file in files {
                    let lower = file.name.lowercased()
                    switch source {
                    case .mapstr:
                        guard lower.hasSuffix(".json") || lower.hasSuffix(".geojson") else { continue }
                        let parsed = try ImportParsingService.shared.parseMapstrGeoJSON(data: file.data, filename: file.name)
                        mapstrPlaces.append(contentsOf: parsed.flatMap { $0.places })
                    case .googleMaps:
                        guard lower.hasSuffix(".csv") else { continue }
                        lists.append(try ImportParsingService.shared.parseGoogleTakeoutCSV(data: file.data, filename: file.name))
                    case .swarm:
                        // Read together below: check-ins may span checkins1…N
                        if SwarmExportParser.checkInsFileKind(file.name) != nil {
                            swarmFiles.append((file.name, file.data))
                        }
                    }
                }
            } catch {
                showError(FriendlyError.message(for: error))
                return
            }
        }

        if !mapstrPlaces.isEmpty {
            lists.append(ImportList(name: "Mapstr Places", places: mapstrPlaces))
        }

        if source == .swarm {
            do {
                let export = try SwarmExportParser.parse(files: swarmFiles)
                lists.append(ImportParsingService.swarmList(from: export))
            } catch {
                showError(FriendlyError.message(for: error))
                return
            }
        }

        guard !lists.isEmpty else {
            showError("No places found in the selected file(s).")
            return
        }

        prepareAndReview(source: source, lists: lists)
    }

    // MARK: - Prepare + review

    func prepareAndReview(source: ImportSource, lists: [ImportList]) {
        let totalPlaces = lists.reduce(0) { $0 + $1.places.count }
        let loadingAlert = AlertPresenter.showLoading(
            message: "Preparing \(totalPlaces) places…",
            from: self
        )

        // Coordinate-less rows (Google Takeout) resolve on-device via Apple
        // Maps first — free, and what the map pins come from
        AppleImportResolver.resolve(
            lists: lists,
            progress: { message in
                DispatchQueue.main.async {
                    loadingAlert.message = message
                }
            }
        ) { [weak self] resolvedLists in
            guard let self = self else { return }
            self.runPrepare(source: source, lists: resolvedLists, loadingAlert: loadingAlert)
        }
    }

    private func runPrepare(source: ImportSource, lists: [ImportList], loadingAlert: UIAlertController) {
        ImportService.shared.prepare(
            source: source,
            lists: lists,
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
                        case .success(let preview):
                            let reviewVC = ImportReviewViewController(source: source, preview: preview)
                            self.navigationController?.pushViewController(reviewVC, animated: true)
                        case .failure(let error):
                            self.handlePrepareError(error)
                        }
                    }
                }
            }
        )
    }

    private func handlePrepareError(_ error: Error) {
        // A 403 with upgradeRequired means the subscription lapsed since the
        // gate check — send the user to the paywall instead of a raw error.
        if let apiError = error as? APIError, case .httpError(let statusCode, _) = apiError, statusCode == 403 {
            SubscriptionManager.shared.showPaywall(from: self, reason: .importFeature)
            return
        }
        showError(FriendlyError.message(for: error))
    }
}

// MARK: - UITableViewDataSource / Delegate

extension ImportSourceSelectionViewController: UITableViewDataSource, UITableViewDelegate {

    func numberOfSections(in tableView: UITableView) -> Int { 1 }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        options.count
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        RichSectionHeader(title: "Choose where your places live today", symbol: "tray.and.arrow.down.fill", tint: RichStyle.Tint.teal)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat { RichSectionHeader.height }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        "Your lists become filterable tags in one import circle. You'll review everything before anything is imported."
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        let option = options[indexPath.row]
        var card = RichRowCard(title: option.source.displayName)
        card.subtitle = option.subtitle
        card.leading = .symbol(option.icon, option.tint)
        card.trailing = .chevron
        cell.configure(card)
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        handleSelection(options[indexPath.row])
    }
}

// MARK: - UIDocumentPickerDelegate

extension ImportSourceSelectionViewController: UIDocumentPickerDelegate {

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let source = pendingSource, !urls.isEmpty else { return }
        importFiles(at: urls, source: source)
    }
}
