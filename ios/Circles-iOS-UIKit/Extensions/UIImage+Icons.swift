import UIKit

// Shared semantic icons — one definition so every surface shows the same
// symbol and fallback behavior.
extension UIImage {

    /// Check-in: an open door (CheckInSymbol). Wes 2026-12-09: the walking
    /// figure (figure.walk.arrival) read as leaving, and the pin is everywhere.
    static var checkInIcon: UIImage? {
        UIImage(systemName: CheckInSymbol.name) ?? UIImage(systemName: "checkmark.circle")
    }
}
