import Testing
import Foundation
@testable import Circles_iOS

/// The owner's choices about the store's website (2026-12-04)
struct StoreSiteFormTests {
    let options = StorefrontSiteOptions(
        sections: ["photos", "about", "hours", "score", "news", "menu", "waitlist", "rewards"].map { .init(key: $0, label: $0.capitalized) },
        first: ["photos", "news", "waitlist", "menu", "rewards"].map { .init(key: $0, label: $0.capitalized) },
        maxHeadline: 80, maxTagline: 200)

    @Test func textIsTidied() {
        #expect(StoreSiteForm.tidy("  Charlotte's   friendliest\n cup ") == "Charlotte's friendliest cup")
        #expect(StoreSiteForm.tidy("   ") == nil)
        #expect(StoreSiteForm.tidy(nil) == nil)
    }

    @Test func theFormBecomesASite() {
        let site = StoreSiteForm.site(headline: " Hello ", tagline: "", hidden: ["score", "photos", "made-up"], first: "menu", options: options)
        #expect(site == StorefrontSite(headline: "Hello", tagline: nil, hide: ["photos", "score"], first: "menu"))
        // A section that cannot lead is not sent as first
        #expect(StoreSiteForm.site(headline: nil, tagline: nil, hidden: [], first: "about", options: options).first == nil)
    }

    @Test func tooLongIsSaidInWords() {
        #expect(StoreSiteForm.problem(StorefrontSite(headline: String(repeating: "x", count: 81)), options: options) == "The headline can be up to 80 characters.")
        #expect(StoreSiteForm.problem(StorefrontSite(tagline: String(repeating: "x", count: 201)), options: options) == "The tagline can be up to 200 characters.")
        #expect(StoreSiteForm.problem(StorefrontSite(headline: "Fine"), options: options) == nil)
    }

    @Test func theBodyClearsWhatIsEmpty() {
        let body = StoreSiteForm.body(StorefrontSite(headline: "Hi", hide: ["score"]))
        #expect(body["headline"] as? String == "Hi")
        #expect(body["tagline"] is NSNull)
        #expect(body["hide"] as? [String] == ["score"])
        #expect(body["first"] is NSNull)
    }

    @Test func wordsForTheFirstSection() {
        #expect(StoreSiteForm.firstTitle(nil, options: options) == "The usual order")
        #expect(StoreSiteForm.firstTitle("menu", options: options) == "Menu first")
        #expect(StoreSiteForm.firstTitle("gone", options: options) == "The usual order")
    }

    @Test func aStorefrontFromAnOlderServerStillDecodes() throws {
        let old = try JSONDecoder().decode(VenueStorefront.self, from: Data(#"{"offeringsLabel":"Menu","gallery":[]}"#.utf8))
        #expect(old.site == nil)
        let fresh = try JSONDecoder().decode(VenueStorefront.self, from: Data(#"{"offeringsLabel":"Menu","gallery":[],"site":{"headline":"Hi","tagline":null,"hide":["score"],"first":null},"siteOptions":{"sections":[{"key":"score","label":"Ratings"}],"first":[],"maxHeadline":80,"maxTagline":200}}"#.utf8))
        #expect(fresh.site == StorefrontSite(headline: "Hi", hide: ["score"]))
        #expect(fresh.siteOptions?.sections.first?.label == "Ratings")
    }

    @Test func theAddressIsShownWithoutTheScheme() {
        #expect(StoreSiteForm.shownAddress("https://wooden-robot.favcircles.com") == "wooden-robot.favcircles.com")
    }
}
