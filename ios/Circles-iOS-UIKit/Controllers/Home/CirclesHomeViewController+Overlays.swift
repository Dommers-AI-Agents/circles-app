import UIKit
import MapKit
import CoreLocation

// Scroll/gesture, SSE, and overlay-view delegate conformances for
// CirclesHomeViewController (suggested users, content upload, tutorials,
// permission prompts). Extracted from the main controller (Wave 4).

// The outer scroll view's delegate. Each content tab paginates its own
// list; nothing is needed here beyond the conformance.
extension CirclesHomeViewController: UIScrollViewDelegate {}

// MARK: - UIGestureRecognizerDelegate
extension CirclesHomeViewController: UIGestureRecognizerDelegate {
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard let touchView = touch.view else { return false }

        // The bar and the results sheet handle their own touches — the tap-outside recognizer must
        // never fire for them (it used to hide the results when the mode
        // control was tapped, then the control re-showed them: a flicker).
        if touchView.isDescendant(of: searchBar)
            || touchView.isDescendant(of: searchResultsSheet) {
            return false
        }
        let location = touch.location(in: view)
        if searchResultsSheet.isVisible && searchResultsSheet.frame.contains(location) {
            return false
        }

        // With the keyboard up, only the map tap gets through (it collapses
        // the sheet); anything else is left alone so keyboard buttons keep
        // working. TRAP: a blanket `return false` here kills tap-to-collapse.
        if searchBar.isFirstResponder {
            let allowForMapCollapse = isSearching && !isSearchSheetCollapsed && searchResultsSheet.isVisible
            if !allowForMapCollapse {
                return false
            }
        }

        return true
    }
}

// MARK: - SSEServiceDelegate
extension CirclesHomeViewController {
    func sseService(_ service: SSEService, didReceiveEvent event: SSEEvent) {
        switch event.type {
        case .onboardingCompleted:
            // Onboarding completed - reload circles to show the new ones
            Logger.info("Received onboarding completed event, reloading circles")
            DispatchQueue.main.async { [weak self] in
                self?.loadData()
            }
            
        case .placeAdded, .circleCreated, .connectionActivity:
            // Connection activity events - refresh user list to show updated activity
            Logger.info("Received connection activity event, refreshing user list")
            DispatchQueue.main.async { [weak self] in
                self?.userListView.refresh()
                // The bell hears of new notifications on the stream itself
                if RealtimePolicy.bellFetchOnActivityEvent(streamHealthy: SSEService.shared.isHealthy) {
                    self?.updateNotificationBadge()
                }
                
                // Merged now on the Activity tab, else when it next shows
                self?.refreshActivityFeedWithNewItem()
            }
            
        case .newActivity:
            // New activity in network - refresh activity feed
            Logger.info("Received new activity event for activity feed")
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                // A connection added a place: put it on the map now
                if event.data["type"] as? String == "place_added",
                   let actorId = event.data["actorId"] as? String,
                   !IDNormalizer.isSameUser(actorId, AuthService.shared.getUserId() ?? "") {
                    self.loader.networkPlaceAdded(by: actorId)
                }
                // The bell hears of new notifications on the stream itself
                if RealtimePolicy.bellFetchOnActivityEvent(streamHealthy: SSEService.shared.isHealthy) {
                    self.updateNotificationBadge()
                }
                
                // Merged now on the Activity tab, else when it next shows
                self.refreshActivityFeedWithNewItem()
            }
            
        case .notificationCount:
            // The bell's count, pushed: no request needed
            let count = (event.data["count"] as? NSNumber)?.intValue
            DispatchQueue.main.async { [weak self] in
                self?.bellStreamed(count: count)
            }

        case .newNotification:
            // An unread notification exists; the count follows on the stream
            DispatchQueue.main.async { [weak self] in
                self?.bellStreamed(count: nil)
            }

        case .specialsUpdated:
            // A venue changed its offers or announcements — refresh the
            // Specials tab live if it's showing, otherwise drop the loaded
            // list so the next visit refetches
            Logger.info("Received specials updated event")
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                if self.selectedContentSegment == .specials {
                    self.specialsTab.refreshTab()
                } else {
                    self.specialsTab.invalidate()
                }
            }

        default:
            // Handle other specific event types
            if let eventTypeString = event.data["type"] as? String {
                switch eventTypeString {
                case "moment_uploaded":
                    Logger.info("Received moment uploaded event")
                    DispatchQueue.main.async { [weak self] in
                        guard let self = self else { return }
                        self.refreshActivityFeedWithNewItem()
                        // Refresh moments feed if on Moments tab
                        if self.selectedContentSegment == .moments {
                            self.fetchReels()
                        }
                    }
                    
                case "comment_added", "reaction_added", "check_in":
                    Logger.info("Received \(eventTypeString) event")
                    DispatchQueue.main.async { [weak self] in
                        guard let self = self else { return }
                        self.refreshActivityFeedWithNewItem()
                    }
                    
                default:
                    break
                }
            }
        }
    }
    
    func sseServiceDidConnect(_ service: SSEService) {
        Logger.info("SSE connection established")
        // Live events only flow while connected; anything posted while the
        // stream was down (app in the background, a dropped connection) is
        // fetched now, so the feed never waits for a pull-to-refresh.
        DispatchQueue.main.async { [weak self] in
            self?.refreshActivityFeedWithNewItem()
        }
    }
    
    func sseServiceDidDisconnect(_ service: SSEService, error: Error?) {
        // Connection lost
        if let error = error {
            Logger.error("SSE connection lost: \(error)")
        } else {
            Logger.info("SSE connection closed")
        }
    }
}

// MARK: - SuggestedUsersOverlayViewDelegate
extension CirclesHomeViewController: SuggestedUsersOverlayViewDelegate {
    func didSelectUser(_ user: User) {
        // User selected a suggested user - refresh connections
        userListView.refresh()
    }
    
    func didTapExploreNetwork() {
        // Navigate directly to DiscoverUsersViewController for new users
        let discoverVC = DiscoverUsersViewController()
        let navController = UINavigationController(rootViewController: discoverVC)
        navController.modalPresentationStyle = .fullScreen
        present(navController, animated: true)
    }
    
    func didTapImportContacts() {
        // "Share an Invite": straight to the share sheet. (The phone-contacts
        // import this used to trigger is gone.)
        let shareItems = NetworkManager.shared.shareConnectionInvite()
        let activityVC = UIActivityViewController(activityItems: shareItems, applicationActivities: nil)
        if let popover = activityVC.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
        }
        present(activityVC, animated: true)
    }
    
    func didDismissOverlay() {
        // Clean up overlay reference
        suggestedUsersOverlay = nil

        if isShowingWelcomeTour {
            // If in tour mode, reset the flag
            isShowingWelcomeTour = false
        } else {
            // Mark that user has dismissed the overlay in normal flow
            OnboardingManager.shared.disableSuggestedUsersOverlay()

            // The overlay used to hard-exit the tutorial for the session
            // (checkTutorialAndOverlay's once-per-session latch was already
            // burned) — hand off to the home tour explicitly instead
            startHomeTourIfNeededAfterOverlay()
        }
    }

    func didTapNext(selectedUsers: [User]) {
        // Clean up overlay reference
        suggestedUsersOverlay = nil

        if isShowingWelcomeTour {
            // In tour mode, force show the add place tutorial
            forceShowAddPlaceTutorial()
        } else {
            startHomeTourIfNeededAfterOverlay()
        }
    }

    func didTapSkip() {
        // Clean up overlay reference
        suggestedUsersOverlay = nil
        hasCheckedForSuggestedUsers = true  // Set the flag to prevent showing again

        if isShowingWelcomeTour {
            // In tour mode, force show the add place tutorial
            forceShowAddPlaceTutorial()
        } else {
            startHomeTourIfNeededAfterOverlay()
        }
    }
}

// MARK: - ContentUploadDelegate
extension CirclesHomeViewController: ContentUploadDelegate {
    func contentUploadDidFinish(with moment: PlaceVideo) {
        // Refresh reels to show the newly uploaded video
        fetchReels()
        
        // Also refresh activities to show the upload activity
        fetchActivities()
        
        // Ensure the correct tab content is displayed based on selected tab
        // This prevents Moments content from showing when Activity tab is selected
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.contentSegmentChanged()
        }
    }
    
    func contentUploadDidCancel() {
        // Nothing to do on cancel
    }
}

// MARK: - AddFirstPlaceTutorialViewDelegate
extension CirclesHomeViewController: AddFirstPlaceTutorialViewDelegate {
    func didTapGotIt() {
        // Clean up overlay reference
        addPlaceTutorialOverlay = nil
        
        if isShowingWelcomeTour {
            // In tour mode, just reset the flag
            isShowingWelcomeTour = false
            // Don't mark as shown so it can be shown again
        } else {
            // Normal flow - mark tutorial as shown
            OnboardingManager.shared.markAddPlaceTutorialShown()
        }
    }

    func didTapSkipTutorial() {
        // Clean up overlay reference
        addPlaceTutorialOverlay = nil
        
        if isShowingWelcomeTour {
            // In tour mode, just reset the flag
            isShowingWelcomeTour = false
            // Don't mark as shown so it can be shown again
        } else {
            // Normal flow - mark tutorial as shown
            OnboardingManager.shared.markAddPlaceTutorialShown()
        }
    }
}

// MARK: - VisitTrackingPermissionViewDelegate

extension CirclesHomeViewController: VisitTrackingPermissionViewDelegate {
    func didEnableVisitTracking() {
        // Clean up overlay
        visitTrackingPermissionOverlay = nil
        
        // Mark permission response
        OnboardingManager.shared.setVisitTrackingPermissionResponse(enabled: true)
        
        // Continue with normal flow
        checkTutorialAndOverlay()
    }
    
    func didDisableVisitTracking() {
        // Clean up overlay
        visitTrackingPermissionOverlay = nil
        
        // Mark permission response
        OnboardingManager.shared.setVisitTrackingPermissionResponse(enabled: false)
        
        // Continue with normal flow
        checkTutorialAndOverlay()
    }
    
    func didSkipVisitTracking() {
        // Clean up overlay
        visitTrackingPermissionOverlay = nil
        
        // Mark as shown but no response
        OnboardingManager.shared.markVisitTrackingPermissionShown()
        
        // Continue with normal flow
        checkTutorialAndOverlay()
    }
}
