import UIKit
import MediaPlayer
import MusicKit
import FavWidgetsCore

/// Picks what a Wake Up alarm plays (Wes, 2026-12-18). "My music" is the
/// person's own library (bought, synced, or their playlists), which plays
/// without a subscription; "Apple Music" searches the catalog, for
/// subscribers. Each row shows its artwork. Hands back one AppleMusicChoice,
/// or nil on Cancel.
final class AppleMusicPickerViewController: BaseViewController, UITableViewDataSource, UITableViewDelegate, UISearchBarDelegate {

    var onFinish: ((AppleMusicChoice?) -> Void)?

    fileprivate struct Row {
        let choice: AppleMusicChoice
        let symbol: String
        /// Library artwork (drawn on the phone)
        var artwork: UIImage?
        /// Catalog artwork (loaded)
        var artworkURL: URL?
    }
    private struct Section {
        let title: String
        var rows: [Row]
    }

    private enum Tab: Int { case mine, catalog }

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private var currentTab: Tab = .mine
    private var mine: [Section] = []
    private var catalog: [Section] = []
    private var searchText = ""
    private var catalogMessage: String?
    private var finished = false
    private var searchTask: Task<Void, Never>?

    private lazy var segments: UISegmentedControl = {
        let control = UISegmentedControl(items: ["My music", "Apple Music"])
        control.selectedSegmentIndex = 0
        control.addAction(UIAction { [weak self] _ in self?.tabChanged() }, for: .valueChanged)
        control.translatesAutoresizingMaskIntoConstraints = false
        return control
    }()
    private let hintLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 13)
        label.textColor = .secondaryLabel
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    private let searchBar: UISearchBar = {
        let bar = UISearchBar()
        bar.searchBarStyle = .minimal
        bar.placeholder = "Search your music"
        bar.translatesAutoresizingMaskIntoConstraints = false
        return bar
    }()
    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .insetGrouped)
        table.register(MusicChoiceCell.self, forCellReuseIdentifier: MusicChoiceCell.reuseId)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.keyboardDismissMode = .onDrag
        table.rowHeight = 64
        return table
    }()
    private let emptyView = MusicPickerEmptyView()

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Wake up to"
        view.backgroundColor = .systemGroupedBackground
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancelTapped))
        searchBar.delegate = self
        tableView.dataSource = self
        tableView.delegate = self
        emptyView.translatesAutoresizingMaskIntoConstraints = false
        emptyView.isHidden = true
        [segments, hintLabel, searchBar, tableView, emptyView].forEach(view.addSubview)
        NSLayoutConstraint.activate([
            segments.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            segments.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            segments.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            hintLabel.topAnchor.constraint(equalTo: segments.bottomAnchor, constant: 10),
            hintLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20),
            hintLabel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
            searchBar.topAnchor.constraint(equalTo: hintLabel.bottomAnchor, constant: 4),
            searchBar.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 8),
            searchBar.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -8),
            tableView.topAnchor.constraint(equalTo: searchBar.bottomAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            emptyView.topAnchor.constraint(equalTo: searchBar.bottomAnchor, constant: 36),
            emptyView.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32),
            emptyView.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32)
        ])
        updateHint()
        loadMyMusic()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Swiped away: that's a Cancel
        finish(nil)
    }

    @objc private func cancelTapped() {
        finish(nil)
        dismiss(animated: true)
    }

    private func finish(_ choice: AppleMusicChoice?) {
        guard !finished else { return }
        finished = true
        onFinish?(choice)
    }

    private func tabChanged() {
        currentTab = Tab(rawValue: segments.selectedSegmentIndex) ?? .mine
        searchBar.text = searchText
        searchBar.placeholder = currentTab == .mine ? "Search your music" : "Search Apple Music"
        updateHint()
        if currentTab == .catalog { prepareCatalog() }
        refresh()
    }

    private func updateHint() {
        hintLabel.text = currentTab == .mine
            ? "Songs you bought or synced, and playlists you made. They play without a subscription."
            : "Playlists, stations, albums and songs from Apple Music. Needs an Apple Music subscription."
    }

    // MARK: My music

    private func loadMyMusic() {
        #if DEBUG
        // UI tests: a sample library, since the simulator has none
        if ProcessInfo.processInfo.environment["FAV_SAMPLE_MUSIC"] == "1" {
            mine = Self.sampleLibrary
            refresh()
            return
        }
        #endif
        let load = { [weak self] in
            guard let self else { return }
            guard MPMediaLibrary.authorizationStatus() == .authorized else {
                self.refresh()
                return
            }
            self.mine = Self.librarySections()
            self.refresh()
        }
        if MPMediaLibrary.authorizationStatus() == .notDetermined {
            MPMediaLibrary.requestAuthorization { _ in DispatchQueue.main.async(execute: load) }
        } else {
            load()
        }
    }

    private static func librarySections() -> [Section] {
        func id(_ value: UInt64) -> String { String(value) }
        func art(_ item: MPMediaItem?) -> UIImage? { item?.artwork?.image(at: CGSize(width: 96, height: 96)) }
        let playlists = (MPMediaQuery.playlists().collections as? [MPMediaPlaylist] ?? [])
            .filter { !$0.items.isEmpty }
            .map { Row(choice: AppleMusicChoice(kind: .playlist, source: .library, id: id($0.persistentID),
                                                title: $0.name ?? "Playlist", subtitle: $0.count == 1 ? "1 song" : "\($0.count) songs"),
                       symbol: "music.note.list", artwork: art($0.representativeItem)) }
        let albums = (MPMediaQuery.albums().collections ?? []).compactMap { album -> Row? in
            guard let first = album.representativeItem else { return nil }
            return Row(choice: AppleMusicChoice(kind: .album, source: .library, id: id(first.albumPersistentID),
                                                title: first.albumTitle ?? "Album", subtitle: first.albumArtist ?? first.artist),
                       symbol: "square.stack", artwork: art(first))
        }
        let songs = (MPMediaQuery.songs().items ?? []).prefix(400).map {
            Row(choice: AppleMusicChoice(kind: .song, source: .library, id: id($0.persistentID),
                                         title: $0.title ?? "Song", subtitle: $0.artist), symbol: "music.note", artwork: art($0))
        }
        return [Section(title: "Playlists", rows: playlists), Section(title: "Albums", rows: albums),
                Section(title: "Songs", rows: Array(songs))].filter { !$0.rows.isEmpty }
    }

    #if DEBUG
    private static var sampleLibrary: [Section] {
        func row(_ kind: AppleMusicChoice.Kind, _ id: String, _ title: String, _ subtitle: String, _ symbol: String) -> Row {
            Row(choice: AppleMusicChoice(kind: kind, source: .library, id: id, title: title, subtitle: subtitle), symbol: symbol)
        }
        return [
            Section(title: "Playlists", rows: [row(.playlist, "9001", "Morning Mix", "24 songs", "music.note.list"),
                                               row(.playlist, "9002", "Sunday Slow", "18 songs", "music.note.list")]),
            Section(title: "Albums", rows: [row(.album, "9101", "Abbey Road", "The Beatles", "square.stack")]),
            Section(title: "Songs", rows: [row(.song, "9201", "Here Comes the Sun", "The Beatles", "music.note"),
                                           row(.song, "9202", "Good Day Sunshine", "The Beatles", "music.note")])
        ]
    }
    #endif

    // MARK: Apple Music (subscription)

    private func prepareCatalog() {
        Task { @MainActor in
            if MusicAuthorization.currentStatus == .notDetermined { _ = await MusicAuthorization.request() }
            guard MusicAuthorization.currentStatus == .authorized else {
                catalogMessage = "Allow Apple Music for FavCircles in Settings to search it."
                refresh()
                return
            }
            let canPlay = (try? await MusicSubscription.current.canPlayCatalogContent) ?? false
            catalogMessage = canPlay ? nil
                : "Apple Music's catalog needs a subscription. Your own songs and playlists are under My music, and they play without one."
            refresh()
            if canPlay, !searchText.isEmpty { searchCatalog(searchText) }
        }
    }

    private func searchCatalog(_ term: String) {
        searchTask?.cancel()
        guard term.count >= 2 else {
            catalog = []
            refresh()
            return
        }
        searchTask = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 350_000_000)
            guard !Task.isCancelled else { return }
            do {
                var request = MusicCatalogSearchRequest(term: term, types: [Playlist.self, Station.self, Album.self, Song.self])
                request.limit = 10
                let result = try await request.response()
                guard !Task.isCancelled else { return }
                func url(_ artwork: Artwork?) -> URL? { artwork?.url(width: 96, height: 96) }
                catalog = [
                    Section(title: "Playlists", rows: result.playlists.map {
                        Row(choice: AppleMusicChoice(kind: .playlist, source: .catalog, id: $0.id.rawValue, title: $0.name, subtitle: $0.curatorName),
                            symbol: "music.note.list", artworkURL: url($0.artwork)) }),
                    Section(title: "Stations", rows: result.stations.map {
                        Row(choice: AppleMusicChoice(kind: .station, source: .catalog, id: $0.id.rawValue, title: $0.name, subtitle: "Station"),
                            symbol: "dot.radiowaves.left.and.right", artworkURL: url($0.artwork)) }),
                    Section(title: "Albums", rows: result.albums.map {
                        Row(choice: AppleMusicChoice(kind: .album, source: .catalog, id: $0.id.rawValue, title: $0.title, subtitle: $0.artistName),
                            symbol: "square.stack", artworkURL: url($0.artwork)) }),
                    Section(title: "Songs", rows: result.songs.map {
                        Row(choice: AppleMusicChoice(kind: .song, source: .catalog, id: $0.id.rawValue, title: $0.title, subtitle: $0.artistName),
                            symbol: "music.note", artworkURL: url($0.artwork)) })
                ].filter { !$0.rows.isEmpty }
            } catch {
                catalog = []
                catalogMessage = "Apple Music search isn't answering right now. Your own music is under My music."
            }
            refresh()
        }
    }

    // MARK: Table

    private var sections: [Section] {
        switch currentTab {
        case .mine:
            guard !searchText.isEmpty else { return mine }
            let needle = searchText.lowercased()
            return mine.map { section in
                Section(title: section.title, rows: section.rows.filter {
                    $0.choice.title.lowercased().contains(needle) || ($0.choice.subtitle ?? "").lowercased().contains(needle)
                })
            }.filter { !$0.rows.isEmpty }
        case .catalog:
            return catalogMessage == nil ? catalog : []
        }
    }

    private func refresh() {
        tableView.reloadData()
        let empty = sections.isEmpty
        switch currentTab {
        case .mine:
            if !hasLibraryAccess {
                emptyView.show(symbol: "music.note.house", title: "Allow access to your music",
                               message: "FavCircles plays your songs and playlists when your alarm stops. Turn it on in Settings → Circles → Media & Apple Music.",
                               action: ("Open Settings", { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }))
            } else if empty && searchText.isEmpty {
                emptyView.show(symbol: "music.note", title: "No music on this phone yet",
                               message: "Songs you buy or sync, and playlists you make, show up here. With Apple Music, search it under Apple Music.",
                               action: ("Search Apple Music", { [weak self] in
                                   self?.segments.selectedSegmentIndex = Tab.catalog.rawValue
                                   self?.tabChanged()
                               }))
            } else if empty {
                emptyView.show(symbol: "magnifyingglass", title: "Nothing matches", message: "Try a different word.", action: nil)
            } else {
                emptyView.hide()
            }
        case .catalog:
            if let catalogMessage {
                emptyView.show(symbol: "music.note.list", title: "Apple Music", message: catalogMessage,
                               action: ("See my music", { [weak self] in
                                   self?.segments.selectedSegmentIndex = Tab.mine.rawValue
                                   self?.tabChanged()
                               }))
            } else if empty {
                emptyView.show(symbol: "magnifyingglass",
                               title: searchText.count >= 2 ? "Nothing found" : "Search Apple Music",
                               message: searchText.count >= 2 ? "Try a different word." : "Find a playlist, station, album or song to wake up to.",
                               action: nil)
            } else {
                emptyView.hide()
            }
        }
    }

    private var hasLibraryAccess: Bool {
        #if DEBUG
        if ProcessInfo.processInfo.environment["FAV_SAMPLE_MUSIC"] == "1" { return true }
        #endif
        return MPMediaLibrary.authorizationStatus() == .authorized
    }

    func numberOfSections(in tableView: UITableView) -> Int { sections.count }
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { sections[section].rows.count }
    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? { sections[section].title }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let row = sections[indexPath.section].rows[indexPath.row]
        let cell = tableView.dequeueReusableCell(withIdentifier: MusicChoiceCell.reuseId, for: indexPath) as! MusicChoiceCell
        cell.configure(row)
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        let choice = sections[indexPath.section].rows[indexPath.row].choice
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        finish(choice)
        dismiss(animated: true)
    }

    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
        self.searchText = searchText.trimmingCharacters(in: .whitespaces)
        if currentTab == .catalog, catalogMessage == nil { searchCatalog(self.searchText) } else { refresh() }
    }

    func searchBarSearchButtonClicked(_ searchBar: UISearchBar) { searchBar.resignFirstResponder() }
}

/// One choice: its artwork (or a tinted symbol tile), title and detail.
private final class MusicChoiceCell: UITableViewCell {
    static let reuseId = "MusicChoiceCell"
    private let art = UIImageView()
    private let titleLabel = UILabel()
    private let detailLabel = UILabel()
    private var loadingURL: URL?

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        art.contentMode = .scaleAspectFill
        art.clipsToBounds = true
        art.layer.cornerRadius = 8
        art.layer.cornerCurve = .continuous
        art.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.font = .systemFont(ofSize: 16, weight: .semibold)
        detailLabel.font = .systemFont(ofSize: 13)
        detailLabel.textColor = .secondaryLabel
        let text = UIStackView(arrangedSubviews: [titleLabel, detailLabel])
        text.axis = .vertical
        text.spacing = 2
        text.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(art)
        contentView.addSubview(text)
        NSLayoutConstraint.activate([
            art.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 12),
            art.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
            art.widthAnchor.constraint(equalToConstant: 46),
            art.heightAnchor.constraint(equalToConstant: 46),
            text.leadingAnchor.constraint(equalTo: art.trailingAnchor, constant: 12),
            text.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -12),
            text.centerYAnchor.constraint(equalTo: contentView.centerYAnchor)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func prepareForReuse() {
        super.prepareForReuse()
        loadingURL = nil
        art.image = nil
    }

    fileprivate func configure(_ row: AppleMusicPickerViewController.Row) {
        titleLabel.text = row.choice.title
        detailLabel.text = row.choice.subtitle
        accessibilityLabel = [row.choice.title, row.choice.subtitle].compactMap { $0 }.joined(separator: ", ")
        if let artwork = row.artwork {
            showArtwork(artwork)
        } else {
            showTile(row.symbol)
            if let url = row.artworkURL {
                loadingURL = url
                ImageService.shared.loadImage(from: url.absoluteString) { [weak self] image in
                    DispatchQueue.main.async {
                        guard let self, self.loadingURL == url, let image else { return }
                        self.showArtwork(image)
                    }
                }
            }
        }
    }

    private func showArtwork(_ image: UIImage) {
        art.image = image
        art.contentMode = .scaleAspectFill
        art.backgroundColor = .clear
    }

    /// No artwork: the kind's symbol on a soft gradient tile
    private func showTile(_ symbol: String) {
        let size = CGSize(width: 92, height: 92)
        let renderer = UIGraphicsImageRenderer(size: size)
        art.image = renderer.image { ctx in
            let colors = [UIColor.systemPink.cgColor, UIColor.systemRed.cgColor] as CFArray
            if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) {
                ctx.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
            }
            let config = UIImage.SymbolConfiguration(pointSize: 34, weight: .semibold)
            if let glyph = UIImage(systemName: symbol, withConfiguration: config)?.withTintColor(.white, renderingMode: .alwaysOriginal) {
                glyph.draw(at: CGPoint(x: (size.width - glyph.size.width) / 2, y: (size.height - glyph.size.height) / 2))
            }
        }
    }
}

/// The picker's empty and message state: a symbol, a title, a line, and
/// one way forward.
private final class MusicPickerEmptyView: UIView {
    private let icon = UIImageView()
    private let titleLabel = UILabel()
    private let messageLabel = UILabel()
    private lazy var actionButton = UIButton.smallActionButton(title: "", style: .primary)
    private var action: (() -> Void)?

    init() {
        super.init(frame: .zero)
        icon.tintColor = .systemPink
        icon.contentMode = .scaleAspectFit
        icon.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.font = .systemFont(ofSize: 18, weight: .bold)
        titleLabel.textAlignment = .center
        titleLabel.numberOfLines = 0
        messageLabel.font = .systemFont(ofSize: 15)
        messageLabel.textColor = .secondaryLabel
        messageLabel.textAlignment = .center
        messageLabel.numberOfLines = 0
        actionButton.contentEdgeInsets = UIEdgeInsets(top: 10, left: 18, bottom: 10, right: 18)
        actionButton.addAction(UIAction { [weak self] _ in self?.action?() }, for: .touchUpInside)
        let stack = UIStackView(arrangedSubviews: [icon, titleLabel, messageLabel, actionButton])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 10
        stack.setCustomSpacing(18, after: messageLabel)
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            icon.heightAnchor.constraint(equalToConstant: 44),
            icon.widthAnchor.constraint(equalToConstant: 44),
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func show(symbol: String, title: String, message: String, action: (title: String, run: () -> Void)?) {
        icon.image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 36, weight: .semibold))
        titleLabel.text = title
        messageLabel.text = message
        self.action = action?.run
        actionButton.setTitle(action?.title, for: .normal)
        actionButton.isHidden = action == nil
        isHidden = false
    }

    func hide() { isHidden = true }
}
