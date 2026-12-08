import UIKit
import WebKit

/// The card sheet for an order at a store that takes payment online through
/// its own Square (2026-12-05). Square's own card form (and Apple Pay where
/// the store's domain allows it) runs in this sheet, served by our backend
/// (order.favcircles.com/pay-sheet/<venueId>); the card goes only to Square,
/// and the one-time token comes back here through the "fcPay" message. The
/// order is then placed with that token, which holds the card on the store's
/// account. Kept as a web sheet so the app needs no Square SDK or separate
/// Apple Pay merchant setup.
final class SquarePaySheetViewController: BaseViewController, WKScriptMessageHandler, WKNavigationDelegate {

    override var showsLoadingIndicator: Bool { false }
    override var loadsDataOnViewDidLoad: Bool { false }

    enum Outcome { case token(String), cancelled }

    private let url: URL
    private let onFinish: (Outcome) -> Void
    private var finished = false
    /// What to report once the sheet is fully closed (the order is placed
    /// from there, so its loading alert never races the dismissal)
    private var pendingOutcome: Outcome?
    private var webView: WKWebView!
    private let spinner = UIActivityIndicatorView(style: .medium)

    /// `clientSecret`: Stripe's held payment to confirm, passed in the #fragment
    /// (the page reads it; it's never sent to our server)
    init(venueId: String, totalCents: Int, clientSecret: String? = nil, onFinish: @escaping (Outcome) -> Void) {
        var c = URLComponents(string: "\(ShareLinks.orderBase)/pay-sheet/\(venueId)")!
        c.queryItems = [URLQueryItem(name: "t", value: String(totalCents))]
        if let clientSecret { c.fragment = "cs=\(clientSecret)" }
        self.url = c.url!
        self.onFinish = onFinish
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let config = WKWebViewConfiguration()
        // A weak relay: WKUserContentController retains its handlers
        config.userContentController.add(WeakScriptHandler(self), name: "fcPay")
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.startAnimating()
        view.addSubview(spinner)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
        webView.load(URLRequest(url: url))
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Closed: report the token if there is one, else a cancel (swiped away)
        finish(pendingOutcome ?? .cancelled)
    }

    private func finish(_ outcome: Outcome) {
        guard !finished else { return }
        finished = true
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "fcPay")
        onFinish(outcome)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        // Only our own pay-sheet page, in the main frame, can hand back a token
        // (not a card provider's iframe or anything it navigates to; security review 2026-12-08)
        guard message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.host == URL(string: ShareLinks.orderBase)?.host,
              message.frameInfo.securityOrigin.protocol == "https",
              let body = message.body as? [String: Any] else { return }
        if body["ready"] != nil { spinner.stopAnimating(); return }
        if let token = body["token"] as? String, !token.isEmpty {
            pendingOutcome = .token(token)
            dismiss(animated: true)
        } else if body["cancel"] != nil {
            pendingOutcome = .cancelled
            dismiss(animated: true)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        spinner.stopAnimating()
    }
}

/// Breaks the retain cycle WKUserContentController makes with its handler
private final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(c, didReceive: message)
    }
}
