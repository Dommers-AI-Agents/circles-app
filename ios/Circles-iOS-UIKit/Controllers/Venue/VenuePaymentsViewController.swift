import UIKit
import SafariServices

/// "Take payment online" (2026-12-05): the store connects its own Square
/// account, and customers pay when they order. The card is charged when the
/// store accepts the order, or at pickup if the store turns that on (Wes:
/// "default to pay on acceptance with an allow to pay on pickup toggle").
/// Money goes straight to the store's Square account; FavCircles never holds it.
final class VenuePaymentsViewController: BaseViewController, SFSafariViewControllerDelegate {

    override var showsLoadingIndicator: Bool { true }

    private let venueId: String
    private let venueName: String
    private var status: StorePaymentsStatus?

    private let stack: UIStackView = {
        let s = UIStackView()
        s.axis = .vertical
        s.spacing = 14
        return s
    }()
    private let onlineSwitch = UISwitch()
    private let pickupSwitch = UISwitch()
    private let tipsSwitch = UISwitch()
    private lazy var taxField = VenueFormLayout.textField(placeholder: "7.25", text: nil, keyboard: .decimalPad)
    private lazy var saveButton = UIButton.primaryButton(title: "Save")
    private lazy var connectButton = UIButton.primaryButton(title: "Connect Square")
    private lazy var disconnectButton = UIButton.dangerButton(title: "Disconnect")

    init(venueId: String, venueName: String) {
        self.venueId = venueId
        self.venueName = venueName
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Take payment online"
        view.backgroundColor = Constants.Colors.background
        let form = VenueFormLayout.install(in: view)
        form.addArrangedSubview(stack)
        connectButton.addTarget(self, action: #selector(connectTapped), for: .touchUpInside)
        saveButton.addTarget(self, action: #selector(saveTapped), for: .touchUpInside)
        disconnectButton.addTarget(self, action: #selector(disconnectTapped), for: .touchUpInside)
        onlineSwitch.addTarget(self, action: #selector(onlineChanged), for: .valueChanged)
    }

    override func loadData(completion: (() -> Void)? = nil) {
        StorePaymentsService.shared.status(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let s): self.status = s; self.render()
                case .failure(let error): self.showError(error.serverMessage ?? "Couldn\u{2019}t load your payment settings.")
                }
                completion?()
            }
        }
    }

    // MARK: - Layout

    private func render() {
        stack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        guard let status else { return }
        let connected = status.connection?.isConnected == true
        stack.addArrangedSubview(VenueFormLayout.hintLabel(
            "Customers pay when they order with a card (Google Pay and Apple Pay where they\u{2019}re available). The money goes straight to your Square account at Square\u{2019}s online card rate. FavCircles never holds it."))

        if !connected {
            if status.connection?.status == "needs_reconnect" {
                stack.addArrangedSubview(VenueFormLayout.hintLabel("Square needs you to sign in again. Until then, orders are paid at the counter."))
            }
            if status.canConnect {
                stack.addArrangedSubview(connectButton)
                stack.addArrangedSubview(VenueFormLayout.hintLabel("You\u{2019}ll sign in to Square and choose \u{201C}Allow\u{201D}. Come back here when you\u{2019}re done."))
            } else {
                stack.addArrangedSubview(VenueFormLayout.hintLabel("Taking payment online is coming soon for your store."))
            }
            return
        }

        let c = status.connection!
        let who = [c.merchantName, c.locationName].compactMap { $0 }.joined(separator: " \u{00B7} ")
        stack.addArrangedSubview(VenueFormLayout.hintLabel("\u{2713} Connected to \(c.providerLabel)\(who.isEmpty ? "" : ": \(who)")"))

        let s = status.settings
        onlineSwitch.isOn = s.mode == "pos"
        stack.addArrangedSubview(VenueFormLayout.toggleRow("Customers pay when they order", onlineSwitch))

        pickupSwitch.isOn = s.captureOn == "pickup"
        stack.addArrangedSubview(VenueFormLayout.toggleRow("Charge at pickup instead", pickupSwitch))
        stack.addArrangedSubview(VenueFormLayout.hintLabel(
            "Off: the card is charged when you accept the order. On: it\u{2019}s held when they order and charged when they pick it up. Either way, nothing is charged if you decline. If you cancel after it\u{2019}s charged, it\u{2019}s refunded."))

        tipsSwitch.isOn = s.tips
        stack.addArrangedSubview(VenueFormLayout.toggleRow("Let customers tip", tipsSwitch))

        taxField.text = s.taxRateBps > 0 ? String(format: "%.2f", Double(s.taxRateBps) / 100) : ""
        stack.addArrangedSubview(VenueFormLayout.field("Sales tax (%)", taxField,
            hint: VenueFormLayout.hintLabel("Added to each online order. Use the rate you charge at your register.")))

        stack.addArrangedSubview(saveButton)
        stack.addArrangedSubview(disconnectButton)
        onlineChanged()
    }

    @objc private func onlineChanged() {
        let on = onlineSwitch.isOn
        [pickupSwitch, tipsSwitch].forEach { $0.isEnabled = on }
        taxField.isEnabled = on
    }

    // MARK: - Actions

    @objc private func connectTapped() {
        connectButton.isEnabled = false
        StorePaymentsService.shared.connectURL(venueId: venueId, provider: "square") { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                self.connectButton.isEnabled = true
                switch result {
                case .success(let url):
                    let safari = SFSafariViewController(url: url)
                    safari.delegate = self
                    self.present(safari, animated: true)
                case .failure(let error):
                    self.showError(error.serverMessage ?? "Couldn\u{2019}t open Square. Try again.")
                }
            }
        }
    }

    /// Back from Square's sign-in: read the connection again
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        loadData()
    }

    @objc private func saveTapped() {
        let taxText = (taxField.text ?? "").replacingOccurrences(of: "%", with: "").trimmingCharacters(in: .whitespaces)
        guard let settings = StorePaymentSettingsForm.settings(online: onlineSwitch.isOn, chargeAtPickup: pickupSwitch.isOn, tips: tipsSwitch.isOn, taxText: taxText) else {
            showError("Enter the sales tax as a percent, like 7.25.")
            return
        }
        let loading = AlertPresenter.showLoading(message: "Saving\u{2026}", from: self)
        StorePaymentsService.shared.saveSettings(venueId: venueId, settings) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self else { return }
                    switch result {
                    case .success: self.showSuccess(settings.mode == "pos" ? "Customers now pay when they order." : "Customers pay at the counter.")
                    case .failure(let error): self.showError(error.serverMessage ?? "Couldn\u{2019}t save. Try again.")
                    }
                    self.loadData()
                }
            }
        }
    }

    @objc private func disconnectTapped() {
        showConfirmation(title: "Disconnect Square?", message: "Orders go back to being paid at the counter. You can connect again any time.") { [weak self] in
            guard let self else { return }
            StorePaymentsService.shared.disconnect(venueId: self.venueId) { result in
                DispatchQueue.main.async {
                    if case .failure(let error) = result { self.showError(error.serverMessage ?? "Couldn\u{2019}t disconnect. Try again.") }
                    self.loadData()
                }
            }
        }
    }
}
