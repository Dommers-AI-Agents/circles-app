import Foundation

extension RichPersonCard {
    /// A connection in a picker (new message, new group, tag people): their
    /// face in the blue ring with no pill (every row is a connection), their
    /// city and place count, and when you last talked
    static func picker(for user: User, totalPlaces: Int? = nil, lastMessageAt: Date? = nil) -> RichPersonCard {
        var card = RichPersonCard.standard(for: user)
        card.ring = .connected
        card.badge = nil
        card.meta = PeopleListCopy.metaLine(city: user.location, placesCount: user.placesCount ?? totalPlaces)
        card.footnote = PeopleListCopy.lastMessageLine(lastMessageAt)
        return card
    }

    static func picker(for connection: Connection) -> RichPersonCard? {
        guard let user = connection.connectedUser else { return nil }
        return picker(for: user, totalPlaces: connection.totalPlaces, lastMessageAt: connection.lastMessageAt)
    }
}
