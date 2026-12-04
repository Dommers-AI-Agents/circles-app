import Foundation

/// After scanning a store's window or register code (Wes, 2026-12-04):
/// "Waiting for a table?" with Join the line / No, when the store takes a
/// waitlist, the scan counted as being there, and they aren't already in
/// line (their spot shows on the page). Pure.
enum ScanWaitlistPrompt {
    static func shouldAsk(waitlist: ScanWaitlist?, myWaitlist: WaitlistEntry?, notAtStore: Bool?) -> Bool {
        guard let waitlist, waitlist.enabled else { return false }
        if notAtStore == true || waitlist.canJoin == false { return false }
        return myWaitlist?.isOpen != true
    }
}
