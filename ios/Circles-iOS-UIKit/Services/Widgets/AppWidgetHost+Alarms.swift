import Foundation
import UIKit
import FavWidgetsCore

/// Wake Up's real alarms (contract 0.60.0): AlarmKit on iOS 26+, nothing
/// before (the widget explains it needs a newer iOS).
extension AppWidgetHost {
    func alarmPermission() async -> WidgetAlarmPermission {
        guard #available(iOS 26.0, *) else { return .unavailable }
        return WakeAlarmScheduler.permission
    }

    func requestAlarmPermission() async -> Bool {
        guard #available(iOS 26.0, *) else { return false }
        return await WakeAlarmScheduler.requestPermission()
    }

    func syncAlarms(_ alarms: [WidgetAlarmSpec]) async throws {
        guard #available(iOS 26.0, *) else { return }
        try await WakeAlarmScheduler.sync(alarms)
    }

    // MARK: Apple Music (contract 0.77.0; Wes, 2026-12-18)

    /// Alarms that play Apple Music need the alarms themselves (iOS 26+)
    var canPickAppleMusic: Bool {
        if #available(iOS 26.0, *) { return true }
        return false
    }

    func pickAppleMusic() async -> AppleMusicChoice? {
        await withCheckedContinuation { continuation in
            DispatchQueue.main.async { [weak self] in
                guard let presenter = self?.presentingViewController else { return continuation.resume(returning: nil) }
                let picker = AppleMusicPickerViewController()
                picker.onFinish = { continuation.resume(returning: $0) }
                let navigation = UINavigationController(rootViewController: picker)
                navigation.modalPresentationStyle = .pageSheet
                presenter.present(navigation, animated: true)
            }
        }
    }
}
