import Foundation
import AVKit
import Combine

@MainActor final class PlayerHub: ObservableObject {
    static let shared = PlayerHub()
    @Published var controller: PlayerController?
    @Published var isPresented = false
    var pipActive = false

    func play(_ p: Playable, queue: [Playable] = []) {
        guard ProfileStore.shared.allows(p.categoryKey), !ProfileStore.shared.isTimeUp else { return }
        controller?.stop()
        let list = queue.isEmpty && p.pkind == .live ? Library.shared.siblings(of: p) : queue
        controller = PlayerController(p, queue: list)
        isPresented = true
    }

    /// Closing the screen keeps playing only while picture-in-picture is on.
    func close(force: Bool = false) {
        isPresented = false
        if force || !pipActive {
            controller?.stop()
            controller = nil
        }
    }

    func pipStopped() {
        pipActive = false
        if !isPresented { controller?.stop(); controller = nil }
    }
}

@MainActor final class PlayerController: ObservableObject {
    enum Status: Equatable { case loading, ready, failed(String) }

    let player = AVPlayer()
    @Published private(set) var current: Playable
    @Published private(set) var queue: [Playable]
    @Published private(set) var status: Status = .loading
    @Published var prayerBreak: Prayer?
    @Published var timeUp = false

    private var timeObserver: Any?
    private var statusObservation: NSKeyValueObservation?
    private var lastSave = Date.distantPast
    private var lastTick = Date()
    private var lastPrayerCheck = AppClock.now()

    init(_ p: Playable, queue: [Playable]) {
        current = p
        self.queue = queue
        player.allowsExternalPlayback = true
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 10), queue: .main) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
        start(p)
    }

    func start(_ p: Playable) {
        saveProgress()
        current = p
        status = .loading
        prayerBreak = nil
        guard let url = AppModel.shared.streamURL(for: p) else {
            status = .failed(t("This item can't be played."))
            return
        }
        let item = AVPlayerItem(url: url)
        let title = AVMutableMetadataItem()
        title.identifier = .commonIdentifierTitle
        title.value = (p.title + (p.subtitle.map { " · " + $0 } ?? "")) as NSString
        item.externalMetadata = [title]
        statusObservation = item.observe(\.status, options: [.new]) { [weak self] it, _ in
            let st = it.status
            Task { @MainActor in
                guard let self else { return }
                if st == .failed {
                    self.status = .failed(t("This stream can't be played on iPhone. Ask your provider for an HLS (.m3u8) link."))
                } else if st == .readyToPlay {
                    self.status = .ready
                }
            }
        }
        player.replaceCurrentItem(with: item)
        if p.pkind != .live, let prog = ProfileStore.shared.progress(for: p), prog.position > 15, prog.fraction < 0.95 {
            player.seek(to: CMTime(seconds: prog.position, preferredTimescale: 600))
        }
        player.play()
        if p.pkind == .live { ProfileStore.shared.addRecent(p) }
    }

    private func tick() {
        let now = AppClock.now()
        let dt = min(5, Date().timeIntervalSince(lastTick))
        lastTick = Date()

        if player.timeControlStatus == .playing {
            ProfileStore.shared.addUsage(dt)
            if ProfileStore.shared.isTimeUp {
                player.pause()
                timeUp = true
            }
        }
        if Date().timeIntervalSince(lastSave) > 5 { saveProgress() }

        if PrayerStore.shared.autoPause, prayerBreak == nil,
           let p = PrayerStore.shared.prayerStarted(between: lastPrayerCheck, and: now) {
            player.pause()
            prayerBreak = p
        }
        lastPrayerCheck = now
    }

    private func saveProgress() {
        lastSave = Date()
        guard current.pkind != .live, let item = player.currentItem else { return }
        let pos = item.currentTime().seconds
        let dur = item.duration.seconds
        guard pos.isFinite, dur.isFinite, dur > 0, pos > 0 else { return }
        ProfileStore.shared.saveProgress(current, position: pos, duration: dur)
    }

    var index: Int? { queue.firstIndex { $0.id == current.id } }
    var nextItem: Playable? { index.flatMap { $0 + 1 < queue.count ? queue[$0 + 1] : nil } }
    var previousItem: Playable? { index.flatMap { $0 > 0 ? queue[$0 - 1] : nil } }

    func resumeAfterPrayer() {
        prayerBreak = nil
        player.play()
    }

    func stop() {
        saveProgress()
        ProfileStore.shared.flushUsage()
        player.pause()
        player.replaceCurrentItem(with: nil)
        if let o = timeObserver { player.removeTimeObserver(o); timeObserver = nil }
        statusObservation = nil
    }
}
