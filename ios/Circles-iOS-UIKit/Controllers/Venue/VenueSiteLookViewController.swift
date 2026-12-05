import UIKit

/// How the store's website reads (Wes, 2026-12-04: "Yes owner controls"):
/// a headline and a tagline under the store's name, which sections to show,
/// and which one comes first. Everything else on the page is what the owner
/// already keeps in Manage Store. The choices and the sections come from the
/// server; `StoreSiteForm` turns the form into what is saved.
final class VenueSiteLookViewController: BaseViewController, UITextFieldDelegate {

    override var showsLoadingIndicator: Bool { false }
    override var loadsDataOnViewDidLoad: Bool { false }

    /// The storefront after a save
    var onSaved: ((VenueStorefront) -> Void)?

    private let venueId: String
    private let options: StorefrontSiteOptions
    private var hidden: Set<String>
    private var first: String?

    private lazy var headlineField = VenueFormLayout.textField(placeholder: "Charlotte\u{2019}s friendliest cup", text: nil)
    private lazy var taglineView = VenueFormLayout.textView(text: nil)
    private lazy var firstButton = UIButton.secondaryButton(title: "")
    private lazy var saveButton = UIButton.primaryButton(title: "Save")
    private let problemLabel = VenueFormLayout.problemLabel()
    private var toggles: [(key: String, toggle: UISwitch)] = []

    /// Shown while the website uses a design of the store's own (made with an
    /// AI assistant): the choices on this screen are saved but don't show
    private lazy var customNotice: UIStackView = {
        let label = VenueFormLayout.hintLabel(
            "Your website is showing a design of your own, made with your AI assistant. The choices below are saved, but they only show on the standard page.")
        label.textColor = .label
        let stack = UIStackView(arrangedSubviews: [label, standardButton])
        stack.axis = .vertical
        stack.spacing = 12
        stack.isHidden = true
        return stack
    }()
    private lazy var standardButton = UIButton.secondaryButton(title: "Use the standard page")

    init(venueId: String, site: StorefrontSite, options: StorefrontSiteOptions) {
        self.venueId = venueId
        self.options = options
        self.hidden = Set(site.hide)
        self.first = site.first
        super.init(nibName: nil, bundle: nil)
        headlineField.text = site.headline
        taglineView.text = site.tagline
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "How it reads"
        view.backgroundColor = Constants.Colors.background
        let stack = VenueFormLayout.install(in: view)

        standardButton.addTarget(self, action: #selector(standardTapped), for: .touchUpInside)
        stack.addArrangedSubview(customNotice)
        RewardsService.shared.getSiteDesignStatus(venueId: venueId) { [weak self] result in
            DispatchQueue.main.async {
                if case .success(let status) = result { self?.customNotice.isHidden = !status.custom }
            }
        }

        stack.addArrangedSubview(VenueFormLayout.hintLabel(
            "Your website fills itself from what you keep in Manage Store. Here you choose the words under your store\u{2019}s name, what to leave off, and what comes first."))

        headlineField.delegate = self
        stack.addArrangedSubview(VenueFormLayout.field("Headline", headlineField,
            hint: VenueFormLayout.hintLabel("One line under your store\u{2019}s name. Leave it empty for none.")))
        stack.addArrangedSubview(VenueFormLayout.field("Tagline", taglineView,
            hint: VenueFormLayout.hintLabel("A sentence or two under the headline.")))

        let sections = UIStackView()
        sections.axis = .vertical
        sections.spacing = 14
        for option in options.sections {
            let toggle = UISwitch()
            toggle.isOn = !hidden.contains(option.key)
            toggle.accessibilityLabel = "Show \(option.label)"
            toggles.append((option.key, toggle))
            sections.addArrangedSubview(VenueFormLayout.toggleRow(option.label, toggle))
        }
        stack.addArrangedSubview(VenueFormLayout.field("Sections on your page", sections,
            hint: VenueFormLayout.hintLabel("A section you switch off is left off the page. Your cover photo and your store\u{2019}s name always show. Switching off the menu takes online ordering off the page too.")))

        firstButton.showsMenuAsPrimaryAction = true
        stack.addArrangedSubview(VenueFormLayout.field("What comes first", firstButton,
            hint: VenueFormLayout.hintLabel("The usual order is photos, what\u{2019}s on, waitlist, menu, rewards.")))
        renderFirst()

        stack.addArrangedSubview(problemLabel)
        saveButton.addTarget(self, action: #selector(saveTapped), for: .touchUpInside)
        stack.addArrangedSubview(saveButton)
    }

    private func renderFirst() {
        firstButton.setTitle(StoreSiteForm.firstTitle(first, options: options), for: .normal)
        let usual = UIAction(title: "The usual order", state: first == nil ? .on : .off) { [weak self] _ in
            self?.first = nil
            self?.renderFirst()
        }
        let choices = options.first.map { option in
            UIAction(title: "\(option.label) first", state: first == option.key ? .on : .off) { [weak self] _ in
                self?.first = option.key
                self?.renderFirst()
            }
        }
        firstButton.menu = UIMenu(children: [usual] + choices)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return true
    }

    @objc private func standardTapped() {
        AlertPresenter.showConfirmation(
            title: "Use the standard page?",
            message: "Your website goes back to the standard FavCircles page. Your own design stays saved, and your AI assistant can bring it back.",
            confirmTitle: "Use the standard page", from: self, onConfirm: { [weak self] in
            guard let self else { return }
            self.standardButton.isEnabled = false
            RewardsService.shared.resetSiteDesign(venueId: self.venueId) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.standardButton.isEnabled = true
                    switch result {
                    case .success:
                        self.customNotice.isHidden = true
                        AlertPresenter.showSuccess("Your website shows the standard page now.", from: self)
                    case .failure(let error):
                        AlertPresenter.showError(message: (error as? APIError)?.serverMessage ?? "Couldn\u{2019}t change it. Check your connection and try again.", from: self)
                    }
                }
            }
        })
    }

    @objc private func saveTapped() {
        view.endEditing(true)
        hidden = Set(toggles.filter { !$0.toggle.isOn }.map(\.key))
        let site = StoreSiteForm.site(headline: headlineField.text, tagline: taglineView.text, hidden: hidden, first: first, options: options)
        if let problem = StoreSiteForm.problem(site, options: options) {
            problemLabel.text = problem
            problemLabel.isHidden = false
            return
        }
        problemLabel.isHidden = true
        saveButton.isEnabled = false
        RewardsService.shared.updateStorefrontSite(venueId: venueId, site: site) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                self.saveButton.isEnabled = true
                switch result {
                case .success(let storefront):
                    self.onSaved?(storefront)
                    AlertPresenter.showSuccess("Saved. Your website shows it now.", from: self)
                case .failure(let error):
                    self.problemLabel.text = (error as? APIError)?.serverMessage ?? "Couldn\u{2019}t save. Check your connection and try again."
                    self.problemLabel.isHidden = false
                }
            }
        }
    }
}
