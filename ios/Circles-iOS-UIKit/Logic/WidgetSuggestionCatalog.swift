import Foundation

/// "Suggest a widget" on the Widgets tab's Manage sheet (Wes, 2026-11-28):
/// the examples that show what a good idea looks like — a small everyday
/// task, one tap from the Home Screen — and the rules for the text.
///
/// Pure: no UIKit. `WidgetSuggestionViewController` draws it and
/// `WidgetSuggestionService` sends it (server: services/widgetSuggestionService.js).
struct WidgetSuggestionExample: Equatable, Identifiable {
    let id: String
    let title: String
    /// The everyday moment, in the words the chip puts in the box
    let detail: String
    let symbolName: String
    /// Widget ids that already cover this idea: the example disappears once
    /// one of them ships, so the list never asks for what exists.
    var coveredBy: [String] = []

    /// What tapping the chip puts in the box
    var prompt: String { "\(title): \(detail)" }
}

enum WidgetSuggestionCatalog {
    static let minLength = 8
    static let maxLength = 500

    static let title = "Suggest a Widget"
    static let intro = "Widgets work best for the small things you do every day and want one tap away. Pin one to the FavCircles icon and it's right on your Home Screen."
    static let examplesHeading = "Ideas like these"
    static let placeholder = "What do you do every day that should be one tap away?"
    static let sendTitle = "Send Idea"
    static let successMessage = "Thanks! Your idea went straight to the FavCircles team."

    /// Everyday tasks a widget plus a Home Screen shortcut would make
    /// quicker. None of them is a widget today (the test checks the ids and
    /// titles against the registry).
    static let examples: [WidgetSuggestionExample] = [
        WidgetSuggestionExample(id: "grocery-list", title: "Grocery Quick List",
                                detail: "the five things you always forget, checked off at the store", symbolName: "cart"),
        WidgetSuggestionExample(id: "plant-watering", title: "Plant Watering",
                                detail: "which plants are due today, one tap when they're done", symbolName: "leaf"),
        WidgetSuggestionExample(id: "trash-day", title: "Trash & Recycling",
                                detail: "which bin goes out tonight", symbolName: "trash"),
        WidgetSuggestionExample(id: "laundry-timer", title: "Laundry Timer",
                                detail: "wash in, dryer in, a nudge when it's done", symbolName: "timer"),
        WidgetSuggestionExample(id: "gas-log", title: "Gas Fill-Ups",
                                detail: "log the fill-up at the pump, see what the car costs", symbolName: "fuelpump"),
        WidgetSuggestionExample(id: "coffee-count", title: "Coffee Count",
                                detail: "cups today and when the last one was", symbolName: "cup.and.saucer"),
        WidgetSuggestionExample(id: "whose-turn", title: "Whose Turn",
                                detail: "roommate or family chores, who's up next", symbolName: "person.2"),
        WidgetSuggestionExample(id: "mood-check", title: "Mood Check",
                                detail: "one tap for how today feels, a week at a glance", symbolName: "face.smiling"),
        WidgetSuggestionExample(id: "locked-up", title: "Locked Up",
                                detail: "door locked, stove off, one tap before you leave", symbolName: "lock")
    ]

    /// The examples still worth suggesting: any whose `coveredBy` names a
    /// widget in `widgetIds` is left out.
    static func examples(excludingWidgetIds widgetIds: some Sequence<String>,
                         from all: [WidgetSuggestionExample] = examples) -> [WidgetSuggestionExample] {
        let shipped = Set(widgetIds)
        return all.filter { example in example.coveredBy.allSatisfy { !shipped.contains($0) } }
    }

    enum Validation: Equatable {
        case ok(String)
        case empty
        case tooShort
        case tooLong
    }

    /// The text to send, trimmed, or why it can't go yet.
    static func validate(_ text: String) -> Validation {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return .empty }
        if trimmed.count < minLength { return .tooShort }
        if trimmed.count > maxLength { return .tooLong }
        return .ok(trimmed)
    }

    /// What the person sees when a check fails. `ok` has no message.
    static func message(for validation: Validation) -> String? {
        switch validation {
        case .ok: return nil
        case .empty: return "Tell us the idea first."
        case .tooShort: return "A few more words, so we picture it."
        case .tooLong: return "Keep it under \(maxLength) characters."
        }
    }

    /// Tapping a chip: an empty box, or one holding only another chip's
    /// prompt, takes this prompt. Anything the person typed is kept and the
    /// prompt goes under it.
    static func text(afterTapping example: WidgetSuggestionExample, current: String,
                     examples all: [WidgetSuggestionExample] = examples) -> String {
        let trimmed = current.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || all.contains(where: { $0.prompt == trimmed }) { return example.prompt }
        if trimmed.contains(example.prompt) { return trimmed }
        return trimmed + "\n" + example.prompt
    }
}
