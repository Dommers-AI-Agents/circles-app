import UIKit
import WebKit

/// One YouTube Short, played in YouTube's own IFrame player (the only way
/// YouTube's terms allow; no video passes through our servers). Reels for You
/// (Wes, 2026-12-15).
///
/// The page loads ONCE per view with a real origin (`https://favcircles.com`):
/// a player with no origin is the classic cause of YouTube embed errors
/// (152/153), and `EmbeddedVideoPlayerView` has none, so this doesn't reuse
/// it. Switching clips uses `cueVideoById`, never a reload, so the next clip
/// is ready the moment it's swiped to.
final class YouTubeShortPlayerView: UIView {

    enum State: Equatable {
        case idle, ready, buffering, playing, paused, ended
        case failed(code: Int)
    }

    /// State changes (ready, playing, paused, ended, failed).
    var onStateChange: ((State) -> Void)?
    /// About every 250 ms while playing: (seconds played, duration).
    var onProgress: ((Double, Double) -> Void)?

    /// The reel cell showing this player right now (nil = parked in the pool)
    weak var host: ReelPlayerHost?
    private(set) var state: State = .idle
    private(set) var videoId: String?
    private var isPlayerReady = false
    /// A command issued before the player finished loading, run once it has
    private var pending: [String] = []
    /// True only between `play()` and the next `pause()` or `cue`. A player
    /// that reports buffering or playing while this is false started on its
    /// own (YouTube's page, a pause that didn't stick, WebKit resuming after
    /// the app comes back) and is paused at once, here and in the page (Wes,
    /// 2026-12-17: "sound started playing from the new reels section when I
    /// wasn't even in that area").
    ///
    /// Pausing is the whole lock: YouTube's mute stays the person's own sound
    /// setting. (YouTube sometimes draws its Shorts buttons over a clip; six
    /// alternating launches on 2026-12-17 showed that with this guard and
    /// without it alike, so it is YouTube's doing, not this code's.)
    private(set) var wantsPlayback = false

    private lazy var webView: WKWebView = {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsPictureInPictureMediaPlayback = false
        config.processPool = Self.processPool
        // Weak proxy: WKUserContentController retains its handlers
        config.userContentController.add(WeakScriptHandler(self), name: "reel")
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.isScrollEnabled = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.isUserInteractionEnabled = false   // the reel cell owns every gesture
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()

    private static let processPool = WKProcessPool()
    private static let origin = "https://favcircles.com"

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: topAnchor),
            webView.bottomAnchor.constraint(equalTo: bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: trailingAnchor)
        ])
        webView.loadHTMLString(Self.html, baseURL: URL(string: Self.origin))
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    deinit {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "reel")
    }

    // MARK: - Commands

    /// Loads a clip paused at 0, ready to play instantly.
    func cue(videoId: String) {
        guard Self.isValidId(videoId) else { return }
        guard videoId != self.videoId else { return }
        self.videoId = videoId
        state = .idle
        wantsPlayback = false
        run("cue('\(videoId)')")
    }

    func play() { wantsPlayback = true; run("play()") }
    func pause() { wantsPlayback = false; run("pause()") }
    func mute() { run("mute()") }
    func unmute() { run("unmute()") }
    func seekToStart() { run("restart()") }

    static func isValidId(_ id: String) -> Bool {
        id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil
    }

    private func run(_ js: String) {
        guard isPlayerReady else {
            // Only the last cue matters; play/pause keep their order
            if js.hasPrefix("cue(") { pending.removeAll { $0.hasPrefix("cue(") } }
            pending.append(js)
            return
        }
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    fileprivate func receive(_ body: Any) {
        guard let message = body as? [String: Any], let kind = message["t"] as? String else { return }
        switch kind {
        case "ready":
            isPlayerReady = true
            let queued = pending
            pending.removeAll()
            queued.forEach { webView.evaluateJavaScript($0, completionHandler: nil) }
            setState(.ready)
        case "state":
            // YT.PlayerState: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
            switch message["s"] as? Int {
            case 0: setState(.ended)
            case 1, 3:
                // Nobody asked for this: stop it (the page does the same; this
                // is the second lock)
                guard wantsPlayback else {
                    Logger.debug("🔇 Reels: a clip started on its own (\(videoId ?? "-"), hosted \(host != nil)); stopped")
                    run("silence()")
                    return
                }
                setState(message["s"] as? Int == 1 ? .playing : .buffering)
            case 2: setState(.paused)
            case 5: setState(.ready)
            default: break
            }
        case "progress":
            let time = message["c"] as? Double ?? 0
            let duration = message["d"] as? Double ?? 0
            onProgress?(time, duration)
        case "error":
            setState(.failed(code: message["e"] as? Int ?? -1))
        default:
            break
        }
    }

    private func setState(_ next: State) {
        state = next
        onStateChange?(next)
    }

    /// The IFrame Player API page. On ENDED it loops itself (a Short loops),
    /// still reporting "ended" so the watch session counts a completion.
    private static let html = """
    <!doctype html><html><head>
    <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
    <style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#p{position:absolute;inset:0;width:100%;height:100%}</style>
    </head><body><div id="p"></div>
    <script src="https://www.youtube.com/iframe_api"></script>
    <script>
    var player, ticker;
    // Only play() turns this on. Anything that starts while it is off is
    // stopped: a clip never plays unless the app asked for it.
    var wanted = false;
    function post(m){ try { window.webkit.messageHandlers.reel.postMessage(m); } catch(e){} }
    function onYouTubeIframeAPIReady(){
      player = new YT.Player('p', {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, controls: 0, rel: 0, fs: 0, modestbranding: 1,
                      iv_load_policy: 3, disablekb: 1, autoplay: 0, origin: '\(origin)' },
        events: {
          onReady: function(){ post({t:'ready'}); },
          onStateChange: function(e){
            if (!wanted && (e.data === 1 || e.data === 3)) { silence(); }
            post({t:'state', s:e.data});
            clearInterval(ticker);
            if (e.data === 1) {
              ticker = setInterval(function(){
                post({t:'progress', c:player.getCurrentTime(), d:player.getDuration()});
              }, 250);
            }
            if (e.data === 0 && wanted) { player.seekTo(0, true); player.playVideo(); }
          },
          onError: function(e){ post({t:'error', e:e.data}); }
        }
      });
    }
    function silence(){ wanted = false; try { player.pauseVideo(); } catch(e){} }
    function cue(id){ wanted = false; if (player && player.cueVideoById) player.cueVideoById(id); }
    function play(){ wanted = true; if (player && player.playVideo) player.playVideo(); }
    function pause(){ wanted = false; if (player && player.pauseVideo) player.pauseVideo(); }
    function mute(){ if (player && player.mute) player.mute(); }
    function unmute(){ if (player && player.unMute) player.unMute(); }
    function restart(){ if (player && player.seekTo) player.seekTo(0, true); }
    </script></body></html>
    """
}

/// WKUserContentController holds its handlers strongly; this breaks the cycle.
private final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    private weak var target: YouTubeShortPlayerView?
    init(_ target: YouTubeShortPlayerView) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.receive(message.body)
    }
}
