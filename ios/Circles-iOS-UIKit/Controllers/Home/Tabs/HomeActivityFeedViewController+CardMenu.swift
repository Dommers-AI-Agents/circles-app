import UIKit

/// The "•••" on each Activity card (Wes, 2026-12-18, after Brittany's
/// feedback): save or share the place, see less of a person or their visits
/// to one place, hide one card, report. "See less" leaves the feed at once
/// and offers Undo; the choice is kept on the server for this account.
/// The rules (what the menu holds, what each choice mutes) are in
/// Logic/ActivityCardMenu.
extension HomeActivityFeedViewController {

    /// The menu for one activity, or nil when the server switch hides it
    func cardMenu(for activity: Activity) -> UIMenu? {
        guard ActivityFeedPreference.showsCardMenu else { return nil }
        let actions = ActivityCardMenu.actions(for: activity, viewerId: AuthService.shared.getUserId())
        guard !actions.isEmpty else { return nil }
        let element: (ActivityCardMenu.Action) -> UIAction = { [weak self] action in
            UIAction(title: ActivityCardMenu.title(action),
                     subtitle: ActivityCardMenu.subtitle(action),
                     image: UIImage(systemName: ActivityCardMenu.symbol(action)),
                     attributes: ActivityCardMenu.isDestructive(action) ? .destructive : []) { _ in
                self?.perform(action, on: activity)
            }
        }
        // Sections: the place, seeing less, then report or delete
        let placeActions = actions.filter { $0 == .savePlace || $0 == .sharePlace }
        let lastActions = actions.filter { $0 == .report || $0 == .delete }
        let lessActions = actions.filter { !placeActions.contains($0) && !lastActions.contains($0) }
        let sections = [placeActions, lessActions, lastActions]
            .filter { !$0.isEmpty }
            .map { UIMenu(title: "", options: .displayInline, children: $0.map(element)) }
        return UIMenu(title: "", children: sections)
    }

    func perform(_ action: ActivityCardMenu.Action, on activity: Activity) {
        switch action {
        case .savePlace:
            saveCardPlace(activity)
        case .sharePlace:
            shareCardPlace(activity)
        case .report:
            presentContentModerationSheet(
                contentType: "activity", contentId: activity.id, ownerId: activity.actorId,
                ownerName: activity.actor?.displayName,
                onContentHidden: { [weak self] in self?.dropRows { $0.id == activity.id } })
        case .delete:
            confirmDelete(activity) { _ in }
        case .fewerVisits, .fewerCheckIns, .mutePerson, .hide:
            guard let request = ActivityCardMenu.muteRequest(action, activity: activity) else { return }
            mute(request, confirmation: ActivityCardMenu.confirmation(action))
        }
    }

    // MARK: See less

    private func mute(_ request: FeedMuteRequest, confirmation: String) {
        let removed = activities.filter { ActivityCardMenu.isMuted($0, by: request) }
        dropRows { ActivityCardMenu.isMuted($0, by: request) }
        UISelectionFeedbackGenerator().selectionChanged()
        FeedPreferencesService.shared.mute(request) { [weak self] result in
            guard let self, case .failure(let error) = result else { return }
            Logger.error("Feed mute failed: \(error)")
            // Put the rows back where they were: the feed's own order
            self.activities = (self.activities + removed).sorted { $0.feedTime > $1.feedTime }
            self.updateActivityFeed()
            self.showError("Couldn't change your feed. Please try again.")
        }
        UndoToast.show(confirmation, in: toastHost) { [weak self] in
            FeedPreferencesService.shared.unmute(request) { result in
                guard let self else { return }
                switch result {
                case .success: self.fetchActivities()
                case .failure: self.showError("Couldn't undo that. Settings › Muted in Activity can.")
                }
            }
        }
    }

    /// Rows leave the feed (and the held "N new" rows too)
    private func dropRows(where shouldDrop: (Activity) -> Bool) {
        pendingNewActivities.removeAll(where: shouldDrop)
        activities.removeAll(where: shouldDrop)
        updateActivityFeed()
    }

    /// Over the tab bar, inside the screen's safe area
    private var toastHost: UIView { navigationController?.view ?? parent?.view ?? view }

    // MARK: The place

    private func saveCardPlace(_ activity: Activity) {
        let meta = activity.metadata
        let saveId = meta?.placeId ?? (activity.targetType == "place" ? activity.targetId : nil)
        guard let placeId = saveId ?? meta?.globalPlaceId else { return }
        let addToCircle = AddPlaceToCircleViewController()
        addToCircle.configureForCheckInPlace(
            placeId: placeId,
            name: activity.targetName,
            address: meta?.placeAddress ?? "",
            latitude: meta?.latitude,
            longitude: meta?.longitude,
            photoURL: meta?.placePhoto,
            globalPlaceId: meta?.globalPlaceId)
        present(UINavigationController(rootViewController: addToCircle), animated: true)
    }

    private func shareCardPlace(_ activity: Activity) {
        guard let key = ActivityCardMenu.placeKey(of: activity) else { return }
        let meta = activity.metadata
        let content = PlaceShareContent(
            title: ActivityCardMenu.placeName(of: activity) ?? "A place",
            kicker: PlaceShareCopy.kicker(subcategory: meta?.placeCategory) ?? "Place",
            when: nil,
            whereLine: meta?.placeAddress,
            extra: nil,
            photoUrl: meta?.placePhoto,
            symbol: "mappin.and.ellipse")
        // The venue record opens for anyone; a save id only for those who can see it
        let target: PlaceShareTarget = .place(id: meta?.globalPlaceId ?? key)
        PlaceShareController.share(content: content, target: target, mint: nil, from: self, sourceView: view)
    }
}
