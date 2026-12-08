import UIKit

/// The customer's order before it's sent (2026-10-20): quantities, a note
/// per item and for the order, pickup as soon as possible or at a time, the
/// estimate, and "pay at the counter". Placing it opens its status.
final class OrderReviewViewController: BaseViewController {

    override var showsLoadingIndicator: Bool { false }
    override var loadsDataOnViewDidLoad: Bool { false }

    /// The menu screen keeps the cart in step with changes made here
    var onCartChanged: ((OrderCart) -> Void)?

    private let venueId: String
    private let placeName: String
    private let ordering: StoreOrdering
    private var cart: OrderCart { didSet { onCartChanged?(cart); render() } }
    private var orderNote: String?
    private var pickupLater = false
    private let testOrder: Bool
    /// Paid online through the store's own Square (2026-12-05); nil = at the counter
    private var payment: OrderPaymentInfo? { ordering.payment }
    private var tipPercent = 0
    private lazy var tipControl: UISegmentedControl = {
        let options = [0] + (payment?.tipPercents ?? [])
        let control = UISegmentedControl(items: options.map { $0 == 0 ? "No tip" : "\($0)%" })
        control.selectedSegmentIndex = 0
        control.addAction(UIAction { [weak self, weak control] _ in
            guard let self, let control else { return }
            self.tipPercent = options[control.selectedSegmentIndex]
            self.render()
        }, for: .valueChanged)
        return control
    }()

    private let tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .insetGrouped)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 56
        return table
    }()
    private let whenControl = UISegmentedControl(items: ["As soon as possible", "Later"])
    private let timePicker: UIDatePicker = {
        let picker = UIDatePicker()
        picker.datePickerMode = .dateAndTime
        picker.preferredDatePickerStyle = .compact
        picker.minuteInterval = 5
        return picker
    }()
    private lazy var chrome = RichListChrome(compactTitle: title)
    private lazy var placeButton = UIButton.primaryButton(title: OrderCardCheckRules.placeButtonTitle(requireCard: ordering.requireCard, testOrder: testOrder))

    init(venueId: String, placeName: String, ordering: StoreOrdering, cart: OrderCart, testOrder: Bool = false) {
        self.testOrder = testOrder
        self.venueId = venueId
        self.placeName = placeName
        self.ordering = ordering
        self.cart = cart
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = testOrder ? "Test order" : "Your order"
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "cell")
        view.addSubview(tableView)
        placeButton.translatesAutoresizingMaskIntoConstraints = false
        placeButton.addTarget(self, action: #selector(placeTapped), for: .touchUpInside)
        view.addSubview(placeButton)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: placeButton.topAnchor, constant: -8),
            placeButton.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 20),
            placeButton.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -20),
            placeButton.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -10)
        ])
        chrome.install(in: self, tableView: tableView)
        whenControl.selectedSegmentIndex = 0
        whenControl.addTarget(self, action: #selector(whenChanged), for: .valueChanged)
        resetTimeLimits()
        render()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    /// The store, how many items and about what they come to
    private func renderHero() {
        let est = cart.estimate
        chrome.hero.configure(title: testOrder ? "Test order" : "Your order",
                              subtitle: OrderListCopy.reviewSummary(placeName: placeName, items: cart.itemCount,
                                                                    estimate: OrderCart.estimateText(total: est.total, partial: est.partial)),
                              symbol: "bag.fill", tint: RichStyle.Tint.orange)
        chrome.heroDidChange()
    }

    /// A row's colored tile, in the rich look only
    private func richImage(_ symbol: String, _ tint: UIColor) -> UIImage? {
        chrome.isRich ? RichStyle.iconTile(symbol: symbol, tint: tint) : nil
    }

    private var earliestPickup: Date { Date().addingTimeInterval(TimeInterval(ordering.leadMinutes * 60)) }

    private func resetTimeLimits() {
        timePicker.minimumDate = earliestPickup
        timePicker.maximumDate = Date().addingTimeInterval(23.5 * 3600)
        if timePicker.date < earliestPickup { timePicker.date = earliestPickup.addingTimeInterval(15 * 60) }
    }

    @objc private func whenChanged() {
        pickupLater = whenControl.selectedSegmentIndex == 1
        resetTimeLimits()
        tableView.reloadSections(IndexSet(integer: 1), with: .automatic)
    }

    private func render() {
        placeButton.isEnabled = !cart.isEmpty
        placeButton.alpha = cart.isEmpty ? 0.5 : 1
        if payment != nil {
            placeButton.setTitle("Pay \(OrderPaymentMath.dollars(totals.total)) \u{00B7} place \(testOrder ? "test " : "")order", for: .normal)
        }
        tableView.reloadData()
        renderHero()
    }

    /// Subtotal, tax and tip for a store that takes payment online
    private var totals: OrderPaymentMath.Totals {
        OrderPaymentMath.totals(lines: cart.lines.map { (name: $0.name, price: $0.price, qty: $0.qty) },
                                taxRateBps: payment?.taxRateBps ?? 0, tipPercent: payment?.tips == true ? tipPercent : 0)
    }

    /// The money section's rows when the store takes payment online
    private enum PayRow { case subtotal, tax, tip, tipPicker, total }
    private var payRows: [PayRow] {
        guard let payment else { return [] }
        var rows: [PayRow] = [.subtotal]
        if payment.taxRateBps > 0 { rows.append(.tax) }
        if payment.tips { rows += [.tipPicker, .tip] }
        rows.append(.total)
        return rows
    }

    // MARK: - Place

    @objc private func placeTapped() {
        guard !cart.isEmpty else { return }
        let pickupAt: Date? = pickupLater ? max(timePicker.date, earliestPickup) : nil
        if payment != nil { return payThenSend(pickupAt: pickupAt) }
        guard ordering.requireCard else { send(pickupAt: pickupAt, cardCheckId: nil); return }
        checkCardThenSend(pickupAt: pickupAt)
    }

    /// The store takes payment online: Square's card sheet, then the order
    /// with the card's one-time token (held on the store's account)
    private func payThenSend(pickupAt: Date?) {
        let t = totals
        if let item = t.unpricedItem {
            return showError("\u{201C}\(item)\u{201D} is priced at the counter, so this order can\u{2019}t be paid in the app. Remove it or call the store.")
        }
        let tip = tipPercent
        // Stripe: the server first makes the held payment for exactly this order
        if payment?.provider == "stripe" {
            placeButton.isEnabled = false
            OrderService.shared.startPayment(venueId: venueId, cart: cart, pickupAt: pickupAt, tipPercent: tip, test: testOrder) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.placeButton.isEnabled = !self.cart.isEmpty
                    switch result {
                    case .success(let start):
                        self.presentPaySheet(total: t.total, clientSecret: start.clientSecret) { piId in
                            self.send(pickupAt: pickupAt, cardCheckId: nil, payClient: ["paymentIntentId": piId], tipPercent: tip)
                        }
                    case .failure(let error):
                        self.showError(error.serverMessage ?? "Couldn\u{2019}t start the payment. Try again.")
                    }
                }
            }
            return
        }
        presentPaySheet(total: t.total, clientSecret: nil) { [weak self] token in
            self?.send(pickupAt: pickupAt, cardCheckId: nil, payClient: ["sourceId": token], tipPercent: tip)
        }
    }

    /// The store's own card form (Square, or Stripe confirming its held payment)
    private func presentPaySheet(total: Int, clientSecret: String?, onToken: @escaping (String) -> Void) {
        let sheet = SquarePaySheetViewController(venueId: venueId, totalCents: total, clientSecret: clientSecret) { outcome in
            guard case .token(let token) = outcome else { return }
            DispatchQueue.main.async { onToken(token) }
        }
        let nav = UINavigationController(rootViewController: sheet)
        sheet.title = "Pay"
        nav.modalPresentationStyle = .pageSheet
        present(nav, animated: true)
    }

    /// The store asks for a card: Apple Pay checks it for $0 (nothing is
    /// charged), then the order goes with the check's id. Straight from the
    /// tap, because Apple won't open the wallet after network work.
    private func checkCardThenSend(pickupAt: Date?) {
        guard let key = ordering.cardPublishableKey, let merchantId = ordering.applePayMerchantId else {
            showError("Couldn\u{2019}t open Apple Pay. Close this and open the store again.")
            return
        }
        guard OrderCardCheckApplePay.deviceCanPay else {
            showError(OrderCardCheckError.applePayUnavailable.localizedDescription)
            return
        }
        let venueId = self.venueId, cart = self.cart, test = self.testOrder
        let applePay = OrderCardCheckApplePay {
            try await OrderService.shared.startCardCheck(venueId: venueId, cart: cart, pickupAt: pickupAt, test: test)
        }
        placeButton.isEnabled = false
        Task { @MainActor [weak self] in
            guard let self else { return }
            defer { self.placeButton.isEnabled = !self.cart.isEmpty }
            do {
                switch try await applePay.present(placeName: self.placeName, publishableKey: key, merchantId: merchantId, from: self) {
                case .verified(let id): self.send(pickupAt: pickupAt, cardCheckId: id)
                case .canceled: break
                }
            } catch let error as APIError {
                self.showError(error.serverMessage ?? OrderCardCheckError.declined.localizedDescription)
            } catch {
                self.showError(error.localizedDescription)
            }
        }
    }

    private func send(pickupAt: Date?, cardCheckId: String?, payClient: [String: String]? = nil, tipPercent: Int = 0) {
        let loading = AlertPresenter.showLoading(message: "Sending your order\u{2026}", from: self)
        OrderService.shared.place(venueId: venueId, cart: cart, note: orderNote, pickupAt: pickupAt, test: testOrder, cardCheckId: cardCheckId,
                                  payClient: payClient, tipPercent: tipPercent) { [weak self] result in
            DispatchQueue.main.async {
                loading.dismiss(animated: true) {
                    guard let self else { return }
                    switch result {
                    case .success(let order):
                        AnalyticsService.shared.logEvent("order_placed", parameters: ["items": String(order.itemCount)])
                        self.onCartChanged?(OrderCart())
                        let status = OrderStatusViewController(order: order)
                        guard let nav = self.navigationController else { return }
                        // Back from the status goes to the menu, not this form
                        var stack = nav.viewControllers
                        stack.removeLast()
                        stack.append(status)
                        nav.setViewControllers(stack, animated: true)
                    case .failure(let error):
                        self.showError(error.serverMessage ?? "Your order didn\u{2019}t go through. Try again.")
                    }
                }
            }
        }
    }
}

extension OrderReviewViewController: UITableViewDataSource, UITableViewDelegate {
    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    // 0 items · 1 pickup · 2 note · 3 estimate
    func numberOfSections(in tableView: UITableView) -> Int { 4 }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        switch section {
        case 0: return max(1, cart.lines.count)
        case 1: return pickupLater ? 2 : 1
        case 3 where payment != nil: return payRows.count
        default: return 1
        }
    }

    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        ["\(placeName)", "Pickup", "Note for the store", nil][section]
    }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        switch section {
        case 1: return "Usually ready in about \(ordering.leadMinutes) minutes. The store confirms your order and gives you a time.\(ordering.note.map { " \($0)" } ?? "")"
        case 3 where payment != nil:
            let when = payment?.captureOn == "pickup" ? "when you pick it up" : "when \(placeName) accepts your order"
            return (testOrder ? "A test order to your own store, paid with a real card on your own Square account. " : "")
                + "Your card is charged \(when). If they can\u{2019}t take it, nothing is charged."
        case 3: return testOrder
            ? "A test order to your own store: it shows in Orders marked TEST, so you can accept it and see what customers see."
            : OrderCardCheckRules.paymentFooter(requireCard: ordering.requireCard, placeName: placeName)
        default: return nil
        }
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "cell", for: indexPath)
        cell.accessoryView = nil
        cell.selectionStyle = .default
        cell.applyRichSettingsStyle(symbol: nil, tint: Constants.Colors.primary)
        var config = UIListContentConfiguration.subtitleCell()
        switch indexPath.section {
        case 0:
            guard !cart.lines.isEmpty else {
                config.text = "Nothing in your order yet"
                config.textProperties.color = Constants.Colors.secondaryLabel
                cell.selectionStyle = .none
                break
            }
            let line = cart.lines[indexPath.row]
            config.image = richImage("fork.knife", RichStyle.Tint.forKey(line.name))
            config.text = "\(line.qty)\u{00D7} \(line.name)"
            config.secondaryText = [line.price, line.note.map { "\u{201C}\($0)\u{201D}" } ?? "Tap to add a note"].compactMap { $0 }.joined(separator: " \u{00B7} ")
            config.secondaryTextProperties.color = Constants.Colors.secondaryLabel
            let stepper = UIStepper()
            stepper.minimumValue = 0
            stepper.maximumValue = Double(OrderCart.maxQty)
            stepper.value = Double(line.qty)
            stepper.addAction(UIAction { [weak self, weak stepper] _ in
                guard let self, let stepper else { return }
                self.cart.setQuantity(Int(stepper.value), for: line.itemId)
            }, for: .valueChanged)
            cell.accessoryView = stepper
        case 1:
            if indexPath.row == 0 {
                cell.selectionStyle = .none
                whenControl.translatesAutoresizingMaskIntoConstraints = false
                cell.contentView.subviews.forEach { if $0 === whenControl { $0.removeFromSuperview() } }
                cell.contentView.addSubview(whenControl)
                NSLayoutConstraint.activate([
                    whenControl.topAnchor.constraint(equalTo: cell.contentView.topAnchor, constant: 8),
                    whenControl.bottomAnchor.constraint(equalTo: cell.contentView.bottomAnchor, constant: -8),
                    whenControl.leadingAnchor.constraint(equalTo: cell.contentView.layoutMarginsGuide.leadingAnchor),
                    whenControl.trailingAnchor.constraint(equalTo: cell.contentView.layoutMarginsGuide.trailingAnchor)
                ])
                cell.contentConfiguration = nil
                return cell
            }
            config = UIListContentConfiguration.cell()
            config.image = richImage("clock.fill", RichStyle.Tint.blue)
            config.text = "Pick up at"
            cell.accessoryView = timePicker
            timePicker.sizeToFit()
            cell.selectionStyle = .none
        case 2:
            config = UIListContentConfiguration.cell()
            config.image = richImage("text.bubble.fill", RichStyle.Tint.purple)
            config.text = orderNote ?? "Allergies, how you\u{2019}d like it\u{2026}"
            config.textProperties.color = orderNote == nil ? Constants.Colors.secondaryLabel : Constants.Colors.label
        case 3 where payment != nil:
            let t = totals
            switch payRows[indexPath.row] {
            case .tipPicker:
                cell.selectionStyle = .none
                tipControl.translatesAutoresizingMaskIntoConstraints = false
                cell.contentView.subviews.forEach { if $0 === tipControl { $0.removeFromSuperview() } }
                cell.contentView.addSubview(tipControl)
                NSLayoutConstraint.activate([
                    tipControl.topAnchor.constraint(equalTo: cell.contentView.topAnchor, constant: 8),
                    tipControl.bottomAnchor.constraint(equalTo: cell.contentView.bottomAnchor, constant: -8),
                    tipControl.leadingAnchor.constraint(equalTo: cell.contentView.layoutMarginsGuide.leadingAnchor),
                    tipControl.trailingAnchor.constraint(equalTo: cell.contentView.layoutMarginsGuide.trailingAnchor)
                ])
                cell.contentConfiguration = nil
                return cell
            case .subtotal:
                config = UIListContentConfiguration.valueCell(); config.text = "Subtotal"; config.secondaryText = OrderPaymentMath.dollars(t.subtotal)
                config.image = richImage("cart.fill", RichStyle.Tint.teal)
            case .tax:
                config = UIListContentConfiguration.valueCell(); config.text = "Tax"; config.secondaryText = OrderPaymentMath.dollars(t.tax)
                config.image = richImage("percent", RichStyle.Tint.gray)
            case .tip:
                config = UIListContentConfiguration.valueCell(); config.text = "Tip"; config.secondaryText = OrderPaymentMath.dollars(t.tip)
                config.image = richImage("heart.fill", RichStyle.Tint.pink)
            case .total:
                config = UIListContentConfiguration.valueCell()
                config.image = richImage("creditcard.fill", RichStyle.Tint.green)
                config.text = "Total"; config.secondaryText = OrderPaymentMath.dollars(t.total)
                config.textProperties.font = .systemFont(ofSize: 17, weight: .semibold)
                config.secondaryTextProperties.font = .systemFont(ofSize: 17, weight: .semibold)
            }
            cell.selectionStyle = .none
        default:
            config = UIListContentConfiguration.valueCell()
            config.image = richImage("dollarsign.circle.fill", RichStyle.Tint.green)
            config.text = "Estimate"
            let est = cart.estimate
            config.secondaryText = OrderCart.estimateText(total: est.total, partial: est.partial) ?? "\u{2014}"
            cell.selectionStyle = .none
        }
        cell.contentConfiguration = config
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        switch indexPath.section {
        case 0 where !cart.lines.isEmpty:
            let line = cart.lines[indexPath.row]
            AlertPresenter.showTextInput(title: line.name, message: "A note for this item", placeholder: "No onions, extra sauce\u{2026}",
                                         initialText: line.note, confirmTitle: "Save", from: self) { [weak self] text in
                self?.cart.setNote(text, for: line.itemId)
            }
        case 2:
            AlertPresenter.showTextInput(title: "Note for the store", placeholder: "Allergies, how you\u{2019}d like it\u{2026}",
                                         initialText: orderNote, confirmTitle: "Save", from: self) { [weak self] text in
                let clean = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                self?.orderNote = clean.isEmpty ? nil : String(clean.prefix(300))
                self?.render()
            }
        default:
            break
        }
    }
}
