import CoreLocation
import UIKit

/// Step 1: where they live (2026-11-24). At a store: "Is this your
/// neighborhood?" — one tap, and the store's spot gives the zip (no location
/// prompt, no address). Otherwise, or on "Enter my zip instead", a zip field.
/// The zip goes on the profile (PUT users/me), which centers their map and
/// finds people nearby. Just a zip, never an address.
final class ClipNeighborhoodViewController: ClipStepViewController, UITextFieldDelegate {
    private let whyLabel = ClipTheme.label(.systemFont(ofSize: 15), color: UIColor.white.withAlphaComponent(0.8))
    private let zipField = ClipTheme.field(placeholder: "Your zip code", contentType: .postalCode)
    private let zipButton = ClipTheme.glassButton("Enter my zip instead")
    /// Their zip from where they are, no typing (Wes, 2026-12-10)
    private let locationButton = ClipTheme.glassButton("Use my location")
    private var locator: ClipLocationOnce?
    private let doneLabel = ClipTheme.label(.systemFont(ofSize: 17, weight: .semibold), color: ClipTheme.gold)
    private let geocoder = CLGeocoder()
    private var zipFieldShown = false
    /// The store's zip and neighborhood, looked up as the screen opens so the
    /// question can say where it means (Wes, 2026-11-28: "What neighborhood
    /// are you asking is mine?")
    private var storePlacemark: CLPlacemark?
    private var busy = false

    init(flow: ClipOnboardingFlow) {
        super.init(flow: flow, step: .neighborhood,
                   primary: flow.isOwner ? "Yes, that's our zip" : (flow.store?.coordinate != nil ? "Yes, I live near here" : "Continue"))
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        let storeName = flow.store?.name
        if flow.isOwner, let storeName {
            // A store owner (2026-12-12): confirm the store's own zip
            hookLabel.attributedText = ClipTheme.hookText("Your store's", "neighborhood.", size: 42)
            let zip = flow.owner?.intro.zipcode
            detailLabel.text = Self.ownerLine(storeName, zip: zip, placemark: nil)
            if let zip { setPrimaryTitle("Yes, we're in \(zip)") }
            if let spot = flow.store?.coordinate {
                Task { @MainActor in
                    let placemark = try? await geocoder.reverseGeocodeLocation(CLLocation(latitude: spot.latitude, longitude: spot.longitude)).first
                    guard let placemark, let found = placemark.postalCode, Self.isZip(found) else { return }
                    storePlacemark = placemark
                    detailLabel.text = Self.ownerLine(storeName, zip: found, placemark: placemark)
                    if !zipFieldShown { setPrimaryTitle("Yes, we're in \(found)") }
                }
            }
        } else if let spot = flow.store?.coordinate, let storeName {
            hookLabel.attributedText = ClipTheme.hookText("Is \(storeName) in", "your neighborhood?", size: 40)
            detailLabel.text = Self.storeLine(storeName, placemark: nil)
            Task { @MainActor in
                let placemark = try? await geocoder.reverseGeocodeLocation(CLLocation(latitude: spot.latitude, longitude: spot.longitude)).first
                guard let placemark, let zip = placemark.postalCode, Self.isZip(zip) else { return }
                storePlacemark = placemark
                detailLabel.text = Self.storeLine(storeName, placemark: placemark)
                if !zipFieldShown { setPrimaryTitle("Yes, I live near \(zip)") }
            }
        } else {
            hookLabel.attributedText = ClipTheme.hookText("Where's home?", "Your map starts there.", size: 44)
            detailLabel.text = "Your zip centers your map and finds people nearby who save the places you'd love."
        }
        whyLabel.text = flow.isOwner
            ? "Just the store's zip. It's what makes \"nearby\" mean your streets, not the whole city."
            : "Just a zip, never your address. It's what makes \"nearby\" mean your streets, not the whole city."
        if flow.isOwner {
            zipButton.configuration?.attributedTitle = AttributedString("A different zip", attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 18, weight: .semibold)]))
        }
        ClipTheme.lift(whyLabel)
        ClipTheme.lift(doneLabel)
        doneLabel.isHidden = true

        zipField.keyboardType = .numberPad
        zipField.delegate = self
        zipField.accessibilityIdentifier = "clipZip"
        zipField.addTarget(self, action: #selector(zipChanged), for: .editingChanged)
        zipButton.addTarget(self, action: #selector(zipTapped), for: .touchUpInside)
        locationButton.addTarget(self, action: #selector(locationTapped), for: .touchUpInside)
        locationButton.isHidden = true
        locationButton.configuration?.image = UIImage(systemName: "location.fill")
        locationButton.configuration?.imagePadding = 8

        [whyLabel, doneLabel, errorLabel, zipField, locationButton, zipButton].forEach { stack.addArrangedSubview($0) }
        stack.setCustomSpacing(10, after: zipField)
        stack.setCustomSpacing(18, after: whyLabel)
        stack.setCustomSpacing(14, after: doneLabel)
        stack.setCustomSpacing(10, after: errorLabel)

        // An owner whose store has a zip but no spot still just confirms it
        let ownerZipKnown = flow.isOwner && flow.owner?.intro.zipcode != nil
        if flow.store?.coordinate == nil && !ownerZipKnown {
            showZipField(animated: false)
            ClipTheme.animateIn([stepLabel, hookLabel, detailLabel, whyLabel, zipField, locationButton, primaryButton])
        } else {
            zipField.isHidden = true
            ClipTheme.animateIn([stepLabel, hookLabel, detailLabel, whyLabel, zipButton, primaryButton])
        }
        ClipTheme.pulse(primaryButton)
        #if DEBUG
        ClipAutopilot.shared?.ready(self)
        #endif
    }

    // MARK: - Actions

    /// Where they are → their zip, saved like a typed one; their spot is
    /// where "near you" looks. No location (they said no, it's off, nothing
    /// came) → type the zip instead.
    @objc private func locationTapped() {
        guard !busy else { return }
        hideError()
        view.endEditing(true)
        setBusy(true)
        locationButton.configuration?.showsActivityIndicator = true
        let locator = ClipLocationOnce()
        self.locator = locator
        Task { @MainActor in
            defer { self.locationButton.configuration?.showsActivityIndicator = false }
            guard let location = await locator.locate() else {
                setBusy(false)
                showError("Couldn\u{2019}t get your location. Type your zip instead.")
                return
            }
            let placemark = try? await geocoder.reverseGeocodeLocation(location).first
            guard let zip = placemark?.postalCode, Self.isZip(zip) else {
                setBusy(false)
                showError("Couldn\u{2019}t find your zip there. Type it instead.")
                return
            }
            zipField.text = zip
            flow.origin = location.coordinate
            await apply(zip: zip, placemark: placemark)
        }
    }

    @objc private func zipTapped() {
        showZipField(animated: true)
        zipField.becomeFirstResponder()
    }

    private func showZipField(animated: Bool) {
        zipFieldShown = true
        zipField.isHidden = false
        locationButton.isHidden = false
        zipButton.isHidden = true
        setPrimaryTitle("Continue")
        setPrimaryEnabled(Self.isZip(zipField.text))
        if animated { ClipTheme.animateIn([zipField]) }
    }

    @objc private func zipChanged() {
        let digits = (zipField.text ?? "").filter(\.isNumber)
        if zipField.text != digits { zipField.text = String(digits.prefix(5)) }
        hideError()
        setPrimaryEnabled(Self.isZip(zipField.text))
    }

    /// "Finders' Coffee is in Dilworth, 28203. Your map and the people…"
    static func ownerLine(_ storeName: String, zip: String?, placemark: CLPlacemark?) -> String {
        let rest = "Your map starts there, and so do the customers and neighbors we show you."
        guard let zip else { return "Is this where \(storeName) is? \(rest)" }
        let area = [placemark?.subLocality, placemark?.locality].compactMap { $0 }.first
        return "\(storeName) is in \(area.map { "\($0), \(zip)" } ?? zip). \(rest)"
    }

    /// "Port Coffee is in Dilworth, 28203. Say yes and your map …"
    static func storeLine(_ storeName: String, placemark: CLPlacemark?) -> String {
        let rest = "Say yes and your map centers there, with people nearby who save places like it."
        guard let zip = placemark?.postalCode else { return "\(rest)" }
        let area = [placemark?.subLocality, placemark?.locality].compactMap { $0 }.first
        let place = area.map { "\($0), \(zip)" } ?? zip
        return "\(storeName) is in \(place). \(rest)"
    }

    static func isZip(_ text: String?) -> Bool {
        (text ?? "").range(of: "^[0-9]{5}$", options: .regularExpression) != nil
    }

    override func primaryTapped() {
        guard !busy else { return }
        hideError()
        if zipFieldShown {
            guard Self.isZip(zipField.text), let zip = zipField.text else {
                showError("Enter your 5-digit zip code.")
                return
            }
            view.endEditing(true)
            setBusy(true)
            Task { @MainActor in
                // The zip's spot, for "near you" and the city on screen
                let placemark = try? await geocoder.geocodeAddressString(zip).first
                await apply(zip: zip, placemark: placemark)
            }
        } else if let placemark = storePlacemark, let zip = placemark.postalCode {
            // Already looked up as the screen opened
            setBusy(true)
            Task { @MainActor in await apply(zip: zip, placemark: placemark) }
        } else if flow.isOwner, flow.store?.coordinate == nil, let zip = flow.owner?.intro.zipcode {
            // The store's zip from its address (no spot to look up)
            setBusy(true)
            Task { @MainActor in
                let placemark = try? await geocoder.geocodeAddressString(zip).first
                await apply(zip: zip, placemark: placemark)
            }
        } else if let spot = flow.store?.coordinate {
            setBusy(true)
            Task { @MainActor in
                let location = CLLocation(latitude: spot.latitude, longitude: spot.longitude)
                let placemark = try? await geocoder.reverseGeocodeLocation(location).first
                if let zip = placemark?.postalCode, Self.isZip(zip) {
                    await apply(zip: zip, placemark: placemark)
                } else {
                    // Couldn't read the store's zip: ask for it
                    setBusy(false)
                    showZipField(animated: true)
                    zipField.becomeFirstResponder()
                }
            }
        }
    }

    /// Saves the zip on the profile, then on
    private func apply(zip: String, placemark: CLPlacemark?) async {
        do {
            try await ClipAPIClient.shared.updateZipcode(zip, bearer: flow.session.token)
        } catch ClipAPIError.unauthorized {
            setBusy(false)
            showError("Please sign in again.")
            return
        } catch {
            setBusy(false)
            showError(error.localizedDescription)
            return
        }
        let city = [placemark?.locality, placemark?.administrativeArea].compactMap { $0 }.joined(separator: ", ")
        // Where "near you" looks: a missed lookup used to skip the favorites step
        if flow.origin == nil {
            flow.origin = await ClipZipLocator.locate(zip: zip, placemark: placemark)
        }
        flow.record { s in
            s.zipcodeSet = true
            s.city = city.isEmpty ? nil : city
        }
        flow.complete(.neighborhood)
        setBusy(false)
        doneLabel.text = city.isEmpty ? "Saved ✓  Your map is centered." : "\(city) ✓  Your map is centered."
        doneLabel.isHidden = false
        zipField.isHidden = true
        zipButton.isHidden = true
        locationButton.isHidden = true
        setPrimaryEnabled(false)
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.3) { [weak self] in self?.advance() }
    }

    private func setBusy(_ on: Bool) {
        busy = on
        setPrimaryBusy(on)
        zipButton.isEnabled = !on
        locationButton.isEnabled = !on
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        primaryTapped()
        return true
    }

    #if DEBUG
    /// The autopilot's answer: yes at a store, the zip otherwise
    func autopilotAnswer(zip: String) {
        guard zipFieldShown else { primaryTapped(); return }
        // The number pad up for a moment, then the zip
        zipField.becomeFirstResponder()
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { [weak self] in
            guard let self else { return }
            self.zipField.text = zip
            self.zipChanged()
            self.primaryTapped()
        }
    }
    #endif
}
