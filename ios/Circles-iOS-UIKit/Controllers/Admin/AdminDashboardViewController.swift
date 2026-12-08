import UIKit
import WebKit
import SafariServices

/// The admin dashboard (api.favcircles.com/admin) inside the app, closed only
/// by its own X (Wes, 2026-12-08). It used to open in an SFSafariViewController,
/// where a PDF from the Sales kit replaced the page and its Done button closed
/// the whole dashboard. Here a link that opens in a new window (PDFs, Instagram
/// posts, map links) opens in a Safari sheet on top; closing that sheet comes
/// back to the dashboard where it was.
final class AdminDashboardViewController: BaseViewController, WKNavigationDelegate, WKUIDelegate {

    override var showsLoadingIndicator: Bool { false }
    override var loadsDataOnViewDidLoad: Bool { false }

    private let url: URL
    private var webView: WKWebView!
    private let spinner = UIActivityIndicatorView(style: .medium)

    init(url: URL) {
        self.url = url
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        title = "Admin"
        setupNavigationBar(title: "Admin", largeTitleMode: .never)
        addNavigationBarButton(image: "xmark", position: .left, action: #selector(closeTapped))
        addNavigationBarButton(image: "arrow.clockwise", position: .right, action: #selector(reloadTapped))

        webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.hidesWhenStopped = true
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

    @objc private func closeTapped() {
        dismiss(animated: true)
    }

    @objc private func reloadTapped() {
        webView.reload()
    }

    /// PDFs, posts and other pages the dashboard opens in a new window go in
    /// a Safari sheet over the dashboard, with share and print
    private func openOnTop(_ url: URL) {
        guard let scheme = url.scheme?.lowercased() else { return }
        guard scheme == "http" || scheme == "https" else {
            UIApplication.shared.open(url)
            return
        }
        let safari = SFSafariViewController(url: url)
        safari.preferredControlTintColor = Constants.Colors.primary
        present(safari, animated: true)
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let target = navigationAction.request.url else { return decisionHandler(.allow) }
        let scheme = target.scheme?.lowercased() ?? ""
        // mailto:, tel:, maps and the like go to their apps
        if scheme != "http" && scheme != "https" && scheme != "about" && scheme != "blob" && scheme != "data" {
            UIApplication.shared.open(target)
            return decisionHandler(.cancel)
        }
        // A plain tap on a link to a PDF or another site opens on top, so the
        // dashboard (a one-page app) never loses its place
        if navigationAction.navigationType == .linkActivated,
           navigationAction.targetFrame?.isMainFrame == true,
           target.host != url.host || target.pathExtension.lowercased() == "pdf" {
            openOnTop(target)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        spinner.stopAnimating()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        spinner.stopAnimating()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        spinner.stopAnimating()
        showError(error)
    }

    // MARK: WKUIDelegate

    /// target="_blank" links and window.open()
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let target = navigationAction.request.url { openOnTop(target) }
        return nil
    }

    /// The page's alert() (error messages)
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        AlertPresenter.showAlert(title: nil, message: message,
                                 actions: [(title: "OK", style: .default, handler: completionHandler)], from: self)
    }

    /// The page's confirm() (for example "Post the next approved card now?")
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        AlertPresenter.showConfirmation(title: message, message: "", confirmTitle: "OK", from: self,
                                        onConfirm: { completionHandler(true) }, onCancel: { completionHandler(false) })
    }
}
