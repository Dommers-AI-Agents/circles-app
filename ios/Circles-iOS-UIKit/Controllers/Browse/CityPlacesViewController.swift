import UIKit
import MapKit

/// Map pin carrying its venue so the marker can show the category glyph, the
/// callout can name who added it, and tapping through can open the place page.
final class VenueAnnotation: MKPointAnnotation {
    let venue: CityVenue
    var category: PlaceCategory { PlaceCategory(rawValue: venue.category) ?? .other }
    init(venue: CityVenue) {
        self.venue = venue
        super.init()
    }
}

/// Third level of the location lens: every venue in a city, drawn from ALL the
/// user's network (own + shared), each showing who added it and its rating.
/// Filter by People (Everyone / Me / a connection) and by category; tap a row or
/// a pin to open the real place page (back returns to the filtered view).
final class CityPlacesViewController: BaseTableViewController {

    private let cityKey: String
    private let titleText: String
    private var allVenues: [CityVenue] = []
    private var people: [BrowsePerson] = []
    private var selectedGroup: PlaceCategoryGroup = .all
    private var selectedPersonId: String = PeopleFilter.everyone

    private enum PeopleFilter { static let everyone = "__all"; static let me = "me" }

    private let mapView: MKMapView = {
        let m = MKMapView()
        m.isRotateEnabled = false
        m.isPitchEnabled = false
        m.autoresizingMask = [.flexibleWidth]
        return m
    }()
    private let peopleBar: BrowseChipBar = {
        let b = BrowseChipBar(); b.autoresizingMask = [.flexibleWidth]; return b
    }()
    private let chipBar: CategoryChipBar = {
        let bar = CategoryChipBar(); bar.autoresizingMask = [.flexibleWidth]; return bar
    }()

    private let mapHeight: CGFloat = 200
    private let barHeight: CGFloat = 48
    private lazy var chrome = RichListChrome(compactTitle: titleText)
    private var showsPeopleBar = false
    private var headerWidth: CGFloat = 0

    override var emptyStateMessage: String? { "No places here yet." }

    /// The empty screen's way forward (2026-11-02: never a dead end)
    override var emptyStateActionTitle: String? { NextStep.addPlace.title }
    override func emptyStateActionTapped() {
        if presentingViewController != nil, navigationController?.viewControllers.first === self {
            dismiss(animated: true) { NextStepNavigator.addPlace() }
        } else {
            NextStepNavigator.addPlace()
        }
    }

    init(cityKey: String, titleText: String) {
        self.cityKey = cityKey
        self.titleText = titleText
        super.init(style: .plain)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = titleText
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 104
        chrome.install(in: self, tableView: tableView)
        configureHero(subtitle: nil)
        mapView.delegate = self
        chipBar.onSelect = { [weak self] group in self?.selectedGroup = group; self?.refresh() }
        peopleBar.onSelect = { [weak self] id in self?.selectedPersonId = id; self?.refresh() }
        buildHeader(showPeople: false)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // The header is laid out by width: redo it once the width is known
        if tableView.bounds.width != headerWidth { buildHeader(showPeople: showsPeopleBar) }
    }

    override func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    /// The city's name over the faces of who saved here (or a city tile)
    private func configureHero(subtitle: String?) {
        chrome.hero.configure(title: titleText, subtitle: subtitle,
                              symbol: people.isEmpty ? "building.2.fill" : nil,
                              tint: RichStyle.Tint.forKey(titleText),
                              faces: people.prefix(6).map(\.profilePicture))
    }

    /// The city's header, the map, and the filters. Rich: the header first
    /// and the map as a rounded card, all over the wash.
    private func buildHeader(showPeople: Bool) {
        showsPeopleBar = showPeople
        let width = tableView.bounds.width > 0 ? tableView.bounds.width : view.bounds.width
        headerWidth = tableView.bounds.width
        var heroHeight: CGFloat = 0
        if chrome.isRich {
            heroHeight = chrome.hero.systemLayoutSizeFitting(
                CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
                withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height
        }
        let height = heroHeight + mapHeight + (showPeople ? barHeight : 0) + barHeight
        let container = UIView(frame: CGRect(x: 0, y: 0, width: width, height: height))
        container.autoresizingMask = [.flexibleWidth]

        if chrome.isRich {
            chrome.hero.frame = CGRect(x: 0, y: 0, width: width, height: heroHeight)
            chrome.hero.autoresizingMask = [.flexibleWidth]
            container.addSubview(chrome.hero)
            mapView.frame = CGRect(x: 16, y: heroHeight, width: width - 32, height: mapHeight - 8)
            mapView.layer.cornerRadius = 20
            mapView.layer.cornerCurve = .continuous
            mapView.clipsToBounds = true
        } else {
            mapView.frame = CGRect(x: 0, y: 0, width: width, height: mapHeight)
        }
        container.addSubview(mapView)
        var y = heroHeight + mapHeight
        if showPeople {
            peopleBar.frame = CGRect(x: 0, y: y, width: width, height: barHeight)
            container.addSubview(peopleBar)
            y += barHeight
        }
        chipBar.frame = CGRect(x: 0, y: y, width: width, height: barHeight)
        container.addSubview(chipBar)

        tableView.tableHeaderView = container
    }

    // MARK: - Data

    private var filteredVenues: [CityVenue] {
        allVenues.filter { venue in
            let categoryOK = selectedGroup == .all || selectedGroup.matches(venue.category)
            let personOK: Bool
            switch selectedPersonId {
            case PeopleFilter.everyone: personOK = true
            case PeopleFilter.me:       personOK = venue.savedByMe
            default:                    personOK = venue.savers.contains { $0.id == selectedPersonId }
            }
            return categoryOK && personOK
        }
    }

    override func loadData(completion: (() -> Void)? = nil) {
        BrowseService.shared.getCityPlaces(cityKey: cityKey) { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { completion?(); return }
                switch result {
                case .success(let resp):
                    self.allVenues = resp.places
                    self.people = resp.people
                    self.chipBar.setGroups(PlaceCategoryGroup.present(in: self.allVenues.map { $0.category }), selected: .all)
                    self.configurePeopleBar()
                    self.refresh()
                    if self.allVenues.isEmpty { self.showEmptyState() }
                case .failure(let error):
                    self.showError(error)
                }
                completion?()
            }
        }
    }

    /// Build the People filter (Everyone / Me / each connection with places here).
    /// Only shown when someone besides you has a place in this city.
    private func configurePeopleBar() {
        guard !people.isEmpty else { buildHeader(showPeople: false); return }
        var items: [BrowseChipBar.Item] = [
            .init(id: PeopleFilter.everyone, title: "Everyone"),
            .init(id: PeopleFilter.me, title: "Me")
        ]
        items += people.map { .init(id: $0.id, title: $0.name) }
        peopleBar.setItems(items, selectedId: selectedPersonId)
        buildHeader(showPeople: true)
    }

    private func refresh() {
        tableView.reloadData()
        updateMap()
        updateHeaderStat()
    }

    private func updateHeaderStat() {
        let venues = filteredVenues
        let group = selectedGroup == .all ? nil : selectedGroup.title
        let hood = CityPlacesCopy.densestNeighborhood(venues.map(\.neighborhood))
        guard chrome.isRich else {
            navigationItem.prompt = CityPlacesCopy.stat(count: venues.count, groupTitle: group, neighborhood: hood)
            return
        }
        // Rich: the count lives in the header, under the city's name
        configureHero(subtitle: CityPlacesCopy.summary(count: venues.count, groupTitle: group,
                                                       people: people.count, neighborhood: hood))
        buildHeader(showPeople: showsPeopleBar)
    }

    private func updateMap() {
        mapView.removeAnnotations(mapView.annotations)
        let annotations: [VenueAnnotation] = filteredVenues.compactMap { venue in
            guard let coord = venue.coordinate else { return nil }
            let a = VenueAnnotation(venue: venue)
            a.coordinate = coord
            a.title = venue.name
            // Callout subtitle: who added it (+ rating when present).
            a.subtitle = [venue.ratingText, venue.addedByText].compactMap { $0 }.joined(separator: " · ")
            return a
        }
        mapView.addAnnotations(annotations)
        if !annotations.isEmpty { mapView.showAnnotations(annotations, animated: false) }
    }

    /// Fetch the full place and push the real place page. Back returns here with
    /// the current filters intact (it's the same nav stack).
    private func openPlace(_ venue: CityVenue) {
        let loading = AlertPresenter.showLoading(from: self)
        PlaceService.shared.fetchPlaceById(id: venue.placeId) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: false) {
                    guard let self = self else { return }
                    switch result {
                    case .success(let place):
                        self.navigationController?.pushViewController(PlaceDetailViewController(place: place), animated: true)
                    case .failure(let error):
                        self.showError(error)
                    }
                }
            }
        }
    }

    // MARK: - Table

    override func numberOfSections(in tableView: UITableView) -> Int { 1 }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        filteredVenues.count
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        cell.configure(Self.card(for: filteredVenues[indexPath.row]))
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        openPlace(filteredVenues[indexPath.row])
    }
}

// MARK: - Card

extension CityPlacesViewController {
    /// A venue as a card: its category tile, rating, "Café · South End", the
    /// circles it's in and who added it
    static func card(for venue: CityVenue) -> RichRowCard {
        let category = PlaceCategory(rawValue: venue.category) ?? .other
        var card = RichRowCard(title: venue.name)
        card.leading = .symbol(category.systemIconName, category.color)
        if let rating = venue.ratingText { card.badge = (rating, RichStyle.Tint.yellow) }
        card.subtitle = venue.subtitle
        card.chips = CityPlacesCopy.circleChips(venue.circles.map(\.name)).map {
            $0.hasPrefix("+") ? RichChip($0, tint: RichStyle.Tint.gray) : RichChip($0, symbol: "circle.circle.fill")
        }
        card.footnote = venue.addedByText
        card.trailing = .chevron
        return card
    }
}

extension CityPlacesViewController: MKMapViewDelegate {
    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        guard !(annotation is MKUserLocation) else { return nil }
        let id = "venuePin"
        let view = (mapView.dequeueReusableAnnotationView(withIdentifier: id) as? MKMarkerAnnotationView)
            ?? MKMarkerAnnotationView(annotation: annotation, reuseIdentifier: id)
        view.annotation = annotation
        view.canShowCallout = true
        view.rightCalloutAccessoryView = UIButton(type: .detailDisclosure)
        if let venue = annotation as? VenueAnnotation {
            view.markerTintColor = venue.category.color
            view.glyphImage = UIImage(systemName: venue.category.systemIconName)
        } else {
            view.markerTintColor = Constants.Colors.primary
        }
        return view
    }

    func mapView(_ mapView: MKMapView, annotationView view: MKAnnotationView, calloutAccessoryControlTapped control: UIControl) {
        if let venue = (view.annotation as? VenueAnnotation)?.venue { openPlace(venue) }
    }
}
