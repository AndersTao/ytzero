import Foundation

/// Responses from the YT Zero API that are not videos. Kept together because
/// each is a few fields and only exists to be decoded.
nonisolated enum APIModels {
    struct VideoList: Decodable, Sendable {
        let videos: [Video]
    }

    /// `/videos/:id/info`: what the server found out about one video.
    struct VideoInfoResult: Decodable, Sendable {
        let info: VideoInfo?
    }

    struct VideoInfo: Decodable, Sendable {
        let videoId: String
        let title: String
        let channelId: String?
        let channelTitle: String
        let thumbnail: String?
        let duration: String?
        let liveStatus: String?
        let publishedAt: String?
    }

    /// Where the server's copy of a video for a device is.
    enum OfflineCopy: Sendable {
        case preparing(progress: Double?)
        case ready(URL)
    }

    struct Preparing: Decodable, Sendable {
        let progress: Double?
    }

    /// A page of recommendations; `enabled` is false where the profile has them off.
    struct Recommendations: Decodable, Sendable {
        let enabled: Bool
        let videos: [Video]
        let hasMore: Bool

        enum CodingKeys: String, CodingKey {
            case enabled, videos
            case hasMore = "has_more"
        }

        init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            enabled = (try? container.decodeIfPresent(Bool.self, forKey: .enabled)) ?? true
            videos = try container.decodeIfPresent([Video].self, forKey: .videos) ?? []
            hasMore = (try? container.decodeIfPresent(Bool.self, forKey: .hasMore)) ?? false
        }
    }

    struct DeviceCode: Decodable, Sendable {
        let deviceCode: String
        let userCode: String
        let verificationURI: String
        let verificationURIComplete: String?
        let expiresIn: Int
        let interval: Int

        enum CodingKeys: String, CodingKey {
            case deviceCode = "device_code"
            case userCode = "user_code"
            case verificationURI = "verification_uri"
            case verificationURIComplete = "verification_uri_complete"
            case expiresIn = "expires_in"
            case interval
        }
    }

    struct DeviceToken: Decodable, Sendable {
        let accessToken: String
        /// Joined to the session it was paired from ("Add profile").
        let linked: Bool?

        enum CodingKeys: String, CodingKey {
            case accessToken = "access_token"
            case linked
        }
    }

    /// A followed channel, as the Subscriptions screen lists it.
    struct Channel: Decodable, Identifiable, Hashable, Sendable {
        let id: String
        let title: String
        let thumbnail: String?
        let subscriberCount: String?
        let latestVideoAt: String?
        let subscribedAt: String?
        let followed: Int?

        enum CodingKeys: String, CodingKey {
            case id = "channel_id"
            case title, thumbnail, followed
            case subscriberCount = "subscriber_count"
            case latestVideoAt = "latest_video_at"
            case subscribedAt = "subscribed_at"
        }

        var latestVideo: Date? { latestVideoAt.flatMap(Video.parseTimestamp) }
        var subscribed: Date? { subscribedAt.flatMap(Video.parseTimestamp) }

        /// "26.6M" as a number, for sorting by size.
        var subscriberNumber: Double {
            guard let text = subscriberCount?.trimmingCharacters(in: .whitespaces).uppercased(), !text.isEmpty else { return 0 }
            let scale: Double = text.hasSuffix("B") ? 1e9 : text.hasSuffix("M") ? 1e6 : text.hasSuffix("K") ? 1e3 : 1
            return (Double(text.filter { $0.isNumber || $0 == "." }) ?? 0) * scale
        }
    }

    struct ChannelList: Decodable, Sendable {
        let channels: [Channel]
    }

    /// One of the profile's own playlists, as the side menu lists them.
    struct UserPlaylist: Decodable, Identifiable, Hashable, Sendable {
        let id: Int
        let name: String
        let videoCount: Int

        enum CodingKeys: String, CodingKey {
            case id, name
            case videoCount = "video_count"
        }
    }

    /// The parts of a video to skip, by the profile's SponsorBlock settings on the web.
    struct SkipSegments: Decodable, Sendable {
        let enabled: Bool
        let segments: [SkipSegment]
    }

    struct SkipSegment: Decodable, Sendable, Equatable {
        let category: String
        let start: Double
        let end: Double
        let uuid: String
    }

    /// A video's chapters, as YouTube lists them under the description and
    /// the web shows them beside the player.
    struct Chapters: Decodable, Sendable {
        let chapters: [Chapter]
    }

    struct Chapter: Decodable, Sendable, Hashable {
        let title: String
        /// Seconds from the start.
        let start: Double
    }

    struct UserPlaylists: Decodable, Sendable {
        let playlists: [UserPlaylist]
    }

    /// One of the profile's playlists, marked with whether it holds a given
    /// video, as the Safari extension's "Add to playlist" menu lists them.
    struct PlaylistChoice: Decodable, Sendable {
        let id: Int
        let name: String
        let hasVideo: Int?

        enum CodingKeys: String, CodingKey {
            case id, name
            case hasVideo = "has_video"
        }
    }

    struct PlaylistChoices: Decodable, Sendable {
        let playlists: [PlaylistChoice]
    }

    struct AuthStatus: Decodable, Sendable {
        let authenticated: Bool
        /// Whether this session may switch profile by itself. When it may not,
        /// each profile is paired with a session of its own.
        let canSwitch: Bool?
        /// Only the profile in use is shown, as the server's own picker does.
        let hideOtherProfiles: Bool?

        enum CodingKeys: String, CodingKey {
            case authenticated
            case canSwitch = "can_switch"
            case hideOtherProfiles = "hide_other_profiles"
        }
    }

    /// A profile as the server's profile lists describe it.
    struct Profile: Decodable, Sendable, Identifiable {
        let id: Int
        let name: String
        /// A path on the server, or empty without a picture.
        let avatar: String
        let avatarColor: String
        let isChild: Bool
        /// A PIN of the profile's own, only where nothing else signs in.
        let hasPin: Bool?

        enum CodingKeys: String, CodingKey {
            case id, name, avatar
            case avatarColor = "avatar_color"
            case isChild = "is_child"
            case hasPin = "has_pin"
        }
    }

    /// `/auth/device/profiles` and `/profiles`: the profiles to choose from and
    /// which one this session is.
    struct ProfileList: Decodable, Sendable {
        let activeID: Int
        let profiles: [Profile]

        enum CodingKeys: String, CodingKey {
            case activeID = "active_id"
            case profiles
        }
    }

    /// How a profile switch was answered.
    enum SwitchResult: Equatable, Sendable {
        case switched
        /// Leaving a child profile: the child lock PIN, or the profile's own PIN.
        case needsPin
        case wrongPin
        /// Too many wrong PINs: a parent has to unlock the child profile.
        case locked
        /// The server does not know the profile as one paired on this device.
        case notPaired
    }

    struct PlaybackTicket: Decodable, Sendable {
        let ticket: String
        let url: String
        let expiresIn: Double

        enum CodingKeys: String, CodingKey {
            case ticket, url
            case expiresIn = "expires_in"
        }
    }

    struct RefreshResult: Decodable, Sendable {
        let added: Int
    }
}
