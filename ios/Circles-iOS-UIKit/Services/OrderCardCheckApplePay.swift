import UIKit
import PassKit
import StripeApplePay

/// The $0 card check for an order at a store that requires one (2026-12-04),
/// through Apple Pay: the wallet shows "Amount Pending" for the store, the
/// card goes to Stripe as a SetupIntent on FavCircles' account, and nothing
/// is charged. The customer pays at the counter as usual.
///
/// Like `ApplePayCoordinator` (postcards), the check is created inside the
/// wallet's callback, after the person authorizes, because Apple won't
/// present the sheet after network work; and the object keeps itself alive
/// for the length of the sheet, since Stripe's context holds a weak delegate.
final class OrderCardCheckApplePay: NSObject, ApplePayContextDelegate {

    enum Outcome {
        /// The card passed; send this id with the order
        case verified(setupIntentId: String)
        case canceled
    }

    private let startCheck: () async throws -> OrderService.CardCheckStart
    private var continuation: CheckedContinuation<Outcome, Error>?
    private var selfReference: OrderCardCheckApplePay?
    private var startedId: String?
    private var startError: Error?
    private var finished = false
    /// Turns "the sheet never appeared" into an error instead of an await
    /// that never returns (see ApplePayCoordinator: Stripe drops the
    /// presentation result). Long, so a real check is never cut off.
    private var watchdog: Task<Void, Never>?

    init(startCheck: @escaping () async throws -> OrderService.CardCheckStart) {
        self.startCheck = startCheck
    }

    /// Whether this device can use Apple Pay at all (an empty Wallet still counts)
    static var deviceCanPay: Bool { PKPaymentAuthorizationController.canMakePayments() }

    @MainActor
    func present(placeName: String, publishableKey: String, merchantId: String, from presenter: UIViewController) async throws -> Outcome {
        // A device with Apple Pay but no card: add one in Wallet, then come back
        guard StripeAPI.deviceSupportsApplePay() else {
            PKPassLibrary().openPaymentSetup()
            throw OrderCardCheckError.noCard
        }
        StripeAPI.defaultPublishableKey = publishableKey
        let request = StripeAPI.paymentRequest(withMerchantIdentifier: merchantId, country: "US", currency: "USD")
        // Nothing is charged here: the wallet says so, and the last line (the
        // one it prefixes with "Pay") is the store, amount pending
        request.paymentSummaryItems = [
            PKPaymentSummaryItem(label: "Card check, not charged", amount: .zero),
            PKPaymentSummaryItem(label: "\(placeName), pay at pickup", amount: .zero, type: .pending)
        ]
        // The name the store sees on the order, to match at the counter.
        // Apple Pay hands over the billing name only with the billing address
        // (filled in from the card); [.name] alone came back empty (2026-12-04)
        request.requiredBillingContactFields = [.name, .postalAddress]
        guard let context = STPApplePayContext(paymentRequest: request, delegate: self) else {
            throw OrderCardCheckError.applePayUnavailable
        }
        let window = presenter.viewIfLoaded?.window
        return try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            self.selfReference = self
            context.presentApplePay(from: window)
            self.watchdog = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 5 * 60 * 1_000_000_000)
                guard !Task.isCancelled, let self else { return }
                await MainActor.run { self.finish(.failure(OrderCardCheckError.applePayDidNotOpen)) }
            }
        }
    }

    private func finish(_ result: Result<Outcome, Error>) {
        guard !finished else { return }
        finished = true
        watchdog?.cancel()
        watchdog = nil
        let continuation = self.continuation
        self.continuation = nil
        selfReference = nil
        continuation?.resume(with: result)
    }

    // MARK: - ApplePayContextDelegate

    func applePayContext(_ context: STPApplePayContext, didCreatePaymentMethod paymentMethod: StripeAPI.PaymentMethod,
                         paymentInformation: PKPayment, completion: @escaping STPIntentClientSecretCompletionBlock) {
        Task {
            do {
                let started = try await startCheck()
                startedId = started.setupIntentId
                completion(started.clientSecret, nil)
            } catch {
                startError = error
                completion(nil, error)
            }
        }
    }

    func applePayContext(_ context: STPApplePayContext, didCompleteWith status: STPApplePayContext.PaymentStatus, error: Error?) {
        switch status {
        case .success:
            if let id = startedId { finish(.success(.verified(setupIntentId: id))) } else { finish(.failure(OrderCardCheckError.declined)) }
        case .userCancellation:
            finish(.success(.canceled))
        case .error:
            finish(.failure(startError ?? OrderCardCheckError.declined))
        @unknown default:
            finish(.failure(OrderCardCheckError.declined))
        }
    }
}

enum OrderCardCheckError: LocalizedError {
    case noCard, applePayUnavailable, applePayDidNotOpen, declined
    var errorDescription: String? {
        switch self {
        case .noCard: return "Add a card to Apple Wallet, then place your order again."
        case .applePayUnavailable: return "Apple Pay isn\u{2019}t available on this device. This store asks for a card with each order; you can order on its web page instead."
        case .applePayDidNotOpen: return "Apple Pay didn\u{2019}t open. Check that Apple Pay is set up on this device, then try again."
        case .declined: return "That card didn\u{2019}t go through. Try another card in Apple Pay."
        }
    }
}
