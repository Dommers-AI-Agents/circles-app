import UIKit

/// "Your store" on Home for a store's team (Wes, 2026-12-14: "should a store
/// owner be able to pin their store to the home page"). Shows the phone's
/// copy at once (OwnedStoreCache), refreshes from the server on appear, and
/// opens Manage Store. Switches: placePage.homeStoreCard (HOME_STORE_CARD) and
/// Settings → Data → Your store on Home.
extension CirclesHomeViewController {

    func installStoreCard() {
        storeCardObserver = NotificationCenter.default.addObserver(forName: OwnedStoreCache.changed, object: nil, queue: .main) { [weak self] _ in
            self?.applyStoreCard(animated: true)
        }
        applyStoreCard(animated: false)
    }

    /// Called on every appear: the card from the phone's copy, then the
    /// server's when that is due (`OwnedStoreCache.refresh`)
    func refreshStoreCard() {
        applyStoreCard(animated: false)
        OwnedStoreCache.refresh()
    }

    private func applyStoreCard(animated: Bool) {
        guard let store = OwnedStoreCache.current, HomeStoreCardPreference.isOn else {
            guard let card = storeCardView else { return }
            storeCardView = nil
            card.removeFromSuperview()
            storeCardCollapsedHeight?.isActive = true
            if animated { UIView.animate(withDuration: 0.2) { self.view.layoutIfNeeded() } }
            return
        }
        let card = storeCardView ?? HomeStoreCardView()
        card.configure(store)
        card.onOpen = { [weak self] in self?.openOwnedStore(store.venueId) }
        guard storeCardView == nil else { return }
        storeCardView = card
        storeCardContainer.addSubview(card)
        NSLayoutConstraint.activate([
            card.topAnchor.constraint(equalTo: storeCardContainer.topAnchor, constant: Constants.Spacing.small),
            card.leadingAnchor.constraint(equalTo: storeCardContainer.leadingAnchor),
            card.trailingAnchor.constraint(equalTo: storeCardContainer.trailingAnchor),
            card.bottomAnchor.constraint(equalTo: storeCardContainer.bottomAnchor, constant: -Constants.Spacing.xsmall)
        ])
        storeCardCollapsedHeight?.isActive = false
        guard animated else { return }
        card.alpha = 0
        UIView.animate(withDuration: 0.3) {
            card.alpha = 1
            self.view.layoutIfNeeded()
        }
    }

    private func openOwnedStore(_ venueId: String) {
        AnalyticsService.shared.logEvent("home_store_card_tapped")
        ScanActionCoordinator.shared.openManageStore(venueId: venueId, withGuide: false)
    }
}
