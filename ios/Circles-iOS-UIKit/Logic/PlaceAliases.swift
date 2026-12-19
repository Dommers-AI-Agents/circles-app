import Foundation

/// Nicknames people type for well-known places (Wes, 2026-12-19): "bofa" →
/// Bank of America, "chickfila" → Chick-fil-A. The same list as the server's
/// backend/config/placeAliases.json (a test fails if they differ). The whole
/// query, squashed, is looked up. A store's own nicknames are on the venue
/// and found by the server's search. Pure.
enum PlaceAliases {
    static let table: [String: String] = [
        "bdubs": "buffalo wild wings",
        "bk": "burger king",
        "boa": "bank of america",
        "bofa": "bank of america",
        "bww": "buffalo wild wings",
        "cfa": "chick fil a",
        "chickfla": "chick fil a",
        "chikfila": "chick fil a",
        "chipolte": "chipotle",
        "dd": "dunkin",
        "dg": "dollar general",
        "dmv": "department of motor vehicles",
        "dunkindonuts": "dunkin",
        "er": "emergency room",
        "hd": "the home depot",
        "homedepot": "the home depot",
        "ht": "harris teeter",
        "jj": "jimmy johns",
        "kentuckyfriedchicken": "kfc",
        "maccas": "mcdonalds",
        "mcd": "mcdonalds",
        "mcds": "mcdonalds",
        "mickeyds": "mcdonalds",
        "pjs": "papa johns",
        "sbux": "starbucks",
        "starbs": "starbucks",
        "tarjay": "target",
        "tbell": "taco bell",
        "tcf": "cheesecake factory",
        "tj": "trader joes",
        "tjs": "trader joes",
        "usps": "united states postal service",
        "wags": "walgreens",
        "waho": "waffle house",
        "wallyworld": "walmart",
        "wf": "whole foods",
    ]

    /// The query with spaces and punctuation gone, lower case, accents off
    static func squash(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .lowercased()
            .filter { $0.isLetter || $0.isNumber }
    }

    /// The real name a nickname stands for, or nil
    static func expand(_ query: String) -> String? {
        let key = squash(query)
        guard !key.isEmpty, let name = table[key], squash(name) != key else { return nil }
        return name
    }
}
