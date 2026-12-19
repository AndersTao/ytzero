import AVKit
import MediaPlayer
import Observation
import SwiftUI
import UIKit

/// Plays a video full screen over the app with this app's own controls
/// (`PlayerControls`): 15 s back and 30 s forward, double tap on the sides,
/// picture in picture, AirPlay, and the lock screen and Control Center
/// showing what plays. Finding a stream, resuming and saving the position are
/// the shared `PlayerModel`'s, as on the Apple TV.
///
/// AVKit's own player screen was used before, but on iPhone and iPad its skip
/// buttons are fixed at 10 s and it does not tell when its controls are up.
@Observable
final class PlayerPresenter: NSObject, AVPictureInPictureControllerDelegate {
    private(set) var isPresenting = false

    private var controller: PlayerController?
    private var model: PlayerModel?
    private var video: Video?
    private var client: APIClient?
    private var onFinished: (() -> Void)?
    private var onClose: ((Video) -> Void)?
    private var attach: Task<Void, Never>?
    private var playback: Task<Void, Never>?
    private var nowPlaying: MPNowPlayingSession?
    /// In picture in picture the player's screen is gone but playback is not.
    private var inPictureInPicture = false
    private var restoring = false

    /// The one playing now, from whichever screen, so another video can take
    /// its place. Held on to while it plays: in picture in picture the list
    /// it was started from may be left for another.
    private static var current: PlayerPresenter?

    /// Closes the video playing now, also in picture in picture.
    static func closeCurrent() {
        guard let current, current.isPresenting else { return }
        current.close(dismissing: true)
    }

    /// Whether a player's screen is still up, maybe on its way out: one that
    /// closed while the app was in the background goes once it is back, and
    /// another cannot be shown over it until then.
    static var isPlayerOnScreen: Bool {
        topViewController() is PlayerController
    }

    /// Plays the video full screen. One in picture in picture gives way to
    /// it, from whichever screen it was started; asked for again, that one
    /// comes back to full screen instead.
    func present(video: Video, client: APIClient, onFinished: @escaping () -> Void, onClose: @escaping (Video) -> Void) {
        // A second tap while the player is on its way up or down.
        guard !Self.isPlayerOnScreen else { return }
        if let playing = Self.current, playing.isPresenting {
            guard playing.inPictureInPicture else { return }
            if playing.video?.id == video.id {
                playing.returnFromPictureInPicture()
                return
            }
            playing.close(dismissing: true)
        }
        guard let presenter = Self.topViewController() else { return }
        let model = PlayerModel()
        let controller = PlayerController()
        controller.modalPresentationStyle = .fullScreen
        controller.onDisappear = { [weak self] in self?.controllerDisappeared() }
        controller.pictureInPictureDelegate = self
        controller.showControls(
            PlayerControls(
                model: model,
                video: video,
                close: { [weak self] in self?.close(dismissing: true) },
                startPictureInPicture: AVPictureInPictureController.isPictureInPictureSupported()
                    ? { [weak controller] in controller?.startPictureInPicture() }
                    : nil
            )
        )

        self.model = model
        self.controller = controller
        self.video = video
        self.client = client
        self.onFinished = onFinished
        self.onClose = onClose
        isPresenting = true
        Self.current = self
        presenter.present(controller, animated: true)

        // The model may swap players (full quality, then the plain relay
        // when that fails), and the picture follows.
        attach = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, let controller = self.controller, let model = self.model else { return }
                if let current = model.player, controller.player !== current {
                    controller.player = current
                    self.publishNowPlaying(for: current, model: model, video: video)
                } else if let item = model.player?.currentItem, item.nowPlayingInfo == nil {
                    // A new item for the same player, after a lapsed ticket.
                    item.nowPlayingInfo = Self.nowPlayingInfo(for: video)
                }
                try? await Task.sleep(for: .milliseconds(250))
            }
        }
        // A copy kept on this device plays from there, with its own position
        // when that is further along than the server knew.
        let localFile = OfflineStore.shared.playableFile(for: video.id)
        let startAt = OfflineStore.shared.resumable(video)
        playback = Task { [weak self] in
            await model.start(video: startAt, client: client, localFile: localFile)
            guard let self, !Task.isCancelled else { return }
            if model.finished {
                self.onFinished?()
                self.close(dismissing: true)
            }
        }
    }

    /// The lock screen and Control Center: title, channel, play and pause,
    /// the same 15 s / 30 s skips as on screen, and dragging the timeline.
    private func publishNowPlaying(for player: AVPlayer, model: PlayerModel, video: Video) {
        player.currentItem?.nowPlayingInfo = Self.nowPlayingInfo(for: video)
        let session = MPNowPlayingSession(players: [player])
        session.automaticallyPublishesNowPlayingInfo = true
        let commands = session.remoteCommandCenter
        commands.playCommand.addTarget { [weak model] _ in
            guard let model, model.isPlaying == false else { return .success }
            model.togglePlay()
            return .success
        }
        commands.pauseCommand.addTarget { [weak model] _ in
            guard let model, model.isPlaying else { return .success }
            model.togglePlay()
            return .success
        }
        commands.togglePlayPauseCommand.addTarget { [weak model] _ in
            model?.togglePlay()
            return .success
        }
        commands.skipForwardCommand.preferredIntervals = [NSNumber(value: PlayerModel.seekForward)]
        commands.skipForwardCommand.addTarget { [weak model] _ in
            model?.seek(by: PlayerModel.seekForward, quietly: true)
            return .success
        }
        commands.skipBackwardCommand.preferredIntervals = [NSNumber(value: PlayerModel.seekBack)]
        commands.skipBackwardCommand.addTarget { [weak model] _ in
            model?.seek(by: -PlayerModel.seekBack, quietly: true)
            return .success
        }
        commands.changePlaybackPositionCommand.addTarget { [weak model] event in
            guard let event = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            model?.seek(to: event.positionTime)
            return .success
        }
        session.becomeActiveIfPossible { _ in }
        nowPlaying = session
    }

    private static func nowPlayingInfo(for video: Video) -> [String: Any] {
        [MPMediaItemPropertyTitle: video.title, MPMediaItemPropertyArtist: video.channelTitle]
    }

    private func controllerDisappeared() {
        // Going into picture in picture takes the screen away, not the video.
        guard !inPictureInPicture, !restoring else { return }
        close(dismissing: false)
    }

    private func close(dismissing: Bool) {
        guard isPresenting else { return }
        isPresenting = false
        if Self.current === self { Self.current = nil }
        inPictureInPicture = false
        restoring = false
        controller?.onDisappear = nil
        attach?.cancel()
        playback?.cancel()
        // Stop it now, while everything watching the player is still there.
        // Paused later — after the lock screen session and picture in picture
        // had let go of it — the rate change reached an observer that was
        // being removed, and on iOS 17 that is an exception: the app crashed
        // on Close.
        model?.player?.pause()
        if let player = model?.player { nowPlaying?.removePlayer(player) }
        if dismissing, let controller, controller.presentingViewController != nil {
            controller.dismiss(animated: true)
        }
        // The home screen hears only once the position is saved: asked
        // sooner, the server answered with the old one.
        if let model, let video, let client {
            let onClose = onClose
            let onFinished = onFinished
            let finishedBefore = model.finished
            Task {
                let watched = await model.stop(video: video, client: client)
                // Closed near the end counts as watched: it leaves the lists too.
                if !finishedBefore, model.finished { onFinished?() }
                // Kept on this device: the position is kept there too, and
                // handed to the server once it can be reached.
                let play = model.localStart.flatMap { start in
                    model.unreportedSeconds >= 1 ? APIClient.OfflinePlay(startedAt: start, seconds: model.unreportedSeconds) : nil
                }
                OfflineStore.shared.played(watched, finished: model.finished, play: play, client: client)
                onClose?(watched)
            }
        }
        controller?.stopPictureInPicture()
        controller?.player = nil
        controller = nil
        model = nil
        nowPlaying = nil
        onFinished = nil
        onClose = nil
    }

    /// Back to full screen without a press on the floating window's own button.
    private func returnFromPictureInPicture() {
        guard let controller, controller.presentingViewController == nil, let presenter = Self.topViewController() else { return }
        restoring = true
        presenter.present(controller, animated: true) { [weak controller] in controller?.stopPictureInPicture() }
    }

    // MARK: AVPictureInPictureControllerDelegate
    //
    // A video that gave way to another still tells when its window has gone,
    // by then while the next one plays: only the one playing now is listened to.

    private func isCurrent(_ pictureInPicture: AVPictureInPictureController) -> Bool {
        controller?.pictureInPicture === pictureInPicture
    }

    func pictureInPictureControllerWillStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        guard isCurrent(pictureInPictureController) else { return }
        inPictureInPicture = true
    }

    func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, failedToStartPictureInPictureWithError error: any Error) {
        guard isCurrent(pictureInPictureController) else { return }
        inPictureInPicture = false
    }

    func pictureInPictureControllerDidStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        guard isCurrent(pictureInPictureController) else { return }
        // As AVKit's own screen did: the video carries on in the corner and
        // the app is usable underneath.
        if let controller, controller.presentingViewController != nil {
            controller.dismiss(animated: true)
        }
    }

    func pictureInPictureControllerDidStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        guard isCurrent(pictureInPictureController) else { return }
        inPictureInPicture = false
        // Closed from the floating window rather than brought back: done.
        if !restoring, controller?.presentingViewController == nil { close(dismissing: false) }
        restoring = false
    }

    func pictureInPictureController(
        _ pictureInPictureController: AVPictureInPictureController,
        restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void
    ) {
        guard isCurrent(pictureInPictureController), let controller, controller.presentingViewController == nil,
              let presenter = Self.topViewController() else {
            completionHandler(true)
            return
        }
        restoring = true
        presenter.present(controller, animated: true) { completionHandler(true) }
    }

    private static func topViewController() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive } ?? UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        var top = scene?.keyWindow?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }
}

/// The picture with the controls over it, telling when its screen goes away
/// (closed, or into picture in picture). Pinching the picture in sends it to
/// picture in picture, as the system's own players do.
final class PlayerController: UIViewController {
    var onDisappear: (() -> Void)?
    weak var pictureInPictureDelegate: AVPictureInPictureControllerDelegate?

    /// How far two fingers must pinch in (to this share of where they
    /// started) before the picture goes to picture in picture.
    static let pinchToPictureInPicture: CGFloat = 0.7

    private let picture = PlayerLayerView.LayerView()
    private(set) var pictureInPicture: AVPictureInPictureController?
    private var controls: UIViewController?
    /// Set once a pinch has started picture in picture, so one pinch starts it once.
    private var pinchStartedPictureInPicture = false

    var player: AVPlayer? {
        get { picture.playerLayer.player }
        set {
            picture.playerLayer.player = newValue
            if newValue != nil, pictureInPicture == nil, AVPictureInPictureController.isPictureInPictureSupported() {
                let pip = AVPictureInPictureController(playerLayer: picture.playerLayer)
                pip?.canStartPictureInPictureAutomaticallyFromInline = true
                pip?.delegate = pictureInPictureDelegate
                pictureInPicture = pip
            }
        }
    }

    func showControls(_ overlay: PlayerControls) {
        let hosting = UIHostingController(rootView: overlay)
        hosting.view.backgroundColor = .clear
        controls = hosting
    }

    func startPictureInPicture() {
        guard let pictureInPicture, pictureInPicture.isPictureInPicturePossible else { return }
        pictureInPicture.startPictureInPicture()
    }

    func stopPictureInPicture() {
        if pictureInPicture?.isPictureInPictureActive == true { pictureInPicture?.stopPictureInPicture() }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        picture.playerLayer.videoGravity = .resizeAspect
        picture.frame = view.bounds
        picture.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(picture)
        if let controls {
            addChild(controls)
            controls.view.frame = view.bounds
            controls.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(controls.view)
            controls.didMove(toParent: self)
        }
        if AVPictureInPictureController.isPictureInPictureSupported() {
            let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched(_:)))
            // Taps and double taps on the controls carry on as before.
            pinch.cancelsTouchesInView = false
            view.addGestureRecognizer(pinch)
        }
    }

    @objc private func pinched(_ pinch: UIPinchGestureRecognizer) {
        switch pinch.state {
        case .began:
            pinchStartedPictureInPicture = false
        case .changed:
            guard !pinchStartedPictureInPicture, pinch.scale <= Self.pinchToPictureInPicture else { return }
            pinchStartedPictureInPicture = true
            startPictureInPicture()
        default:
            break
        }
    }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        onDisappear?()
    }
}
