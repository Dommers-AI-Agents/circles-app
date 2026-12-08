import UIKit

extension VenueListCopy.Tone {
    /// The pill's color: orange needs the team, blue is under way, green is
    /// ready, teal is done, red is a problem, grey is over
    var tint: UIColor {
        switch self {
        case .new: return RichStyle.Tint.orange
        case .active: return RichStyle.Tint.blue
        case .ready: return RichStyle.Tint.green
        case .done: return RichStyle.Tint.teal
        case .problem: return RichStyle.Tint.red
        case .off: return RichStyle.Tint.gray
        }
    }
}
