import Foundation
import SafariServices

/// The native side of the YT Zero Safari extension. Its popup, and the
/// buttons it adds to a YouTube watch page, ask here; the request goes to the
/// server with the session of the profile watching in the app
/// (`SharedStore`), so Safari needs neither a sign-in nor access to the
/// server.
///
/// Messages, each answering `{ error, message? }` on failure, where `error`
/// is "signedOut", "restricted", "invalid" or "failed":
/// - `{ action: "status" }` answers `{ signedIn }`.
/// - `{ action: "save", videoId }` answers `{ ok, already }`.
/// - `{ action: "channel", videoId }` answers `{ ok, channelId, followed }`
///   for the video's channel, which the server looks up.
/// - `{ action: "follow", videoId, followed }` follows or unfollows the
///   video's channel and answers `{ ok, followed }`.
/// - `{ action: "playlists", videoId }` answers `{ ok, playlists: [{ id,
///   name, hasVideo }] }`.
/// - `{ action: "playlistVideo", videoId, playlistId, present }` puts the
///   video in the playlist or takes it out and answers `{ ok, present }`.
/// - `{ action: "createPlaylist", videoId, name }` makes a playlist holding
///   the video and answers `{ ok, playlist }`.
final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey] as? [String: Any]
        let request = Request(message ?? [:])
        let reply = Reply(context: context)
        Task {
            reply.send(await Self.answer(request))
        }
    }

    private static let playlistNameLimit = 150

    private static func answer(_ request: Request) async -> Answer {
        let client = SharedStore.signedInClient()
        if request.action == "status" { return .status(signedIn: client != nil) }
        guard let client else { return .failed("signedOut") }
        guard let videoID = request.videoID, VideoLink.isVideoID(videoID) else { return .failed("invalid") }
        do {
            switch request.action {
            case "save":
                return .saved(already: try await client.saveForLater(videoID))
            case "channel":
                let channel = try await client.channelID(ofVideo: videoID)
                return .channel(id: channel, followed: try await client.follows(channel: channel))
            case "follow":
                guard let followed = request.followed else { return .failed("invalid") }
                // The channel is the one the server finds for the video, never one the page names.
                let channel = try await client.channelID(ofVideo: videoID)
                try await client.setFollows(channel: channel, followed)
                return .followed(followed)
            case "playlists":
                return .playlists(try await client.playlists(containing: videoID))
            case "playlistVideo":
                guard let playlist = request.playlistID, playlist > 0, let present = request.present else { return .failed("invalid") }
                if present {
                    try await client.addToPlaylist(playlist, videoID: videoID)
                } else {
                    try await client.removeFromPlaylist(playlist, videoID: videoID)
                }
                return .present(present)
            case "createPlaylist":
                let name = String((request.name ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(playlistNameLimit))
                guard !name.isEmpty else { return .failed("invalid") }
                let playlist = try await client.createPlaylist(named: name)
                try await client.addToPlaylist(playlist.id, videoID: videoID)
                return .created(id: playlist.id, name: playlist.name)
            default:
                return .failed("invalid")
            }
        } catch APIError.unauthorized {
            return .failed("signedOut")
        } catch APIError.server(status: 403, _) {
            return .failed("restricted")
        } catch {
            return .failed("failed", message: error.localizedDescription)
        }
    }
}

/// What the page sent, read once into plain values.
private struct Request: Sendable {
    let action: String?
    let videoID: String?
    let followed: Bool?
    let playlistID: Int?
    let present: Bool?
    let name: String?

    init(_ message: [String: Any]) {
        action = message["action"] as? String
        videoID = message["videoId"] as? String
        followed = message["followed"] as? Bool
        playlistID = (message["playlistId"] as? NSNumber)?.intValue
        present = message["present"] as? Bool
        name = message["name"] as? String
    }
}

private enum Answer: Sendable {
    case status(signedIn: Bool)
    case saved(already: Bool)
    case channel(id: String, followed: Bool)
    case followed(Bool)
    case playlists([APIModels.PlaylistChoice])
    case present(Bool)
    case created(id: Int, name: String)
    case failed(String, message: String? = nil)

    /// As the extension's scripts read it.
    var message: [String: Any] {
        switch self {
        case .status(let signedIn): ["signedIn": signedIn]
        case .saved(let already): ["ok": true, "already": already]
        case .channel(let id, let followed): ["ok": true, "channelId": id, "followed": followed]
        case .followed(let followed): ["ok": true, "followed": followed]
        case .playlists(let playlists):
            ["ok": true, "playlists": playlists.map { ["id": $0.id, "name": $0.name, "hasVideo": ($0.hasVideo ?? 0) != 0] }]
        case .present(let present): ["ok": true, "present": present]
        case .created(let id, let name): ["ok": true, "playlist": ["id": id, "name": name, "hasVideo": true]]
        case .failed(let error, let message): message.map { ["error": error, "message": $0] } ?? ["error": error]
        }
    }
}

/// Hands the answer back to Safari, from the task that has it.
private final class Reply: @unchecked Sendable {
    private let context: NSExtensionContext

    init(context: NSExtensionContext) {
        self.context = context
    }

    func send(_ answer: Answer) {
        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: answer.message]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}
