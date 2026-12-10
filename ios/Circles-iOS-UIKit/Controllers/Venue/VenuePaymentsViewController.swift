import UIKit
import SafariServices

/// "Take payment online" (2026-12-05): the store connects its own Square
/// account, and customers pay when they order. The card is charged when the
/// store accepts the order, or at pickup if the store turns that on (Wes:
/// "default to pay on acceptance with an allow to pay on pickup toggle").
/// Money goes straight to the store's Square account; FavCircles never holds it.
final class VenuePaymentsViewController: BaseViewController, SFSafariViewControllerDelegate {

    override var showsLoadingIndicator: Bool { true }

    /// Manage Store refreshes its Payments row after a change here
    var onChanged: (() -> Void)?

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
    private lazy var connectStripeButton = UIButton.primaryButton(title: "Connect Stripe")
    private lazy var connectCloverButton = UIButton.primaryButton(title: "Connect Clover")
    private lazy var connectToastButton = UIButton.primaryButton(title: "Connect Toast")
    private lazy var disconnectButton = UIButton.dangerButton(title: "Disconnect")
    private let agreeSwitch = UISwitch()
    private lazy var termsButton = UIButton.smallActionButton(title: "Read FavCircles\u{2019} Terms of Service", style: .secondary)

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
        connectStripeButton.addTarget(self, action: #selector(connectStripeTapped), for: .touchUpInside)
        connectCloverButton.addTarget(self, action: #selector(connectCloverTapped), for: .touchUpInside)
        connectToastButton.addTarget(self, action: #selector(connectToastTapped), for: .touchUpInside)
        agreeSwitch.addTarget(self, action: #selector(agreeChanged), for: .valueChanged)
        termsButton.addTarget(self, action: #selector(termsTapped), for: .touchUpInside)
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
            "Customers pay when they order with a card (Google Pay and Apple Pay where they\u{2019}re available). The money goes straight to your own Square, Stripe or Clover account at its online card rate. FavCircles never holds it."))

        if !connected {
            if status.connection?.status == "needs_reconnect" {
                stack.addArrangedSubview(VenueFormLayout.hintLabel("Square needs you to sign in again. Until then, orders are paid at the counter."))
            }
            if status.canConnect {
                // How to connect (Wes, 2026-12-05: "put instructions next to 'connect square'")
                stack.addArrangedSubview(VenueFormLayout.field("How to connect", VenueFormLayout.hintLabel(StorePaymentsCopy.connectSteps),
                    hint: nil))
                // The terms, agreed before connecting ("make sure they accept any liability terms")
                if let terms = status.terms, status.termsAccepted != true {
                    stack.addArrangedSubview(VenueFormLayout.field(terms.title, VenueFormLayout.hintLabel(StorePaymentsCopy.termsText(terms.points)), hint: nil))
                    if terms.termsOfServiceUrl != nil { stack.addArrangedSubview(termsButton) }
                    agreeSwitch.isOn = false
                    stack.addArrangedSubview(VenueFormLayout.toggleRow("I agree to these terms for my business", agreeSwitch))
                }
                // Whichever the server can connect today, plus any coming soon
                // (Wes, 2026-12-10: Clover shows; a tap says it's coming)
                let ready = Set(status.providers.filter { $0.ready || $0.comingSoon == true }.map(\.key))
                if ready.contains("square") { stack.addArrangedSubview(connectButton) }
                if ready.contains("stripe") { stack.addArrangedSubview(connectStripeButton) }
                if ready.contains("clover") { stack.addArrangedSubview(connectCloverButton) }
                if ready.contains("toast") { stack.addArrangedSubview(connectToastButton) }
                if ready.isEmpty { stack.addArrangedSubview(VenueFormLayout.hintLabel("Connecting a payment system isn\u{2019}t available right now.")) }
                agreeChanged()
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

    @objc private func agreeChanged() {
        let needsAgreement = status?.termsAccepted != true && status?.terms != nil
        for button in [connectButton, connectStripeButton, connectCloverButton, connectToastButton] {
            button.isEnabled = !needsAgreement || agreeSwitch.isOn
            button.alpha = button.isEnabled ? 1 : 0.5
        }
    }

    @objc private func termsTapped() {
        guard let link = status?.terms?.termsOfServiceUrl, let url = URL(string: link) else { return }
        present(SFSafariViewController(url: url), animated: true)
    }

    @objc private func onlineChanged() {
        let on = onlineSwitch.isOn
        [pickupSwitch, tipsSwitch].forEach { $0.isEnabled = on }
        taxField.isEnabled = on
    }

    // MARK: - Actions

    @objc private func connectTapped() { connect("square", button: connectButton) }
    @objc private func connectStripeTapped() { connect("stripe", button: connectStripeButton) }
    @objc private func connectCloverTapped() { connect("clover", button: connectCloverButton) }
    @objc private func connectToastTapped() { connect("toast", button: connectToastButton) }

    /// A provider that's coming soon: say so, without starting a sign-in
    /// (for super-users the server reports it ready instead, to test Clover's sandbox)
    private func comingSoonNote(_ provider: String) -> String? {
        guard let p = status?.providers.first(where: { $0.key == provider }), p.comingSoon == true, !p.ready else { return nil }
        return p.note ?? "\(p.label) is coming soon."
    }

    private func connect(_ provider: String, button: UIButton) {
        if let note = comingSoonNote(provider) {
            AlertPresenter.showInfo(title: "Coming soon", message: note, from: self)
            return
        }
        let needsAgreement = status?.termsAccepted != true && status?.terms != nil
        guard !needsAgreement || agreeSwitch.isOn else { return showError("Agree to the terms first.") }
        button.isEnabled = false
        let accept = needsAgreement ? status?.terms?.version : nil
        StorePaymentsService.shared.connectURL(venueId: venueId, provider: provider, acceptTerms: accept) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                button.isEnabled = true
                switch result {
                case .success(let url):
                    let safari = SFSafariViewController(url: url)
                    safari.delegate = self
                    self.present(safari, animated: true)
                case .failure(let error):
                    self.showError(error.serverMessage ?? "Couldn\u{2019}t open \(provider.prefix(1).uppercased() + provider.dropFirst()). Try again.")
                }
            }
        }
    }

    /// Back from Square's sign-in: read the connection again
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        loadData()
        onChanged?()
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
                    case .success:
                        self.showSuccess(settings.mode == "pos" ? "Customers now pay when they order." : "Customers pay at the counter.")
                        self.onChanged?()
                    case .failure(let error): self.showError(error.serverMessage ?? "Couldn\u{2019}t save. Try again.")
                    }
                    self.loadData()
                }
            }
        }
    }

    @objc private func disconnectTapped() {
        showConfirmation(title: "Disconnect \(status?.connection?.providerLabel ?? "Square")?", message: "Orders go back to being paid at the counter. You can connect again any time.") { [weak self] in
            guard let self else { return }
            StorePaymentsService.shared.disconnect(venueId: self.venueId) { result in
                DispatchQueue.main.async {
                    if case .failure(let error) = result { self.showError(error.serverMessage ?? "Couldn\u{2019}t disconnect. Try again.") }
                    self.loadData()
                    self.onChanged?()
                }
            }
        }
    }
}
