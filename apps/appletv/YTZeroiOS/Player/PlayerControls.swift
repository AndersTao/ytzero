import AVKit
import SwiftUI
import UIKit

/// The controls over the picture: close, picture in picture and AirPlay at
/// the top, 15 s back / play / 30 s forward in the middle, title, timeline and
/// speed at the bottom. A tap shows or hides them. A video with chapters
/// names the one playing under the title, marks them under the timeline, and
/// lists them in a sheet behind a button beside the speed.
///
/// A video starts with a spinner and then the picture: the controls stay
/// away until a tap asks for them or the video is paused, so the start does
/// not show play turning into pause while the bars fill in.
///
/// With the controls away, a double tap on either side of the picture skips
/// 15 s back or forward, as in other video apps. On an iPhone that is only
/// when it is held sideways; standing up, the sides are too narrow to aim for.
struct PlayerControls: View {
    let model: PlayerModel
    let video: Video
    let close: () -> Void
    let startPictureInPicture: (() -> Void)?

    static let doubleTapSkip: Double = 15

    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @State private var scrubbing: Double?
    /// The last double tap's side and a counter, so repeated taps restart the mark.
    @State private var skipMark: (forward: Bool, id: Int)?

    /// Set by the first tap, or when the video is paused; until then the
    /// controls stay away while it plays.
    @State private var revealed = false
    /// The chapter list is open: the controls stay while it is.
    @State private var showingChapters = false

    private var showsControls: Bool {
        model.phase != .playing || (revealed && model.showsOverlay) || showingChapters
    }

    private var sideZonesActive: Bool {
        guard !showsControls, model.player != nil else { return false }
        return UIDevice.current.userInterfaceIdiom == .pad || verticalSizeClass == .compact
    }

    var body: some View {
        ZStack {
            tapSurface
            if let skipMark {
                SkipMark(forward: skipMark.forward)
                    .id(skipMark.id)
                    .frame(maxWidth: .infinity, alignment: skipMark.forward ? .trailing : .leading)
                    .allowsHitTesting(false)
            }
            if showsControls {
                controls
                    .transition(.opacity)
            }
            if let notice = model.skipNotice {
                Text(notice)
                    .font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(.black.opacity(0.65), in: .capsule)
                    .padding(.top, 56)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .allowsHitTesting(false)
                    .transition(.opacity)
            }
            status
        }
        .animation(.easeOut(duration: 0.2), value: showsControls)
        .animation(.easeOut(duration: 0.2), value: model.skipNotice)
        .foregroundStyle(.white)
        .sheet(isPresented: $showingChapters) {
            ChapterList(chapters: model.chapters, current: model.currentChapter) { chapter in
                showingChapters = false
                model.play(chapter: chapter)
            }
            .presentationDetents([.medium, .large])
        }
        .onChange(of: model.isPlaying) { wasPlaying, isPlaying in
            // Paused, from here or elsewhere (headphones out, the lock screen):
            // the controls come up as before.
            if wasPlaying, !isPlaying, model.phase == .playing { revealed = true }
        }
    }

    /// A tap on the picture. The first one brings the controls up; after that
    /// a tap shows or hides them.
    private func tapped() {
        if revealed {
            model.toggleOverlay()
        } else {
            revealed = true
            model.showOverlayBriefly()
        }
    }

    // MARK: Taps

    /// Three bands across the picture. The outer two take a double tap while
    /// the controls are away; a single tap anywhere shows or hides them.
    private var tapSurface: some View {
        GeometryReader { geometry in
            let side = geometry.size.width * 0.35
            HStack(spacing: 0) {
                zone(forward: false).frame(width: side)
                Color.clear
                    .contentShape(.rect)
                    .onTapGesture { tapped() }
                zone(forward: true).frame(width: side)
            }
        }
        .ignoresSafeArea()
    }

    @ViewBuilder
    private func zone(forward: Bool) -> some View {
        let area = Color.clear.contentShape(.rect)
        if sideZonesActive {
            area
                .onTapGesture(count: 2) { skip(forward: forward) }
                .onTapGesture { tapped() }
                .accessibilityHidden(true)
        } else {
            area.onTapGesture { tapped() }
        }
    }

    private func skip(forward: Bool) {
        model.seek(by: forward ? Self.doubleTapSkip : -Self.doubleTapSkip, quietly: true)
        skipMark = (forward, (skipMark?.id ?? 0) + 1)
        let id = skipMark?.id
        Task {
            try? await Task.sleep(for: .seconds(0.8))
            if skipMark?.id == id { skipMark = nil }
        }
    }

    // MARK: Controls

    private var controls: some View {
        ZStack {
            LinearGradient(colors: [.black.opacity(0.55), .clear, .clear, .black.opacity(0.7)], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
                .allowsHitTesting(false)
            VStack(spacing: 0) {
                topBar
                Spacer()
                if model.phase == .playing { centreButtons }
                Spacer()
                if model.phase == .playing { bottomBar }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
        }
    }

    private var topBar: some View {
        HStack(spacing: 22) {
            Button(action: close) {
                Image(systemName: "xmark")
                    .font(.title3.weight(.semibold))
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel(Text("Close"))
            if let startPictureInPicture {
                Button(action: startPictureInPicture) {
                    Image(systemName: "pip.enter")
                        .font(.title3)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel(Text("Picture in picture"))
            }
            AirPlayButton(isPlayingExternally: model.player?.isExternalPlaybackActive == true)
                .frame(width: 44, height: 44)
            Spacer()
        }
    }

    private var centreButtons: some View {
        HStack(spacing: 56) {
            Button { model.seek(by: -PlayerModel.seekBack) } label: {
                Image(systemName: "gobackward.15").font(.system(size: 34))
            }
            .accessibilityLabel(Text("Back 15 seconds"))
            Button { model.togglePlay() } label: {
                Image(systemName: model.isPlaying ? "pause.fill" : "play.fill")
                    .font(.system(size: 50))
                    .frame(width: 64, height: 64)
            }
            .accessibilityLabel(model.isPlaying ? Text("Pause") : Text("Play"))
            Button { model.seek(by: PlayerModel.seekForward) } label: {
                Image(systemName: "goforward.30").font(.system(size: 34))
            }
            .accessibilityLabel(Text("Forward 30 seconds"))
        }
        .buttonStyle(.plain)
    }

    private var bottomBar: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(video.title)
                        .font(.headline)
                        .lineLimit(1)
                    Text(verbatim: model.currentChapter?.title ?? video.channelTitle)
                        .font(.subheadline)
                        .foregroundStyle(.white.opacity(0.7))
                        .lineLimit(1)
                }
                Spacer()
                if !model.chapters.isEmpty { chapterButton }
                speedMenu
            }
            // The timeline keeps its place before the length is known, so
            // the buttons above do not move when it comes.
            Slider(
                value: Binding(
                    get: { scrubbing ?? model.position },
                    set: { scrubbing = $0; model.keepOverlay() }
                ),
                in: 0...max(model.duration, 1)
            ) { editing in
                if !editing, let target = scrubbing {
                    model.seek(to: target)
                    scrubbing = nil
                }
            }
            .tint(.white)
            .disabled(model.duration <= 0)
            if model.chapters.count > 1, model.duration > 0 {
                ChapterStrip(chapters: model.chapters, duration: model.duration, position: scrubbing ?? model.position, height: 3)
            }
            HStack {
                Text(verbatim: PlaybackTime.text(scrubbing ?? model.position))
                Spacer()
                Text(verbatim: "−" + PlaybackTime.text(max(0, model.duration - (scrubbing ?? model.position))))
            }
            .font(.caption.monospacedDigit())
            .foregroundStyle(.white.opacity(0.75))
            .opacity(model.duration > 0 ? 1 : 0)
        }
    }

    private var speedMenu: some View {
        Menu {
            ForEach([0.75, 1, 1.25, 1.5, 1.75, 2] as [Float], id: \.self) { rate in
                Button {
                    model.setSpeed(rate)
                } label: {
                    if rate == model.speed {
                        Label(Self.speedText(rate), systemImage: "checkmark")
                    } else {
                        Text(verbatim: Self.speedText(rate))
                    }
                }
            }
        } label: {
            Text(verbatim: Self.speedText(model.speed))
                .font(.subheadline.weight(.semibold).monospacedDigit())
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(.white.opacity(0.18), in: .capsule)
        }
        .accessibilityLabel(Text("Playback speed"))
        .simultaneousGesture(TapGesture().onEnded { model.keepOverlay() })
    }

    /// Opens the list of chapters.
    private var chapterButton: some View {
        Button { showingChapters = true } label: {
            Image(systemName: "list.bullet")
                .font(.subheadline.weight(.semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(.white.opacity(0.18), in: .capsule)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text("Chapters"))
    }

    private static func speedText(_ rate: Float) -> String {
        rate == rate.rounded() ? "\(Int(rate))×" : "\(rate.formatted(.number.precision(.fractionLength(0...2))))×"
    }

    // MARK: Status

    @ViewBuilder
    private var status: some View {
        switch model.phase {
        case .preparing:
            // Below the top bar's buttons, not under them.
            ProgressView()
                .controlSize(.large)
                .tint(.white)
                .accessibilityLabel(Text("Preparing video…"))
                .allowsHitTesting(false)
        case .failed(let message):
            VStack(spacing: 10) {
                Text("The video could not be played.")
                    .font(.headline)
                Text(message)
                    .font(.footnote)
                    .foregroundStyle(.white.opacity(0.7))
                    .multilineTextAlignment(.center)
            }
            .padding(32)
            .allowsHitTesting(false)
        case .playing:
            if model.isBuffering, !showsControls {
                ProgressView()
                    .controlSize(.large)
                    .tint(.white)
                    .allowsHitTesting(false)
            }
        }
    }
}

/// Every chapter with where it starts, the one playing marked; a tap plays
/// from there. Opens at the one playing.
private struct ChapterList: View {
    let chapters: [APIModels.Chapter]
    let current: APIModels.Chapter?
    let choose: (APIModels.Chapter) -> Void

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List(chapters, id: \.self) { chapter in
                    Button { choose(chapter) } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text(verbatim: PlaybackTime.text(chapter.start))
                                .font(.subheadline.monospacedDigit())
                                .foregroundStyle(Color.secondary)
                                .frame(minWidth: 44, alignment: .leading)
                            Text(verbatim: chapter.title)
                                .fontWeight(chapter == current ? .semibold : .regular)
                            Spacer(minLength: 0)
                            if chapter == current {
                                Image(systemName: "speaker.wave.2.fill")
                                    .font(.caption)
                                    .foregroundStyle(.tint)
                                    .accessibilityHidden(true)
                            }
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text(verbatim: PlaybackTime.text(chapter.start) + "  " + chapter.title))
                    .accessibilityAddTraits(chapter == current ? .isSelected : [])
                }
                .onAppear { if let current { proxy.scrollTo(current, anchor: .center) } }
            }
            .navigationTitle(Text("Chapters"))
            .navigationBarTitleDisplayMode(.inline)
        }
        // Not the player's white: the sheet has its own background.
        .foregroundStyle(Color.primary)
    }
}

/// "−15 s" or "+15 s" on the side that was double tapped.
private struct SkipMark: View {
    let forward: Bool
    @State private var shown = false

    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: forward ? "goforward.15" : "gobackward.15")
                .font(.system(size: 30, weight: .semibold))
            Text(verbatim: forward ? "+15 s" : "−15 s")
                .font(.footnote.weight(.semibold).monospacedDigit())
        }
        .foregroundStyle(.white)
        .frame(width: 120, height: 120)
        .background(.black.opacity(0.35), in: .circle)
        .padding(.horizontal, 48)
        .opacity(shown ? 1 : 0)
        .scaleEffect(shown ? 1 : 0.8)
        .onAppear { withAnimation(.easeOut(duration: 0.15)) { shown = true } }
    }
}

/// AVKit's AirPlay picker, blue while the video plays over AirPlay.
private struct AirPlayButton: View {
    /// The picture itself is on another screen.
    let isPlayingExternally: Bool
    @State private var soundOverAirPlay = Self.routeIsAirPlay

    var body: some View {
        RoutePicker(isActive: isPlayingExternally || soundOverAirPlay)
            .onReceive(
                NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification).receive(on: DispatchQueue.main)
            ) { _ in
                soundOverAirPlay = Self.routeIsAirPlay
            }
    }

    private static var routeIsAirPlay: Bool {
        AVAudioSession.sharedInstance().currentRoute.outputs.contains { $0.portType == .airPlay }
    }
}

/// The picker button itself lists the receivers and switches to one. It calls
/// itself active for any sound that leaves the device, AirPods and other
/// Bluetooth headphones included, so its active colour is only set apart from
/// the plain one when this app says so.
private struct RoutePicker: UIViewRepresentable {
    let isActive: Bool

    func makeUIView(context: Context) -> AVRoutePickerView {
        let view = AVRoutePickerView()
        view.tintColor = .white
        view.prioritizesVideoDevices = true
        return view
    }

    func updateUIView(_ view: AVRoutePickerView, context: Context) {
        view.activeTintColor = isActive ? .systemBlue : .white
    }
}
