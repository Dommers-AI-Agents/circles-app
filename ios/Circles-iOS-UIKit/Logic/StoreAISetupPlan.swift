import Foundation

/// "Set it up by chatting" (Wes, 2026-12-15): a store owner sets up their
/// store, menu, website and rewards with Claude or ChatGPT through the
/// FavCircles connector. The app copies a one-time code (the connector's
/// sign-in page takes it instead of a password) and opens the assistant with
/// the first message ready. Pure: the words and the links, tested.
enum StoreAIApp: String, CaseIterable {
    case claude, chatgpt, grok

    /// The links offered today (Wes, 2026-12-17: "only offer a claude link at
    /// this point"; ChatGPT's FavCircles listing is in review). The words stay
    /// general: any assistant with the FavCircles connector works.
    static let offered: [StoreAIApp] = [.claude]

    var title: String {
        switch self {
        case .claude: return "Claude"
        case .chatgpt: return "ChatGPT"
        case .grok: return "Grok"
        }
    }

    /// Opens the assistant (its app when installed) with `prompt` typed in
    func openURL(prompt: String) -> URL? {
        var components: URLComponents
        switch self {
        case .claude: components = URLComponents(string: "https://claude.ai/new")!
        case .chatgpt: components = URLComponents(string: "https://chatgpt.com/")!
        case .grok: components = URLComponents(string: "https://grok.com/")!
        }
        // "&", "=", "+" and "#" inside the message must not end the value
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+#?")
        components.percentEncodedQueryItems = [URLQueryItem(name: "q", value: prompt.addingPercentEncoding(withAllowedCharacters: allowed))]
        return components.url
    }

    /// Where FavCircles is added the first time, in that app's words
    var connectSteps: String {
        switch self {
        case .claude:
            return "In Claude, open Settings → Connectors, find FavCircles and tap Connect. On the FavCircles page, paste your code."
        case .chatgpt:
            return "In ChatGPT, open Settings → Apps, find FavCircles and tap Connect. On the FavCircles page, paste your code."
        case .grok:
            return "In Grok, go to grok.com/connectors, choose New Connector, then Custom. Name it FavCircles, paste https://mcp.favcircles.com/mcp, then on the FavCircles page paste your code."
        }
    }
}

enum StoreAISetupCopy {
    static let rowTitle = "Set up with AI"
    static let rowDetail = "Chat with an AI assistant to set up your menu, website and rewards"
    static let cardTitle = "Prefer to talk it through?"

    static func cardMessage(storeName: String) -> String {
        "Set up \(storeName) by chatting with an AI assistant: tell it about your store, and it sets up your menu, website and rewards with you."
    }

    static func title(storeName: String) -> String { "Set up \(storeName) by chatting" }

    static let howItWorks = [
        "Tap Set up with Claude. We copy a one-time code for you.",
        "It opens with your first message ready. Send it.",
        "First time only: connect FavCircles in that app and paste your code. No password needed."
    ]

    static let codeLine = "Your code (copied, works once for 15 minutes)"

    /// The first message: who they are, what to do, ask before changing anything
    static func prompt(storeName: String, city: String?, goals: [StoreOwnerGoal]) -> String {
        let place = city.map { " in \($0)" } ?? ""
        var text = "I own \(storeName)\(place) and I just joined FavCircles. Using the FavCircles connector, look at my store, tell me what's left to set up, and walk me through it one step at a time: my menu, my website, rewards and anything else that would help."
        if !goals.isEmpty {
            text += " What matters most to me: " + goals.map { $0.title.lowercased() }.joined(separator: ", ") + "."
        }
        text += " Ask me about my store and what I want before you change anything."
        return text
    }

    /// "Charlotte" from "1617, S Tryon St, Charlotte, NC, 28203, United States"
    /// or "123 Main St, Charlotte, NC 28202, USA"
    static func city(fromAddress address: String?) -> String? {
        let parts = (address ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        // The part before the state ("NC" or "NC 28202")
        guard let stateIndex = parts.firstIndex(where: { $0.range(of: "^[A-Z]{2}( \\d{5}(-\\d{4})?)?$", options: .regularExpression) != nil }),
              stateIndex > 0 else { return nil }
        let city = parts[stateIndex - 1]
        return city.rangeOfCharacter(from: .letters) == nil ? nil : city
    }
}
