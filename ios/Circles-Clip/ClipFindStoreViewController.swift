import UIKit
import MapKit
import StoreKit

// The store-owner coaster (Wes, 2026-12-16): the clip sold the benefits on its
// first screen (ClipStoreOwnerViewController, findStore mode), they signed in,
// and here they find their business and claim it. A person at FavCircles
// approves the claim; tapping the "approved" notification opens the app's
// welcome and owner tour.
final class ClipFindStoreViewController: UIViewController, UITextFieldDelegate, SKOverlayDelegate {

    private let session: ClipSession
    private let locator = ClipLocationOnce()
    private var origin: CLLocationCoordinate2D?
    private var searchTask: Task<Void, Never>?
    private var picked: MKMapItem?

    private let backdrop = ClipBackdropView(showsRoute: false)
    private let brandMark = ClipTheme.brandMarkView(side: 40)
    private lazy var brandHeader = ClipTheme.brandHeader(mark: brandMark)
    private let scroll = UIScrollView()
    private let stack = UIStackView()
    private let hookLabel = ClipTheme.label(ClipTheme.serif(40))
    private let detailLabel = ClipTheme.label(.systemFont(ofSize: 17), color: UIColor.white.withAlphaComponent(0.9))
    private let searchField = ClipTheme.field(placeholder: "Your store's name", contentType: .organizationName)
    private let results = UIStackView()
    private let statusLabel = ClipTheme.label(.systemFont(ofSize: 14), color: UIColor.white.withAlphaComponent(0.7))
    private let nameField = ClipTheme.field(placeholder: "Your name", contentType: .name)
    private let emailField = ClipTheme.field(placeholder: "Business email", contentType: .emailAddress)
    private let phoneField = ClipTheme.field(placeholder: "Phone (optional)", contentType: .telephoneNumber)
    private lazy var claimButton = ClipTheme.primaryButton("Claim it")
    private let changeButton = ClipTheme.linkButton("Pick a different store")
    private let errorLabel = ClipTheme.label(.systemFont(ofSize: 15, weight: .medium), color: UIColor(red: 1, green: 0.62, blue: 0.58, alpha: 1))
    private var overlayShown = false

    init(session: ClipSession) {
        self.session = session
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = ClipTheme.ink
        navigationController?.setNavigationBarHidden(true, animated: false)
        view.addSubview(backdrop)
        view.addSubview(brandHeader)
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.keyboardDismissMode = .interactive
        view.addSubview(scroll)
        stack.axis = .vertical
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)

        hookLabel.attributedText = ClipTheme.hookText("Find", "your store.", size: 40)
        detailLabel.text = "Type its name. We'll show the matches near you."
        [hookLabel, detailLabel, statusLabel].forEach(ClipTheme.lift)
        searchField.returnKeyType = .search
        searchField.autocorrectionType = .no
        searchField.clearButtonMode = .whileEditing
        searchField.delegate = self
        searchField.addTarget(self, action: #selector(searchChanged), for: .editingChanged)
        results.axis = .vertical
        results.spacing = 8
        nameField.text = session.displayName
        nameField.autocapitalizationType = .words
        emailField.text = session.email.flatMap { $0.hasSuffix("privaterelay.appleid.com") ? nil : $0 }
        emailField.keyboardType = .emailAddress
        emailField.autocapitalizationType = .none
        emailField.autocorrectionType = .no
        phoneField.keyboardType = .phonePad
        claimButton.addTarget(self, action: #selector(claimTapped), for: .touchUpInside)
        changeButton.addTarget(self, action: #selector(changeTapped), for: .touchUpInside)
        errorLabel.isHidden = true
        statusLabel.textAlignment = .center

        [hookLabel, detailLabel, searchField, statusLabel, results, nameField, emailField, phoneField, errorLabel, claimButton, changeButton]
            .forEach { stack.addArrangedSubview($0) }
        stack.setCustomSpacing(16, after: detailLabel)
        showPicking()

        NSLayoutConstraint.activate([
            backdrop.topAnchor.constraint(equalTo: view.topAnchor),
            backdrop.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            backdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            brandHeader.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            brandHeader.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            scroll.topAnchor.constraint(equalTo: brandHeader.bottomAnchor, constant: 16),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -28),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 26),
            stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -26)
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)),
                                               name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        searchField.becomeFirstResponder()
    }

    // MARK: - Finding it

    private func showPicking() {
        picked = nil
        hookLabel.attributedText = ClipTheme.hookText("Find", "your store.", size: 40)
        detailLabel.text = "Type its name. We'll show the matches near you."
        searchField.isHidden = false
        results.isHidden = false
        [nameField, emailField, phoneField, claimButton, changeButton].forEach { $0.isHidden = true }
        errorLabel.isHidden = true
    }

    @objc private func searchChanged() {
        searchTask?.cancel()
        let query = (searchField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard query.count >= 2 else { render([]); statusLabel.text = nil; return }
        searchTask = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 350_000_000)
            guard !Task.isCancelled else { return }
            if origin == nil { origin = await locator.locate()?.coordinate }
            let request = MKLocalSearch.Request()
            request.naturalLanguageQuery = query
            request.resultTypes = .pointOfInterest
            if let origin { request.region = MKCoordinateRegion(center: origin, latitudinalMeters: 40_000, longitudinalMeters: 40_000) }
            statusLabel.text = "Searching…"
            let items = (try? await MKLocalSearch(request: request).start().mapItems) ?? []
            guard !Task.isCancelled else { return }
            statusLabel.text = items.isEmpty ? "No matches yet. Try the name on your sign." : nil
            render(Array(items.prefix(8)))
        }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if textField === searchField { searchChanged(); textField.resignFirstResponder() } else { claimTapped() }
        return true
    }

    private func render(_ items: [MKMapItem]) {
        results.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for item in items {
            let button = ClipTheme.glassButton(item.name ?? "Store")
            var config = button.configuration
            config?.subtitle = Self.address(of: item)
            config?.titleAlignment = .leading
            config?.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16)
            button.configuration = config
            button.contentHorizontalAlignment = .leading
            button.constraints.filter { $0.firstAttribute == .height }.forEach { $0.isActive = false }
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 58).isActive = true
            button.addAction(UIAction { [weak self] _ in self?.pick(item) }, for: .touchUpInside)
            results.addArrangedSubview(button)
        }
    }

    static func address(of item: MKMapItem) -> String? {
        let p = item.placemark
        let parts = [[p.subThoroughfare, p.thoroughfare].compactMap { $0 }.joined(separator: " "), p.locality ?? "", p.administrativeArea ?? ""]
            .filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }

    private func pick(_ item: MKMapItem) {
        picked = item
        view.endEditing(true)
        let name = item.name ?? "your store"
        hookLabel.attributedText = ClipTheme.hookText("Claim", "\(name).", size: 40)
        detailLabel.text = [Self.address(of: item), "How can we reach you to confirm it's yours?"].compactMap { $0 }.joined(separator: "\n\n")
        searchField.isHidden = true
        results.isHidden = true
        statusLabel.text = nil
        [nameField, emailField, phoneField, claimButton, changeButton].forEach { $0.isHidden = false }
        claimButton.configuration?.attributedTitle = AttributedString("Claim \(name)", attributes: AttributeContainer([.font: ClipTheme.primaryFont]))
        ClipTheme.animateIn([hookLabel, detailLabel, nameField, emailField, phoneField, claimButton, changeButton])
    }

    @objc private func changeTapped() { showPicking(); searchField.becomeFirstResponder() }

    // MARK: - Claiming it

    @objc private func claimTapped() {
        guard let item = picked else { return }
        let name = (nameField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let email = (emailField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !name.isEmpty else { return showError("Type your name.") }
        guard email.range(of: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$", options: .regularExpression) != nil else {
            return showError("Type an email we can reach you at.")
        }
        errorLabel.isHidden = true
        view.endEditing(true)
        claimButton.isEnabled = false
        claimButton.configuration?.showsActivityIndicator = true
        let coordinate = item.placemark.coordinate
        var body: [String: Any] = [
            "name": item.name ?? "", "address": Self.address(of: item) ?? (item.name ?? ""),
            "lat": coordinate.latitude, "lng": coordinate.longitude,
            "contactName": name, "contactEmail": email,
            "message": "Claimed from the App Clip (store-owner coaster)"
        ]
        if let phone = item.phoneNumber { body["phone"] = phone }
        if let website = item.url?.absoluteString { body["website"] = website }
        if let poi = item.pointOfInterestCategory?.rawValue { body["applePoiCategory"] = poi }
        let contactPhone = (phoneField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !contactPhone.isEmpty { body["contactPhone"] = contactPhone }
        Task { @MainActor in
            defer {
                claimButton.isEnabled = true
                claimButton.configuration?.showsActivityIndicator = false
            }
            do {
                try await ClipAPIClient.shared.claimBusiness(body, bearer: session.token)
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                showSent(storeName: item.name ?? "your store")
            } catch {
                showError(error.localizedDescription)
            }
        }
    }

    private func showSent(storeName: String) {
        hookLabel.attributedText = ClipTheme.hookText("Claim sent.", "\(storeName) is almost yours.", size: 38)
        detailLabel.text = "We check every claim, usually within a day. When it's approved you'll get a notification: tap it and the app welcomes you and walks you through your store, step by step.\n\nYou can also set it all up by chatting with Claude, ChatGPT or Grok."
        [searchField, results, nameField, emailField, phoneField, changeButton, errorLabel].forEach { $0.isHidden = true }
        statusLabel.text = nil
        claimButton.configuration?.attributedTitle = AttributedString("Get the app", attributes: AttributeContainer([.font: ClipTheme.primaryFont]))
        claimButton.removeTarget(self, action: #selector(claimTapped), for: .touchUpInside)
        claimButton.addTarget(self, action: #selector(getAppTapped), for: .touchUpInside)
        ClipTheme.animateIn([hookLabel, detailLabel, claimButton])
        guard !overlayShown, let scene = view.window?.windowScene else { return }
        overlayShown = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
            let overlay = SKOverlay(configuration: SKOverlay.AppClipConfiguration(position: .bottom))
            overlay.delegate = self
            overlay.present(in: scene)
        }
    }

    @objc private func getAppTapped() {
        if let url = URL(string: "https://apps.apple.com/us/app/favcircles/id6746807095") { UIApplication.shared.open(url) }
    }

    private func showError(_ message: String) {
        errorLabel.text = message
        errorLabel.isHidden = false
        UINotificationFeedbackGenerator().notificationOccurred(.error)
    }

    @objc private func keyboardChanged(_ note: Notification) {
        guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        let overlap = max(0, view.bounds.maxY - view.convert(frame, from: nil).minY)
        scroll.contentInset.bottom = overlap
    }
}
