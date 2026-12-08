import Foundation
import StoreKit

struct SubscriptionProduct {
    static let monthlyProductId = "com.favcircles.circles.premium.subscription.monthly"
    static let annualProductId = "com.favcircles.circles.premium.annual"

    // FavCircles Business — store-owner subscription (separate StoreKit
    // subscription group; never counts toward consumer premium)
    static let businessMonthlyProductId = "com.favcircles.circles.business.subscription.monthly"
    static let businessAnnualProductId = "com.favcircles.circles.business.subscription.annual"
    static let businessProductIds: Set<String> = [businessMonthlyProductId, businessAnnualProductId]

    static func isBusinessProductId(_ id: String) -> Bool {
        businessProductIds.contains(id)
    }

    var isBusinessProduct: Bool {
        SubscriptionProduct.isBusinessProductId(product.id)
    }
    
    let product: Product
    let subscription: Product.SubscriptionInfo?
    
    init(product: Product) {
        self.product = product
        self.subscription = product.subscription
    }
    
    var id: String {
        product.id
    }
    
    var displayName: String {
        product.displayName
    }
    
    var displayPrice: String {
        product.displayPrice
    }
    
    var price: Decimal {
        product.price
    }
    
    var periodUnit: Product.SubscriptionPeriod.Unit? {
        subscription?.subscriptionPeriod.unit
    }
    
    var periodValue: Int? {
        subscription?.subscriptionPeriod.value
    }
    
    var hasFreeTrial: Bool {
        subscription?.introductoryOffer?.paymentMode == .freeTrial
    }
    
    var freeTrialPeriod: String? {
        guard let offer = subscription?.introductoryOffer,
              offer.paymentMode == .freeTrial else { return nil }
        
        let period = offer.period
        switch period.unit {
        case .day:
            return period.value == 1 ? "1 day" : "\(period.value) days"
        case .week:
            return period.value == 1 ? "1 week" : "\(period.value) weeks"
        case .month:
            return period.value == 1 ? "1 month" : "\(period.value) months"
        case .year:
            return period.value == 1 ? "1 year" : "\(period.value) years"
        @unknown default:
            return nil
        }
    }
    
    var subscriptionDescription: String {
        var description = displayPrice
        
        if let unit = periodUnit {
            switch unit {
            case .day:
                description += "/day"
            case .week:
                description += "/week"
            case .month:
                description += "/month"
            case .year:
                description += "/year"
            @unknown default:
                break
            }
        }
        
        if let trialPeriod = freeTrialPeriod {
            description += " after \(trialPeriod) free trial"
        }
        
        return description
    }
    
    // MARK: - Tier Information
    
    var isMonthly: Bool {
        product.id == SubscriptionProduct.monthlyProductId
    }
    
    var isAnnual: Bool {
        product.id == SubscriptionProduct.annualProductId
    }
    
    var tierName: String {
        if isBusinessProduct {
            return product.id == SubscriptionProduct.businessAnnualProductId ? "Business Annual" : "Business Monthly"
        } else if isMonthly {
            return "Monthly"
        } else if isAnnual {
            return "Annual"
        } else {
            return "Premium"
        }
    }
    
    /// What the annual plan saves against paying monthly for a year, from
    /// the App Store's own monthly price (never a price written into the app).
    func savingsPercentage(monthlyPrice: Decimal?) -> Int? {
        guard isAnnual, let monthlyPrice, monthlyPrice > 0 else { return nil }

        // Calculate savings: (monthly * 12 - annual) / (monthly * 12) * 100
        let annualizedMonthly = monthlyPrice * 12
        let annualPrice = price
        
        let savings = (annualizedMonthly - annualPrice) / annualizedMonthly * 100
        return Int(truncating: NSDecimalNumber(decimal: savings))
    }
    
    var pricePerMonth: String? {
        guard isAnnual else { return nil }
        
        let monthlyAmount = price / 12
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.locale = product.priceFormatStyle.locale
        
        if let formattedPrice = formatter.string(from: NSDecimalNumber(decimal: monthlyAmount)) {
            return "\(formattedPrice)/month"
        }
        return nil
    }
    
    var badgeText: String? {
        isAnnual ? "BEST VALUE" : nil
    }
}

// Premium features configuration
struct PremiumFeatures {
    /// From the server's one source (ClientConfigService); built-in values only offline
    static var maxFreeCircles: Int { ClientConfigService.shared.config.freeLimits.maxCircles }
    static var maxFreePlacesPerCircle: Int { ClientConfigService.shared.config.freeLimits.maxPlacesPerCircle }
    
    struct Feature {
        let title: String
        let description: String
        let iconName: String
    }
    
    // Only what Premium really unlocks today (Wes, 2026-10-17); keep in step
    // with backend/config/subscriptionLimits.js
    static let features: [Feature] = [
        Feature(
            title: "Unlimited Circles",
            description: "Free accounts get \(maxFreeCircles). Make as many as you like",
            iconName: "infinity.circle.fill"
        ),
        Feature(
            title: "Unlimited Places",
            description: "No \(maxFreePlacesPerCircle)-place limit on any circle",
            iconName: "mappin.circle.fill"
        ),
        Feature(
            title: "Your Whole Map From Photos",
            description: "Add every place you've photographed, not just the first 25",
            iconName: "photo.on.rectangle.angled"
        ),
        Feature(
            title: "Import Your Places",
            description: "Bring your saves from Google Maps, Mapstr and Swarm",
            iconName: "square.and.arrow.down.on.square.fill"
        ),
        Feature(
            title: "Circle Advisor",
            description: "Get ideas for organizing your circles, from the wand on your profile",
            iconName: "wand.and.stars"
        ),
        Feature(
            title: "Photos & Videos in Chat",
            description: "300 photos and 60 short videos a month (free: 15 photos)",
            iconName: "photo.on.rectangle.angled"
        ),
        Feature(
            title: "Longer Event Videos",
            description: "Up to a minute each and 20 per event (free: 15 seconds, 5)",
            iconName: "video.fill"
        ),
        Feature(
            title: "Export Your Data",
            description: "Download all your circles and places as a spreadsheet",
            iconName: "tablecells.fill"
        )
    ]
}

// FavCircles Business features (store owners)
struct BusinessFeatures {
    static let features: [PremiumFeatures.Feature] = [
        PremiumFeatures.Feature(
            title: "Online Ordering",
            description: "Customers order ahead from your menu and pay you at pickup. No fees, no cut",
            iconName: "bag.fill"
        ),
        PremiumFeatures.Feature(
            title: "Scan Your Menu",
            description: "Photograph your printed menu and every item is on your page; scan your hours and flyers too",
            iconName: "camera.viewfinder"
        ),
        PremiumFeatures.Feature(
            title: "Insights",
            description: "Who's new and who came back, your busiest hours, your FavCircles score, and the reviews waiting for your reply",
            iconName: "chart.xyaxis.line"
        ),
        PremiumFeatures.Feature(
            title: "Bring Them Back",
            description: "Automatic win-back, birthday and almost-there nudges to your customers, with bonus points if you like",
            iconName: "bell.and.waves.left.and.right"
        ),
        PremiumFeatures.Feature(
            title: "Waitlist",
            description: "Customers join the line from your window sticker or your page and get a notification when their table is ready",
            iconName: "person.3.sequence"
        ),
        PremiumFeatures.Feature(
            title: "Bring a Friend",
            description: "Customers share your link; when the friend's first purchase is scanned, both earn the points you set",
            iconName: "person.badge.plus"
        ),
        PremiumFeatures.Feature(
            title: "Full Stats Dashboard",
            description: "Monthly trends for saves, followers, visits, and redemptions",
            iconName: "chart.bar.xaxis"
        ),
        PremiumFeatures.Feature(
            title: "Announcements",
            description: "Post deals, happy hours, and events to your place page and followers",
            iconName: "megaphone.fill"
        ),
        PremiumFeatures.Feature(
            title: "Offers",
            description: "Create the rewards customers redeem their points for",
            iconName: "gift.fill"
        ),
        PremiumFeatures.Feature(
            title: "Loyalty Program",
            description: "Register QR earns customers points on every purchase",
            iconName: "qrcode"
        ),
        PremiumFeatures.Feature(
            title: "Reach Your Followers",
            description: "Updates surface in your followers' activity feeds",
            iconName: "person.2.wave.2.fill"
        )
    ]
}