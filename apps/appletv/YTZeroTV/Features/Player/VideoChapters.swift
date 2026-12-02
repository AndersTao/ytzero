import SwiftUI

/// Which chapter is playing, and where the one before and after begin.
nonisolated enum VideoChapters {
    /// A press of "back" this soon into a chapter goes to the one before, as
    /// a CD player's back button does; later, to the start of this one.
    static let backGrace: Double = 3

    /// In order, one per start, none at or past the end.
    static func cleaned(_ chapters: [APIModels.Chapter], length: Double = 0) -> [APIModels.Chapter] {
        var seen = Set<Double>()
        return chapters
            .filter { $0.start >= 0 && (length <= 0 || $0.start < length) }
            .sorted { $0.start < $1.start }
            .filter { seen.insert($0.start).inserted }
    }

    /// The chapter `position` is in; nil before the first or with none.
    static func index(at position: Double, in chapters: [APIModels.Chapter]) -> Int? {
        chapters.lastIndex { $0.start <= position + 0.5 }
    }

    static func nextStart(from position: Double, in chapters: [APIModels.Chapter]) -> APIModels.Chapter? {
        chapters.first { $0.start > position + 0.5 }
    }

    static func previousStart(from position: Double, in chapters: [APIModels.Chapter]) -> APIModels.Chapter? {
        guard let current = index(at: position, in: chapters) else { return nil }
        if position - chapters[current].start > backGrace { return chapters[current] }
        return current > 0 ? chapters[current - 1] : chapters[current]
    }
}

/// The timeline cut into its chapters, as YouTube draws it: one piece per
/// chapter, the one playing brighter. Drawn on its own under the timeline,
/// so it does not depend on how the system draws a slider.
struct ChapterStrip: View {
    let chapters: [APIModels.Chapter]
    let duration: Double
    let position: Double
    var height: CGFloat = 4

    var body: some View {
        GeometryReader { geometry in
            let current = VideoChapters.index(at: position, in: chapters)
            HStack(spacing: 2) {
                ForEach(Array(chapters.enumerated()), id: \.offset) { offset, chapter in
                    let end = offset + 1 < chapters.count ? chapters[offset + 1].start : duration
                    Capsule()
                        .fill(.white.opacity(offset == current ? 0.9 : 0.35))
                        .frame(width: max(2, geometry.size.width * (end - chapter.start) / duration - 2))
                }
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }
}
