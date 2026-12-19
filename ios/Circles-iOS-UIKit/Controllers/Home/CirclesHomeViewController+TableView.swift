import UIKit
import FavWidgetsCore
import MapKit
import CoreLocation

// SearchSection model and the dropdown/table delegate & data source for
// CirclesHomeViewController. Extracted from the main controller (Wave 4).

// MARK: - Search sheet sections
// One sheet for everything (Wes, 2026-10-29): PLACES (every matched saved
// place, nearest first), PEOPLE, then NEARBY (catalog + Apple venues), each
// header with its count. HomeSearchPlan says how many rows each gets.
enum SearchSection: Int, CaseIterable {
    case widgets
    case places
    case people
    case suggested
    /// One line: searching / offline / failed (tap to retry)
    case status
    /// Focused, empty bar: the person's recent searches…
    case recent
    /// …and one-tap category searches
    case browse
}

// MARK: - Dropdown TableView Delegate & DataSource
extension CirclesHomeViewController: UITableViewDelegate, UITableViewDataSource {
    func numberOfSections(in tableView: UITableView) -> Int {
        // Only the search overlay is sectioned (Places / People); every other
        // shared table stays single-section.
        return tableView == searchResultsTableView ? SearchSection.allCases.count : 1
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        if tableView == placesListTableView {
            return distanceSortedPlaces.count
        } else if tableView == searchResultsTableView {
            let plan = searchPlan
            switch SearchSection(rawValue: section) {
            case .widgets: return plan.widgetRows
            case .places: return plan.placeRows
            case .suggested: return plan.suggestedSectionRows
            case .people: return plan.peopleSectionRows
            case .status: return plan.statusRows
            case .recent: return plan.recentRows
            case .browse: return plan.browseRows
            case .none: return 0
            }
        }
        return 0
    }
    
    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        if tableView == placesListTableView {
            let cell = tableView.dequeueReusableCell(withIdentifier: "HomePlaceListCell", for: indexPath) as! QuickAccessPlaceCell
            guard indexPath.row < distanceSortedPlaces.count else { return cell }
            let entry = distanceSortedPlaces[indexPath.row]
            let distanceText = entry.distance.map { listDistanceFormatter.string(fromDistance: $0) }
            cell.configure(with: entry.place, isSelected: false, distanceText: distanceText,
                           savedBy: savedByText(entry.savedBy))
            return cell
        } else if tableView == searchResultsTableView {
            let query = (searchBar.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            switch SearchSection(rawValue: indexPath.section) {
            case .status:
                let cell = tableView.dequeueReusableCell(withIdentifier: "SearchResultCell", for: indexPath)
                let status = searchPlan.status ?? .searching
                var content = cell.defaultContentConfiguration()
                content.text = status.text
                content.textProperties.font = UIFont.systemFont(ofSize: 14)
                content.textProperties.color = Constants.Colors.secondaryLabel
                switch status {
                case .searching:
                    let spinner = UIActivityIndicatorView(style: .medium)
                    spinner.startAnimating()
                    cell.accessoryView = spinner
                    content.image = UIImage(systemName: "magnifyingglass")
                case .offline:
                    cell.accessoryView = nil
                    content.image = UIImage(systemName: "wifi.slash")
                case .failed:
                    cell.accessoryView = nil
                    content.image = UIImage(systemName: "arrow.clockwise")
                case .noMatches:
                    cell.accessoryView = nil
                    content.image = UIImage(systemName: "magnifyingglass")
                }
                content.imageProperties.tintColor = Constants.Colors.secondaryLabel
                cell.accessoryType = .none
                cell.contentConfiguration = content
                return cell
            case .recent:
                let cell = tableView.dequeueReusableCell(withIdentifier: "SearchResultCell", for: indexPath)
                cell.accessoryView = nil
                cell.accessoryType = .none
                let recents = visibleRecentSearches
                guard indexPath.row < recents.count else { return cell }
                configureRecentCell(cell, item: recents[indexPath.row])
                return cell
            case .browse:
                let cell = tableView.dequeueReusableCell(withIdentifier: "SearchResultCell", for: indexPath)
                cell.accessoryView = nil
                cell.accessoryType = .disclosureIndicator
                let items = HomeSearchBrowseItem.all
                guard indexPath.row < items.count else { return cell }
                var content = cell.defaultContentConfiguration()
                content.text = items[indexPath.row].title
                content.secondaryText = "Near you"
                content.secondaryTextProperties.color = Constants.Colors.secondaryLabel
                content.secondaryTextProperties.font = UIFont.systemFont(ofSize: 13)
                content.image = UIImage(systemName: items[indexPath.row].symbolName)
                content.imageProperties.tintColor = Constants.Colors.primary
                cell.contentConfiguration = content
                return cell
            default:
                break
            }

            // "Show all N": the last row of a section All cut short
            if let more = showAllRow(at: indexPath) {
                let cell = tableView.dequeueReusableCell(withIdentifier: "SearchResultCell", for: indexPath)
                cell.accessoryView = nil
                cell.accessoryType = .disclosureIndicator
                var content = cell.defaultContentConfiguration()
                content.text = more.title
                content.textProperties.color = Constants.Colors.primary
                content.textProperties.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
                content.image = UIImage(systemName: "list.bullet")
                content.imageProperties.tintColor = Constants.Colors.primary
                cell.contentConfiguration = content
                return cell
            }

            // WIDGETS section: tap to open that widget
            if SearchSection(rawValue: indexPath.section) == .widgets {
                let cell = tableView.dequeueReusableCell(withIdentifier: "SearchResultCell", for: indexPath)
                cell.accessoryView = nil
                cell.accessoryType = .disclosureIndicator
                let widgets = matchedWidgets
                guard indexPath.row < widgets.count else { return cell }
                let widget = widgets[indexPath.row]
                var content = cell.defaultContentConfiguration()
                content.text = widget.title
                content.secondaryText = "Widget · \(widget.subtitle)"
                content.secondaryTextProperties.color = Constants.Colors.secondaryLabel
                content.secondaryTextProperties.font = UIFont.systemFont(ofSize: 13)
                content.secondaryTextProperties.numberOfLines = 1
                content.image = UIImage(systemName: widget.symbolName)
                content.imageProperties.tintColor = UIColor(hex: widget.accentHex)
                cell.contentConfiguration = content
                return cell
            }

            // PEOPLE section: a person result
            if SearchSection(rawValue: indexPath.section) == .people {
                let cell = tableView.dequeueReusableCell(withIdentifier: "SearchResultCell", for: indexPath)
                cell.accessoryView = nil
                cell.accessoryType = .none
                guard indexPath.row < searchedUsers.count else { return cell }
                let user = searchedUsers[indexPath.row]

                var content = cell.defaultContentConfiguration()
                content.attributedText = highlighted(user.displayName, query: query)

                let isConnected = user.connectionStatus == "connected" || user.connectionStatus == "accepted"
                let isFollowing = user.isFollowing == true
                if isConnected {
                    content.secondaryText = "Connected · tap to see on map"
                } else if isFollowing {
                    content.secondaryText = "Following · tap to see on map"
                } else {
                    content.secondaryText = "Tap to view profile"
                }
                content.secondaryTextProperties.color = Constants.Colors.secondaryLabel
                content.secondaryTextProperties.font = UIFont.systemFont(ofSize: 13)
                content.image = UIImage(systemName: "person.crop.circle.fill")
                content.imageProperties.tintColor = Constants.Colors.primary
                cell.contentConfiguration = content
                cell.accessoryType = (isConnected || isFollowing) ? .none : .disclosureIndicator
                return cell
            }

            // PLACES section: somewhere already saved, by this user or by
            // their network. The row is the point — the map filtering alone
            // gave the user nothing to tap.
            if SearchSection(rawValue: indexPath.section) == .places {
                let cell = tableView.dequeueReusableCell(withIdentifier: "SearchResultCell", for: indexPath)
                cell.accessoryView = nil
                // Tap opens the place; a long press peeks at it without
                // leaving the search (it replaced an 'i' beside the chevron)
                cell.accessoryType = .disclosureIndicator
                let places = visibleFilteredPlaces
                guard indexPath.row < places.count else { return cell }
                let place = places[indexPath.row]

                var content = cell.defaultContentConfiguration()
                content.attributedText = highlighted(place.name, query: query)
                let savers = searchSaverCounts[place.id]
                    ?? .init(count: 1, includesYou: place.isAddedByCurrentUser,
                             firstName: place.addedByUser?.displayName.split(separator: " ").first.map(String.init))
                content.secondaryText = SearchRowSubtitle.make(
                    distance: searchDistances[place.id].map { listDistanceFormatter.string(fromDistance: $0) },
                    source: .saved(savers),
                    address: place.address)
                content.secondaryTextProperties.color = Constants.Colors.secondaryLabel
                content.secondaryTextProperties.font = UIFont.systemFont(ofSize: 13)
                content.secondaryTextProperties.numberOfLines = 1
                content.image = UIImage(systemName: place.category.symbolName)
                content.imageProperties.tintColor = Constants.Colors.primary
                cell.contentConfiguration = content
                return cell
            }

            // SUGGESTED section: a nearby global venue nobody in your
            // network has saved — tap to view, 'i' to peek
            if SearchSection(rawValue: indexPath.section) == .suggested {
                let cell = tableView.dequeueReusableCell(withIdentifier: "SearchResultCell", for: indexPath)
                cell.accessoryView = nil
                cell.accessoryType = .disclosureIndicator
                guard indexPath.row < visibleSuggestedRows.count else { return cell }
                let row = visibleSuggestedRows[indexPath.row]
                let suggestion = row.place

                var content = cell.defaultContentConfiguration()
                content.attributedText = highlighted(suggestion.name, query: query)
                var source: SearchRowSubtitle.Source = .favCircles
                if case .apple = row { source = .appleMaps }
                content.secondaryText = SearchRowSubtitle.make(
                    distance: suggestedDistances[row.id].map { listDistanceFormatter.string(fromDistance: $0) },
                    source: source, address: suggestion.address)
                content.secondaryTextProperties.color = Constants.Colors.secondaryLabel
                content.secondaryTextProperties.font = UIFont.systemFont(ofSize: 13)
                // Catalog venues keep their sparkle; an Apple Maps venue is a
                // pin nobody has saved yet.
                if case .apple = row {
                    content.image = UIImage(systemName: "mappin.and.ellipse")
                    content.imageProperties.tintColor = Constants.Colors.primary
                } else {
                    content.image = UIImage(systemName: "sparkles")
                    content.imageProperties.tintColor = .systemOrange
                }
                cell.contentConfiguration = content
                return cell
            }

        }

        return UITableViewCell()
    }
    
    func tableView(_ tableView: UITableView, heightForRowAt indexPath: IndexPath) -> CGFloat {
        if tableView == placesListTableView {
            return 72 // QuickAccessPlaceCell's designed row height
        }
        if tableView == searchResultsTableView {
            return SearchSheetLayout.rowHeight // the sheet's height math assumes it
        }
        // Use automatic dimensions for all table views to avoid constraint conflicts
        return UITableView.automaticDimension
    }

    // Search overlay section headers (PLACES / PEOPLE) — hidden when the
    // section is empty so a places-only or people-only search reads cleanly.
    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        guard tableView == searchResultsTableView else { return nil }
        return searchSectionTitle(section)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        guard tableView == searchResultsTableView else { return 0 }
        // Same rule as the titles: a header exactly where a title is
        return searchSectionTitle(section) == nil ? 0 : SearchSheetLayout.headerHeight
    }

    /// The header over a section, nil when it has no rows (or no header).
    /// Results sections have none: the handle's chips (All | Places 6 |
    /// Nearby 8) already name and count them, and each row's second line
    /// says where it's from (Wes, 2026-11-07). Same rule as
    /// SearchSheetLayout.contentHeight.
    func searchSectionTitle(_ section: Int) -> String? {
        let plan = searchPlan
        switch SearchSection(rawValue: section) {
        case .recent: return plan.recentRows == 0 ? nil : "RECENT"
        case .browse: return plan.browseRows == 0 ? nil : "BROWSE NEARBY"
        case .widgets, .places, .suggested, .people, .status, .none: return nil
        }
    }
    
    /// The place behind a search result row (yours/your network's, or nearby).
    func searchResultPlace(at indexPath: IndexPath) -> (place: Place, circle: Circle?)? {
        switch SearchSection(rawValue: indexPath.section) {
        case .places:
            let places = visibleFilteredPlaces
            guard indexPath.row < places.count else { return nil }
            let place = places[indexPath.row]
            return (place, resolveCircle(for: place))
        case .suggested:
            guard showAllRow(at: indexPath) == nil, indexPath.row < visibleSuggestedRows.count else { return nil }
            return (visibleSuggestedRows[indexPath.row].place, nil)
        default:
            return nil
        }
    }

    // Long-press a place result: Peek (the half sheet, search kept) or Open.
    // It replaced an 'i' button that sat beside the chevron (Wes, 2026-11-07).
    func tableView(_ tableView: UITableView, contextMenuConfigurationForRowAt indexPath: IndexPath,
                   point: CGPoint) -> UIContextMenuConfiguration? {
        guard tableView == searchResultsTableView, let result = searchResultPlace(at: indexPath) else { return nil }
        return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
            UIMenu(children: [
                UIAction(title: "Peek", image: UIImage(systemName: "eye")) { _ in
                    self?.presentSearchPreview(place: result.place, circle: result.circle)
                },
                UIAction(title: "Open", image: UIImage(systemName: "arrow.up.forward")) { _ in
                    guard let self else { return }
                    self.tableView(tableView, didSelectRowAt: indexPath)
                }
            ])
        }
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)

        if tableView == placesListTableView {
            guard indexPath.row < distanceSortedPlaces.count else { return }
            presentDetailForPlace(distanceSortedPlaces[indexPath.row].place)
            return
        }

        if tableView == searchResultsTableView {
            if let more = showAllRow(at: indexPath) {
                selectSearchScope(more.scope)
                return
            }
            switch SearchSection(rawValue: indexPath.section) {
            case .widgets:
                let widgets = matchedWidgets
                guard indexPath.row < widgets.count else { return }
                let id = widgets[indexPath.row].id
                AnalyticsService.shared.logEvent("home_search_widget_opened", parameters: ["widget": id])
                let widget = widgets[indexPath.row]
                recentSearches.record(RecentSearchItem(kind: .widget, id: id, title: widget.title,
                                                       subtitle: "Widget", symbolName: widget.symbolName))
                resetSearch()
                showWidgetsTab(openingWidget: id)
            case .places:
                let places = visibleFilteredPlaces
                guard indexPath.row < places.count else { return }
                // The search (query, pins, sheet) survives the push and the pop
                let place = places[indexPath.row]
                reportSearchOutcome(tapped: IDNormalizer.isSameUser(place.addedBy, AuthService.shared.getUserId() ?? "") ? .own : .network,
                                    name: place.name)
                recentSearches.record(RecentSearchItem(kind: .place, id: place.id, title: place.name,
                                                       subtitle: place.address, globalPlaceId: place.globalPlaceId))
                searchBar.resignFirstResponder()
                presentDetailForPlace(place)
            case .people:
                guard indexPath.row < searchedUsers.count else { return }
                reportSearchOutcome(tapped: .person, name: nil)
                selectSearchedUser(searchedUsers[indexPath.row])
            case .suggested:
                guard indexPath.row < visibleSuggestedRows.count else { return }
                let row = visibleSuggestedRows[indexPath.row]
                if case .apple(let venue) = row { reportSearchOutcome(tapped: .apple, name: venue.name) }
                else { reportSearchOutcome(tapped: .catalog, name: row.place.name) }
                switch row {
                case .global(let suggestion):
                    let place = suggestion.toLegacyPlace()
                    recentSearches.record(RecentSearchItem(kind: .place, id: place.id, title: place.name,
                                                           subtitle: place.address, globalPlaceId: place.globalPlaceId ?? place.id))
                case .apple(let venue):
                    // Not on FavCircles yet: nothing to reopen, so the name as a search
                    recentSearches.record(venue.name)
                }
                searchBar.text = ""
                searchBar.resignFirstResponder()
                endSearch(keepFocus: false)
                switch row {
                case .global(let suggestion):
                    let detailVC = PlaceDetailViewController(place: suggestion.toLegacyPlace())
                    navigationController?.pushViewController(detailVC, animated: true)
                case .apple(let venue):
                    openAppleResult(venue)
                }
            case .status:
                if searchPlan.status == .failed || searchPlan.status == .offline { retryFailedSearch() }
            case .recent:
                let recents = visibleRecentSearches
                guard indexPath.row < recents.count else { return }
                openRecent(recents[indexPath.row])
            case .browse:
                let items = HomeSearchBrowseItem.all
                guard indexPath.row < items.count else { return }
                AnalyticsService.shared.logEvent("home_search_browse", parameters: ["category": items[indexPath.row].query])
                runSearch(items[indexPath.row].query)
            case .none:
                break
            }
        }
    }

    /// The "Show all N people / nearby" row, when `indexPath` is one.
    func showAllRow(at indexPath: IndexPath) -> (scope: HomeSearchScope, title: String)? {
        let plan = searchPlan
        switch SearchSection(rawValue: indexPath.section) {
        case .people where plan.morePeople && indexPath.row == plan.peopleRows:
            return (.people, "Show all \(plan.peopleTotal) people")
        case .suggested where plan.moreNearby && indexPath.row == plan.suggestedRows:
            return (.nearby, "Show all \(plan.suggestedTotal) nearby")
        default:
            return nil
        }
    }

    /// Swipe a recent search away.
    func tableView(_ tableView: UITableView, trailingSwipeActionsConfigurationForRowAt indexPath: IndexPath) -> UISwipeActionsConfiguration? {
        guard tableView == searchResultsTableView, SearchSection(rawValue: indexPath.section) == .recent else { return nil }
        let recents = visibleRecentSearches
        guard indexPath.row < recents.count else { return nil }
        let item = recents[indexPath.row]
        let remove = UIContextualAction(style: .destructive, title: "Remove") { [weak self] _, _, done in
            self?.recentSearches.remove(item)
            self?.refreshSearchOverlay()
            done(true)
        }
        return UISwipeActionsConfiguration(actions: [remove])
    }
}

// MARK: - Saving an Apple Maps venue from the search overlay
extension CirclesHomeViewController {
    /// Add Place with the venue's name and pin already in the form, into the
    /// circle used last (same rule as a shared link, SceneDelegate).
    /// An Apple Maps result becomes a FavCircles venue and opens its place
    /// page: photo, hours, rating, Save, Check in (Wes, 2026-12-09: "If
    /// someone searches for a place and taps it, we should look the place up
    /// and save it as a global place even if it's not saved"). Offline or
    /// refused, the Add Place form prefilled from Apple is still the next step.
    func openAppleResult(_ venue: Place) {
        let loading = AlertPresenter.showLoading(message: "Looking up \(venue.name)…", from: self)
        let fallBack = { [weak self] in
            loading.dismiss(animated: true) { self?.openAddPlace(prefilledWith: venue) }
        }
        GlobalPlaceService.shared.lookupVenue(for: venue) { result in
            guard case .success(let venueId) = result else { return DispatchQueue.main.async(execute: fallBack) }
            GlobalPlaceService.shared.getGlobalPlace(id: venueId) { [weak self] result in
                DispatchQueue.main.async {
                    guard case .success(let response) = result else { return fallBack() }
                    loading.dismiss(animated: true) {
                        let detailVC = PlaceDetailViewController(place: response.bestDetailPlace())
                        self?.navigationController?.pushViewController(detailVC, animated: true)
                    }
                }
            }
        }
    }

    func openAddPlace(prefilledWith venue: Place) {
        // The home screen already holds the circles (profile order); only ask
        // the server when it has none yet (still loading, or a failed load)
        if !circles.isEmpty {
            pushAddPlace(prefilledWith: venue, circles: circles)
            return
        }
        CircleService.shared.fetchUserCircles { [weak self] result in
            DispatchQueue.main.async {
                guard let self, case .success(let circles) = result, !circles.isEmpty else {
                    self?.showError("Create a circle first, then save places into it.")
                    return
                }
                self.pushAddPlace(prefilledWith: venue, circles: circles)
            }
        }
    }

    private func pushAddPlace(prefilledWith venue: Place, circles: [Circle]) {
        let lastUsedId = LastSaveCircleStore.current
        let target = circles.first(where: { $0.id == lastUsedId }) ?? circles[0]
        let addPlaceVC = AddPlaceViewController(circleId: target.id, circles: circles)
        addPlaceVC.circleWasRemembered = target.id == lastUsedId && circles.count > 1
        addPlaceVC.prefillSearchWithPlace(name: venue.name, coordinate: venue.location?.clLocation?.coordinate)
        navigationController?.pushViewController(addPlaceVC, animated: true)
    }
}

// MARK: - Recent (what they picked, 2026-11-03)
extension CirclesHomeViewController {
    func configureRecentCell(_ cell: UITableViewCell, item: RecentSearchItem) {
        var content = cell.defaultContentConfiguration()
        content.text = item.title
        content.secondaryText = item.subtitle
        content.secondaryTextProperties.color = Constants.Colors.secondaryLabel
        content.secondaryTextProperties.font = UIFont.systemFont(ofSize: 13)
        content.secondaryTextProperties.numberOfLines = 1
        content.imageProperties.maximumSize = CGSize(width: 34, height: 34)
        content.imageProperties.reservedLayoutSize = CGSize(width: 34, height: 34)
        switch item.kind {
        case .query:
            content.image = UIImage(systemName: "magnifyingglass")
            content.imageProperties.tintColor = Constants.Colors.secondaryLabel
        case .place:
            content.image = UIImage(systemName: "mappin.circle.fill")
            content.imageProperties.tintColor = Constants.Colors.primary
        case .widget:
            content.image = UIImage(systemName: item.symbolName ?? "square.grid.2x2.fill")
            content.imageProperties.tintColor = Constants.Colors.primary
        case .person:
            content.image = UIImage(systemName: "person.crop.circle.fill")
            content.imageProperties.tintColor = Constants.Colors.secondaryLabel
            content.imageProperties.cornerRadius = 17
        }
        cell.contentConfiguration = content
        // Their photo, once it loads (if the row still shows them)
        if item.kind == .person, let url = item.imageURL, !url.isEmpty {
            let key = item.key
            cell.accessibilityIdentifier = key
            ImageService.shared.loadImage(from: url) { image in
                DispatchQueue.main.async {
                    guard let image, cell.accessibilityIdentifier == key,
                          var updated = cell.contentConfiguration as? UIListContentConfiguration else { return }
                    updated.image = image
                    cell.contentConfiguration = updated
                }
            }
        } else {
            cell.accessibilityIdentifier = nil
        }
    }

    /// Reopen a recent pick: the place's page, the person, the widget; a
    /// typed search runs again.
    func openRecent(_ item: RecentSearchItem) {
        AnalyticsService.shared.logEvent("home_search_recent_opened", parameters: ["kind": item.kind.rawValue])
        switch item.kind {
        case .query:
            runSearch(item.title)
        case .widget:
            guard let id = item.id else { return }
            recentSearches.record(item)
            resetSearch()
            showWidgetsTab(openingWidget: id)
        case .place:
            recentSearches.record(item)
            searchBar.resignFirstResponder()
            // One of their saves: the same page a result opens
            if let saved = allPlaces.first(where: { $0.id == item.id || ($0.globalPlaceId != nil && $0.globalPlaceId == item.globalPlaceId) }) {
                presentDetailForPlace(saved)
                return
            }
            guard let venueId = item.globalPlaceId ?? item.id else { return }
            let loading = AlertPresenter.showLoading(from: self)
            GlobalPlaceService.shared.getGlobalPlace(id: venueId) { [weak self] result in
                DispatchQueue.main.async {
                    loading.dismiss(animated: true) {
                        guard let self else { return }
                        switch result {
                        case .success(let response):
                            self.endSearch(keepFocus: false)
                            self.navigationController?.pushViewController(
                                PlaceDetailViewController(place: response.bestDetailPlace()), animated: true)
                        case .failure:
                            // Gone (or offline): search its name instead
                            self.runSearch(item.title)
                        }
                    }
                }
            }
        case .person:
            guard let userId = item.id else { return }
            searchBar.resignFirstResponder()
            let loading = AlertPresenter.showLoading(from: self)
            UserService.shared.fetchUserProfile(userId: userId) { [weak self] result in
                DispatchQueue.main.async {
                    loading.dismiss(animated: true) {
                        guard let self else { return }
                        switch result {
                        case .success(let user): self.selectSearchedUser(user)
                        case .failure: self.runSearch(item.title)
                        }
                    }
                }
            }
        }
    }
}
