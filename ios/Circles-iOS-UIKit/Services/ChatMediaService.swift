import AVFoundation
import UIKit

/// Sends photos and videos in chat (Wes, 2026-12-08). Costs stay low by
/// doing the work on the phone: a photo is shrunk to 1600 px JPEG (plus a
/// 480 px thumbnail for the bubble), a video is exported at medium quality
/// with location metadata stripped, and both go straight to storage through
/// the signed URLs the server hands out. The server measures what landed,
/// counts it against the month's allowance and puts the URLs on the message.
final class ChatMediaService {

    static let shared = ChatMediaService()
    private let api = APIService.shared

    private struct Envelope<T: Decodable>: Decodable { let data: T }

    private struct UploadStart: Decodable {
        let attachmentId: String
        let uploadUrls: [String: String]
    }

    enum MediaError: LocalizedError {
        case unreadablePhoto, unreadableVideo, uploadFailed
        var errorDescription: String? {
            switch self {
            case .unreadablePhoto: return "That photo couldn't be read."
            case .unreadableVideo: return "That video couldn't be read."
            case .uploadFailed: return "The upload didn't finish. Check your connection and try again."
            }
        }
    }

    // MARK: - Allowance

    func allowance() async throws -> ChatMediaAllowance {
        try await withCheckedThrowingContinuation { cont in
            _ = api.request(endpoint: "messages/media/allowance", method: .get, requiresAuth: true) { (r: Result<Envelope<ChatMediaAllowance>, APIError>) in
                cont.resume(with: r.map(\.data).mapError { $0 as Error })
            }
        }
    }

    // MARK: - Sending

    func sendPhoto(_ image: UIImage, caption: String?, conversationId: String) async throws -> Message {
        guard let photo = Self.jpeg(image, maxSide: ChatMediaPlan.photoMaxSide, quality: ChatMediaPlan.photoQuality),
              let thumb = Self.jpeg(image, maxSide: ChatMediaPlan.thumbMaxSide, quality: ChatMediaPlan.thumbQuality) else {
            throw MediaError.unreadablePhoto
        }
        let size = ChatMediaPlan.fittedSize(image.size, maxSide: ChatMediaPlan.photoMaxSide)
        let start = try await startUpload(conversationId: conversationId,
                                          body: ["kind": "photo", "width": Int(size.width), "height": Int(size.height)])
        try await upload(["photo": (photo, "image/jpeg"), "thumb": (thumb, "image/jpeg")], to: start.uploadUrls)
        return try await send(attachmentId: start.attachmentId, caption: caption, conversationId: conversationId)
    }

    /// `videoURL`: a clip already trimmed to the allowed length
    func sendVideo(at videoURL: URL, caption: String?, conversationId: String) async throws -> Message {
        let exported = try await Self.exportForChat(videoURL)
        defer { try? FileManager.default.removeItem(at: exported.url) }
        guard let video = try? Data(contentsOf: exported.url),
              let poster = Self.jpeg(exported.poster, maxSide: 1280, quality: 0.7),
              let thumb = Self.jpeg(exported.poster, maxSide: ChatMediaPlan.thumbMaxSide, quality: ChatMediaPlan.thumbQuality) else {
            throw MediaError.unreadableVideo
        }
        let size = ChatMediaPlan.fittedSize(exported.poster.size, maxSide: 1280)
        let start = try await startUpload(conversationId: conversationId,
                                          body: ["kind": "video", "durationSec": exported.seconds,
                                                 "width": Int(size.width), "height": Int(size.height)])
        try await upload(["video": (video, "video/mp4"), "poster": (poster, "image/jpeg"), "thumb": (thumb, "image/jpeg")],
                         to: start.uploadUrls)
        return try await send(attachmentId: start.attachmentId, caption: caption, conversationId: conversationId)
    }

    private func startUpload(conversationId: String, body: [String: Any]) async throws -> UploadStart {
        try await withCheckedThrowingContinuation { cont in
            _ = api.request(endpoint: "messages/conversations/\(conversationId)/media", method: .post, body: body,
                            requiresAuth: true) { (r: Result<Envelope<UploadStart>, APIError>) in
                cont.resume(with: r.map(\.data).mapError { $0 as Error })
            }
        }
    }

    /// One PUT per slot; the Content-Type must match what the URL was signed for
    private func upload(_ files: [String: (Data, String)], to urls: [String: String]) async throws {
        try await withThrowingTaskGroup(of: Void.self) { group in
            for (slot, (data, contentType)) in files {
                guard let string = urls[slot], let url = URL(string: string) else { continue }
                group.addTask {
                    var request = URLRequest(url: url)
                    request.httpMethod = "PUT"
                    request.setValue(contentType, forHTTPHeaderField: "Content-Type")
                    request.timeoutInterval = 120
                    let (_, response) = try await URLSession.shared.upload(for: request, from: data)
                    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw MediaError.uploadFailed }
                }
            }
            try await group.waitForAll()
        }
    }

    /// The message itself; a retry with the same attachment is never sent or charged twice
    private func send(attachmentId: String, caption: String?, conversationId: String) async throws -> Message {
        let text = caption?.trimmingCharacters(in: .whitespacesAndNewlines)
        return try await withCheckedThrowingContinuation { cont in
            // Through the manager, so the chat and the conversation list show it at once
            MessagingManager.shared.sendMessage(conversationId: conversationId, type: .image,
                                                content: (text?.isEmpty ?? true) ? nil : text,
                                                metadata: ["attachmentId": attachmentId]) { result in
                cont.resume(with: result)
            }
        }
    }

    // MARK: - Preparing files

    /// Redrawn, so the camera's location and other metadata never leave the phone
    static func jpeg(_ image: UIImage, maxSide: CGFloat, quality: CGFloat) -> Data? {
        let size = ChatMediaPlan.fittedSize(image.size, maxSide: maxSide)
        guard size.width > 0 else { return nil }
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        format.opaque = true
        let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        return resized.jpegData(compressionQuality: quality)
    }

    /// Medium quality MP4 (about 1–2 MB for 15 s), location stripped, with a poster frame
    static func exportForChat(_ url: URL) async throws -> (url: URL, seconds: Double, poster: UIImage) {
        let asset = AVURLAsset(url: url)
        let seconds = CMTimeGetSeconds(try await asset.load(.duration))
        guard seconds.isFinite, seconds > 0,
              let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetMediumQuality) else {
            throw MediaError.unreadableVideo
        }
        let out = FileManager.default.temporaryDirectory.appendingPathComponent("chat-\(UUID().uuidString).mp4")
        session.outputURL = out
        session.outputFileType = .mp4
        session.shouldOptimizeForNetworkUse = true
        session.metadataItemFilter = .forSharing()
        await session.export()
        guard session.status == .completed else { throw session.error ?? MediaError.unreadableVideo }

        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: out))
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 1280, height: 1280)
        let frame = try await generator.image(at: CMTime(seconds: min(0.5, seconds / 2), preferredTimescale: 600)).image
        return (out, (seconds * 10).rounded() / 10, UIImage(cgImage: frame))
    }

    /// The server's refusal code ("chat_video_premium", "chat_media_limit", …)
    static func errorCode(_ error: Error) -> String? {
        guard case let APIError.httpError(_, data)? = error as? APIError, let data,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return json["code"] as? String
    }

    static func upgradeRequired(_ error: Error) -> Bool {
        guard case let APIError.httpError(_, data)? = error as? APIError, let data,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        // The server spreads a refusal's details onto the body
        return json["upgradeRequired"] as? Bool == true
    }
}
