import UIKit
import MediaPlayer
import MusicKit
import FavWidgetsCore

/// Picks what a Wake Up alarm plays (Wes, 2026-12-18). "My music" is the
/// person's own library (bought, synced, or their playlists), which plays
/// without a subscription; "Apple Music" searches the catalog, for
/// subscribers. Hands back one AppleMusicChoice, or nil on Cancel.
final class AppleMusicPickerViewController: BaseViewController, UITableViewDataSource, UITableViewDelegate, UISearchBarDelegate {

    var onFinish: ((AppleMusicChoice?) -> Void)?

    private struct Row {
        let choice: AppleMusicChoice
        let symbol: String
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
    private let searchBar: UISearchBar = {
        let bar = UISearchBar()
        bar.searchBarStyle = .minimal
        bar.placeholder = "Search your music"
        bar.translatesAutoresizingMaskIntoConstraints = false
        return bar
    }()
    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .insetGrouped)
        table.register(UITableViewCell.self, forCellReuseIdentifier: "row")
        table.translatesAutoresizingMaskIntoConstraints = false
        table.keyboardDismissMode = .onDrag
        return table
    }()
    private let messageLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 15)
        label.textColor = .secondaryLabel
        label.numberOfLines = 0
        label.textAlignment = .center
        label.isHidden = true
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Wake up to"
        view.backgroundColor = .systemGroupedBackground
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancelTapped))
        searchBar.delegate = self
        tableView.dataSource = self
        tableView.delegate = self
        [segments, searchBar, tableView, messageLabel].forEach(view.addSubview)
        NSLayoutConstraint.activate([
            segments.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            segments.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            segments.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            searchBar.topAnchor.constraint(equalTo: segments.bottomAnchor, constant: 6),
            searchBar.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 8),
            searchBar.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -8),
            tableView.topAnchor.constraint(equalTo: searchBar.bottomAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            messageLabel.topAnchor.constraint(equalTo: searchBar.bottomAnchor, constant: 40),
            messageLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32),
            messageLabel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32)
        ])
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
        searchBar.placeholder = currentTab == .mine ? "Search your music" : "Search Apple Music"
        if currentTab == .catalog { prepareCatalog() }
        refresh()
    }

    // MARK: My music

    private func loadMyMusic() {
        let load = { [weak self] in
            guard let self else { return }
            guard MPMediaLibrary.authorizationStatus() == .authorized else {
                self.showMessage("FavCircles needs access to your music to play it when your alarm stops. You can allow it in Settings → Circles → Media & Apple Music.")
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
        let playlists = (MPMediaQuery.playlists().collections as? [MPMediaPlaylist] ?? [])
            .filter { !$0.items.isEmpty }
            .map { Row(choice: AppleMusicChoice(kind: .playlist, source: .library, id: id($0.persistentID),
                                                title: $0.name ?? "Playlist", subtitle: "\($0.count) songs"),
                       symbol: "music.note.list") }
        let albums = (MPMediaQuery.albums().collections ?? []).compactMap { album -> Row? in
            guard let first = album.representativeItem else { return nil }
            return Row(choice: AppleMusicChoice(kind: .album, source: .library, id: id(first.albumPersistentID),
                                                title: first.albumTitle ?? "Album", subtitle: first.albumArtist ?? first.artist),
                       symbol: "square.stack")
        }
        let songs = (MPMediaQuery.songs().items ?? []).prefix(400).map {
            Row(choice: AppleMusicChoice(kind: .song, source: .library, id: id($0.persistentID),
                                         title: $0.title ?? "Song", subtitle: $0.artist), symbol: "music.note")
        }
        return [Section(title: "Playlists", rows: playlists), Section(title: "Albums", rows: albums),
                Section(title: "Songs", rows: Array(songs))].filter { !$0.rows.isEmpty }
    }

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
                catalog = [
                    Section(title: "Playlists", rows: result.playlists.map {
                        Row(choice: AppleMusicChoice(kind: .playlist, source: .catalog, id: $0.id.rawValue, title: $0.name, subtitle: $0.curatorName),
                            symbol: "music.note.list") }),
                    Section(title: "Stations", rows: result.stations.map {
                        Row(choice: AppleMusicChoice(kind: .station, source: .catalog, id: $0.id.rawValue, title: $0.name, subtitle: "Station"),
                            symbol: "dot.radiowaves.left.and.right") }),
                    Section(title: "Albums", rows: result.albums.map {
                        Row(choice: AppleMusicChoice(kind: .album, source: .catalog, id: $0.id.rawValue, title: $0.title, subtitle: $0.artistName),
                            symbol: "square.stack") }),
                    Section(title: "Songs", rows: result.songs.map {
                        Row(choice: AppleMusicChoice(kind: .song, source: .catalog, id: $0.id.rawValue, title: $0.title, subtitle: $0.artistName),
                            symbol: "music.note") })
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
            return catalog
        }
    }

    private func refresh() {
        tableView.reloadData()
        let empty = sections.isEmpty
        switch currentTab {
        case .mine:
            if MPMediaLibrary.authorizationStatus() == .authorized {
                showMessage(empty ? (searchText.isEmpty
                    ? "No music on this phone yet. Songs you buy or sync, and playlists you make, show up here."
                    : "Nothing in your music matches that.") : nil)
            }
        case .catalog:
            showMessage(catalogMessage ?? (empty ? "Search for a playlist, station, album or song." : nil))
        }
    }

    private func showMessage(_ text: String?) {
        messageLabel.text = text
        messageLabel.isHidden = text == nil
    }

    func numberOfSections(in tableView: UITableView) -> Int { sections.count }
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { sections[section].rows.count }
    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? { sections[section].title }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let row = sections[indexPath.section].rows[indexPath.row]
        let cell = tableView.dequeueReusableCell(withIdentifier: "row", for: indexPath)
        var content = UIListContentConfiguration.subtitleCell()
        content.text = row.choice.title
        content.secondaryText = row.choice.subtitle
        content.image = UIImage(systemName: row.symbol)
        content.imageProperties.tintColor = Constants.Colors.primary
        cell.contentConfiguration = content
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        let choice = sections[indexPath.section].rows[indexPath.row].choice
        finish(choice)
        dismiss(animated: true)
    }

    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
        self.searchText = searchText.trimmingCharacters(in: .whitespaces)
        if currentTab == .catalog, catalogMessage == nil { searchCatalog(self.searchText) } else { refresh() }
    }
}
