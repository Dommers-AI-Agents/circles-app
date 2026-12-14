import UIKit
import MapKit
import CoreLocation

protocol MomentPlacePickerDelegate: AnyObject {
    /// The user picked a place, a visibility, and (optionally) people to tag.
    func momentPlacePicker(_ picker: MomentPlacePickerViewController,
                           didSelect place: Place,
                           visibility: VideoVisibility,
                           audienceListId: String?,
                           taggedUsers: [TaggedMomentUser],
                           disappearing: Bool)
}

/// Place picker for posting a Moment — same shape as the check-in place
/// selection (My Places sorted by distance / Nearby), with a bubble privacy
/// selector on top so the audience is obvious and adjustable.
class MomentPlacePickerViewController: BaseViewController {

    override var loadsDataOnViewDidLoad: Bool { false }

    weak var delegate: MomentPlacePickerDelegate?
    /// Start with this search typed in (the store's name, when the moment
    /// was started from "Enjoying <store>?"); privacy and tags stay as usual
    var initialQuery: String?
    private var visibility: VideoVisibility
    /// The named Inner Circle list, when the person chose one.
    private var audienceListId: String?
    private var taggedUsers: [TaggedMomentUser] = []
    /// "Disappears after 24 hours" (Wes, 2026-10-18): off every time
    private let disappearRow = DisappearingMomentToggle()

    private var currentLocation: CLLocation?
    private var myPlaces: [Place] = []      // full distance-sorted list
    private var nearbyPlaces: [Place] = []  // network places nearby (not mine)
    private var searchResults: [MKLocalSearchCompletion] = []  // POI suggestions while typing
    private let nearbySearch = NearbyPlaceSearch()             // shared with check-in
    private var isLoading = false

    init(initialVisibility: VideoVisibility, initialAudienceListId: String? = nil) {
        self.visibility = initialVisibility
        self.audienceListId = initialVisibility == .innerCircle ? initialAudienceListId : nil
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    // MARK: - UI

    private let privacyLabel: UILabel = {
        let l = UILabel()
        l.text = "Who can see this?"
        l.font = .systemFont(ofSize: 13, weight: .semibold)
        l.textColor = Constants.Colors.secondaryLabel
        l.translatesAutoresizingMaskIntoConstraints = false
        return l
    }()
    /// The same control every other form uses, so the named Inner Circle
    /// lists show here too. A segmented control sat here before with a lone
    /// "Inner Circle" segment — three lists, one choice (Wes, 2026-09-25).
    private lazy var privacyControl: PrivacyPickerButton = {
        let picker = PrivacyPickerButton(entity: .moment, selected: visibility.option ?? .followers)
        if let audienceListId { picker.select(visibility.option, listId: audienceListId) }
        picker.onChange = { [weak self] option in self?.privacyChanged(option) }
        picker.onEditInnerCircle = { [weak self] in
            self?.navigationController?.pushViewController(InnerCircleListsViewController(), animated: true)
        }
        return picker
    }()

    private lazy var tagPeopleButton: UIButton = {
        let b = UIButton(type: .system)
        b.contentHorizontalAlignment = .leading
        b.titleLabel?.font = .systemFont(ofSize: 14, weight: .medium)
        b.setImage(UIImage(systemName: "person.crop.circle.badge.plus"), for: .normal)
        b.addTarget(self, action: #selector(tagPeopleTapped), for: .touchUpInside)
        b.translatesAutoresizingMaskIntoConstraints = false
        return b
    }()

    /// Simple sharing (MomentSharePreference): says that picking the place
    /// is what posts, so tags and the audience come first.
    private let pickHint: UILabel = {
        let l = UILabel()
        l.font = .systemFont(ofSize: 13, weight: .semibold)
        l.textColor = Constants.Colors.secondaryLabel
        l.numberOfLines = 0
        l.translatesAutoresizingMaskIntoConstraints = false
        return l
    }()
    private var tagButtonHeight: NSLayoutConstraint?
    private let simple = MomentSharePreference.isOn

    private let sourceControl: UISegmentedControl = {
        let c = UISegmentedControl(items: ["My Places", "Nearby"])
        c.selectedSegmentIndex = 0
        c.translatesAutoresizingMaskIntoConstraints = false
        return c
    }()
    private let searchBar: UISearchBar = {
        let s = UISearchBar()
        s.placeholder = "Search places..."
        s.searchBarStyle = .minimal
        s.translatesAutoresizingMaskIntoConstraints = false
        return s
    }()
    private let tableView: UITableView = {
        let t = UITableView()
        t.backgroundColor = Constants.Colors.background
        t.translatesAutoresizingMaskIntoConstraints = false
        t.rowHeight = UITableView.automaticDimension
        t.estimatedRowHeight = 84
        t.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        return t
    }()
    private let chrome = RichListChrome(compactTitle: MomentSharePreference.isOn ? "Where was this?" : "Tag a place", showsHero: false)
    private let loadingIndicator: UIActivityIndicatorView = {
        let i = UIActivityIndicatorView(style: .medium)
        i.hidesWhenStopped = true
        i.translatesAutoresizingMaskIntoConstraints = false
        return i
    }()

    // MARK: - Lifecycle

    override func viewDidLoad() {
        super.viewDidLoad()
        title = simple ? "Where was this?" : "Tag a place"
        view.backgroundColor = Constants.Colors.background
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancelTapped))

        sourceControl.addTarget(self, action: #selector(sourceChanged), for: .valueChanged)
        searchBar.delegate = self
        tableView.delegate = self
        tableView.dataSource = self
        nearbySearch.delegate = self

        [privacyLabel, privacyControl, tagPeopleButton, disappearRow, pickHint, sourceControl, searchBar, tableView, loadingIndicator].forEach { view.addSubview($0) }
        if simple { pickHint.text = "Last step: tap the place and it posts." }
        refreshTagButton()
        setupConstraints()
        chrome.install(in: self, tableView: tableView)
        if let query = initialQuery, !query.isEmpty {
            searchBar.text = query
            searchBar(searchBar, textDidChange: query)
        }
        // The lists must be in hand before the menu is opened
        InnerCircleManager.shared.primeIfNeeded()

        // Load My Places right away (sorts alphabetically until we have a
        // location), then re-sort by distance and load the active tab once the
        // location resolves.
        loadMyPlaces()
        LocationService.shared.recentLocation(timeout: 3) { [weak self] location in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.currentLocation = location
                if let location = location {
                    self.nearbySearch.region = MKCoordinateRegion(
                        center: location.coordinate,
                        latitudinalMeters: 5000, longitudinalMeters: 5000
                    )
                }
                self.myPlaces = self.sortByDistance(self.myPlaces)
                if self.isMyPlaces { self.tableView.reloadData() } else { self.loadNearby() }
            }
        }
    }

    private func setupConstraints() {
        let g = view.safeAreaLayoutGuide
        tagButtonHeight = tagPeopleButton.heightAnchor.constraint(equalToConstant: simple ? 56 : 30)
        tagButtonHeight?.isActive = true
        NSLayoutConstraint.activate([
            privacyLabel.topAnchor.constraint(equalTo: g.topAnchor, constant: 12),
            privacyLabel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            privacyLabel.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),

            privacyControl.topAnchor.constraint(equalTo: privacyLabel.bottomAnchor, constant: 8),
            privacyControl.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            privacyControl.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),

            tagPeopleButton.topAnchor.constraint(equalTo: privacyControl.bottomAnchor, constant: 8),
            tagPeopleButton.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            tagPeopleButton.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),

            disappearRow.topAnchor.constraint(equalTo: tagPeopleButton.bottomAnchor, constant: 8),
            disappearRow.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            disappearRow.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),

            pickHint.topAnchor.constraint(equalTo: disappearRow.bottomAnchor, constant: simple ? 14 : 0),
            pickHint.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            pickHint.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),

            sourceControl.topAnchor.constraint(equalTo: pickHint.bottomAnchor, constant: 10),
            sourceControl.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            sourceControl.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),

            searchBar.topAnchor.constraint(equalTo: sourceControl.bottomAnchor, constant: 8),
            searchBar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 8),
            searchBar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -8),

            tableView.topAnchor.constraint(equalTo: searchBar.bottomAnchor, constant: 4),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            loadingIndicator.centerXAnchor.constraint(equalTo: tableView.centerXAnchor),
            loadingIndicator.topAnchor.constraint(equalTo: tableView.topAnchor, constant: 40)
        ])
    }

    // MARK: - Tag people

    private func refreshTagButton() {
        if simple { refreshTagCard(); return }
        if visibility == .private {
            tagPeopleButton.setTitle("  Tags are off for Only Me moments", for: .normal)
            tagPeopleButton.isEnabled = false
            tagPeopleButton.tintColor = Constants.Colors.secondaryLabel
            return
        }
        tagPeopleButton.isEnabled = true
        tagPeopleButton.tintColor = Constants.Colors.primary
        if taggedUsers.isEmpty {
            tagPeopleButton.setTitle("  Tag people who were there", for: .normal)
        } else {
            let first = taggedUsers[0].displayName
            let summary = taggedUsers.count == 1 ? first : "\(first) +\(taggedUsers.count - 1)"
            tagPeopleButton.setTitle("  With \(summary)", for: .normal)
        }
    }

    /// Simple sharing: tagging is a full-width card ("Tag friends who were
    /// there", with who's tagged under it) so it can't be missed.
    private func refreshTagCard() {
        var config = UIButton.Configuration.filled()
        config.cornerStyle = .large
        config.baseBackgroundColor = Constants.Colors.secondaryBackground
        config.image = UIImage(systemName: taggedUsers.isEmpty ? "person.2.fill" : "person.2.circle.fill",
                               withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold))
        config.imagePadding = 12
        config.titleAlignment = .leading
        config.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14)
        config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { a in
            var a = a; a.font = UIFont.systemFont(ofSize: 16, weight: .semibold); return a
        }
        config.subtitleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { a in
            var a = a; a.font = UIFont.systemFont(ofSize: 13); a.foregroundColor = Constants.Colors.secondaryLabel; return a
        }
        if visibility == .private {
            config.title = "Tag friends"
            config.subtitle = "Off for Only Me moments"
            config.baseForegroundColor = Constants.Colors.secondaryLabel
            tagPeopleButton.isEnabled = false
        } else {
            tagPeopleButton.isEnabled = true
            config.baseForegroundColor = Constants.Colors.primary
            if taggedUsers.isEmpty {
                config.title = "Tag friends who were there"
                config.subtitle = "They'll get a note that you tagged them"
            } else {
                let names = taggedUsers.map(\.displayName)
                config.title = taggedUsers.count == 1 ? "With \(names[0])" : "With \(names[0]) +\(names.count - 1)"
                config.subtitle = "Tap to change who's tagged"
            }
        }
        tagPeopleButton.configuration = config
        tagPeopleButton.contentHorizontalAlignment = .leading
        tagPeopleButton.accessibilityLabel = [config.title, config.subtitle].compactMap { $0 }.joined(separator: ", ")
    }

    @objc private func tagPeopleTapped() {
        let picker = TagPeoplePickerViewController()
        picker.initialSelection = taggedUsers
        // An Inner Circle moment can only be tagged with people who can open
        // it. Otherwise the tag notification lands on someone who taps through
        // to a 403 — and tells them the moment exists at all.
        if visibility == .innerCircle {
            picker.eligibleUserIds = audienceUserIds
            picker.emptyStateOverride = "Add people to your Inner Circle to tag them here"
        }
        picker.onDone = { [weak self] chosen in
            guard let self = self else { return }
            self.taggedUsers = chosen
            self.refreshTagButton()
        }
        present(UINavigationController(rootViewController: picker), animated: true)
    }

    // MARK: - Privacy bubble

    /// Who an Inner Circle moment can reach: the chosen list, else anyone on
    /// any list (the flat index the server keeps).
    private var audienceUserIds: Set<String> {
        if let audienceListId,
           let list = InnerCircleManager.shared.usableLists.first(where: { $0.id == audienceListId }) {
            return Set(list.userIds)
        }
        return Set(InnerCircleManager.shared.list.userIds)
    }

    private func privacyChanged(_ option: PrivacyOption) {
        guard let chosen = option.videoVisibility else { return }
        visibility = chosen
        audienceListId = visibility == .innerCircle ? privacyControl.selectedListId : nil
        if visibility == .private { taggedUsers = [] }
        // Narrowing to Inner Circle drops anyone tagged who isn't on the list,
        // rather than leaving them to be notified about something they can't see.
        if visibility == .innerCircle {
            let allowed = audienceUserIds
            taggedUsers = taggedUsers.filter { allowed.contains($0.id) }
        }
        refreshTagButton()
    }

    // MARK: - Source (My Places / Nearby)

    @objc private func sourceChanged() {
        searchBar.text = ""
        searchResults = []
        savedMatches = []
        if !isMyPlaces && nearbyPlaces.isEmpty {
            loadNearby()
        } else {
            tableView.reloadData()
        }
    }

    private var isMyPlaces: Bool { sourceControl.selectedSegmentIndex == 0 }
    /// The place list for the active tab (shown when not searching).
    private var rows: [Place] { isMyPlaces ? myPlaces : nearbyPlaces }

    // MARK: - Data

    private func loadMyPlaces() {
        setLoading(true)
        PlaceService.shared.getMyPlacesForCheckIn { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.setLoading(false)
                if case .success(let places) = result {
                    self.myPlaces = self.sortByDistance(places)
                }
                // A search typed in before the list arrived matches it now
                if let text = self.searchBar.text, !text.trimmingCharacters(in: .whitespaces).isEmpty {
                    self.searchBar(self.searchBar, textDidChange: text)
                } else if self.isMyPlaces {
                    self.tableView.reloadData()
                }
            }
        }
    }

    private func sortByDistance(_ places: [Place]) -> [Place] {
        guard let loc = currentLocation else { return places.sorted { $0.name < $1.name } }
        return places.sorted { a, b in
            let da = distance(to: a, from: loc)
            let db = distance(to: b, from: loc)
            if let da = da, let db = db { return da < db }
            if da != nil { return true }
            if db != nil { return false }
            return a.name < b.name
        }
    }

    private func distance(to place: Place, from loc: CLLocation) -> CLLocationDistance? {
        guard let lat = place.latitude, let lng = place.longitude else { return nil }
        return loc.distance(from: CLLocation(latitude: lat, longitude: lng))
    }

    /// Nearby = all network places near the user (not the user's own),
    /// distance-sorted. Shared with check-in via PlaceService.getNearbyPlaces.
    private func loadNearby() {
        guard let loc = currentLocation else {
            nearbyPlaces = []
            tableView.reloadData()
            return
        }
        setLoading(true)
        PlaceService.shared.getNearbyPlaces(near: loc) { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.setLoading(false)
                if case .success(let places) = result {
                    self.nearbyPlaces = places
                }
                if !self.isMyPlaces { self.tableView.reloadData() }
            }
        }
    }

    private func setLoading(_ loading: Bool) {
        isLoading = loading
        loading ? loadingIndicator.startAnimating() : loadingIndicator.stopAnimating()
    }

    @objc private func cancelTapped() { dismiss(animated: true) }

    /// Your saves and your network's that match the typed text, shown above
    /// the Apple Maps suggestions (which only know places near you).
    private var savedMatches: [Place] = []
    private var isSearching: Bool { !savedMatches.isEmpty || !searchResults.isEmpty }

    private func updateSavedMatches(_ query: String) {
        savedMatches = SavedPlaceMatcher.matches(query, in: myPlaces + nearbyPlaces,
                                                 name: \.name, address: \.address,
                                                 key: { $0.globalPlaceId ?? $0.id })
    }
}

// MARK: - Table

extension MomentPlacePickerViewController: UITableViewDataSource, UITableViewDelegate {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        // While the user is typing, show POI suggestions (shared with check-in);
        // otherwise the active tab's place list.
        isSearching ? savedMatches.count + searchResults.count : rows.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell

        if isSearching && indexPath.row >= savedMatches.count {
            // POI suggestion (no coordinates until resolved on selection)
            let result = searchResults[indexPath.row - savedMatches.count]
            var card = RichRowCard(title: result.title)
            card.subtitle = result.subtitle.isEmpty ? nil : result.subtitle
            card.leading = .symbol("mappin.and.ellipse", RichStyle.Tint.teal)
            cell.configure(card)
            return cell
        }

        let place = isSearching ? savedMatches[indexPath.row] : rows[indexPath.row]
        var card = RichRowCard(title: place.name)
        card.leading = .image(url: place.photos?.first, placeholder: place.category.systemIconName,
                              tint: place.category.color, round: false)
        card.subtitle = place.address.isEmpty ? nil : place.address
        if let loc = currentLocation, let d = distance(to: place, from: loc) {
            let f = MKDistanceFormatter(); f.unitStyle = .abbreviated
            card.chips.append(RichChip(f.string(fromDistance: d), symbol: "location.fill", tint: RichStyle.Tint.teal))
        }
        if isMyPlaces || isSearching, let circleName = place.circleName {
            card.chips.append(RichChip(circleName, symbol: "circle.circle.fill", tint: RichStyle.Tint.forKey(circleName)))
        }
        cell.configure(card)
        return cell
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        if isSearching && indexPath.row >= savedMatches.count {
            // Resolve the POI suggestion into a Place, then hand it back.
            nearbySearch.resolve(searchResults[indexPath.row - savedMatches.count], near: currentLocation, existingPlaces: myPlaces)
            return
        }
        let place = isSearching ? savedMatches[indexPath.row] : rows[indexPath.row]
        delegate?.momentPlacePicker(self, didSelect: place, visibility: visibility, audienceListId: audienceListId, taggedUsers: taggedUsers,
                                    disappearing: disappearRow.isOn)
    }
}

// MARK: - Search

extension MomentPlacePickerViewController: UISearchBarDelegate {
    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
        let q = searchText.trimmingCharacters(in: .whitespaces)
        if q.isEmpty {
            // Back to the active tab's list
            searchResults = []
            savedMatches = []
            tableView.reloadData()
        } else {
            // Saved places first (instant), then POIs via the shared completer
            updateSavedMatches(q)
            tableView.reloadData()
            nearbySearch.updateQuery(q)
        }
    }

    func searchBarSearchButtonClicked(_ searchBar: UISearchBar) {
        searchBar.resignFirstResponder()
    }
}

// MARK: - NearbyPlaceSearchDelegate (shared POI search)

extension MomentPlacePickerViewController: NearbyPlaceSearchDelegate {
    func nearbyPlaceSearch(_ search: NearbyPlaceSearch, didUpdate completions: [MKLocalSearchCompletion]) {
        searchResults = completions
        tableView.reloadData()
    }

    func nearbyPlaceSearchWillResolve(_ search: NearbyPlaceSearch) {
        setLoading(true)
    }

    func nearbyPlaceSearch(_ search: NearbyPlaceSearch, didResolve place: Place) {
        setLoading(false)
        delegate?.momentPlacePicker(self, didSelect: place, visibility: visibility, audienceListId: audienceListId, taggedUsers: taggedUsers,
                                    disappearing: disappearRow.isOn)
    }

    func nearbyPlaceSearch(_ search: NearbyPlaceSearch, didFailWith error: Error) {
        setLoading(false)
        showError(FriendlyError.message(for: error))
    }
}
