import Foundation

/// After scanning a store's window or register code (Wes, 2026-12-04):
/// "Waiting for a table?" with Join the line / No, when the store takes a
/// waitlist and they aren't already in line (their spot shows on the page).
/// Either code counts, and a location check that fails never stops them
/// ("allow them if the location check fails"): the host sees "location not
/// confirmed" instead. Pure.
enum ScanWaitlistPrompt {
    static func shouldAsk(waitlist: ScanWaitlist?, myWaitlist: WaitlistEntry?) -> Bool {
        guard let waitlist, waitlist.enabled else { return false }
        return myWaitlist?.isOpen != true
    }
}
