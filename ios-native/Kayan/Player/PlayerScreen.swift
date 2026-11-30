import SwiftUI
import AVKit

/// AVKit's own controller gives touch controls, scrubbing, picture-in-picture and AirPlay.
struct SystemPlayerView: UIViewControllerRepresentable {
    let player: AVPlayer

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = player
        vc.allowsPictureInPicturePlayback = true
        vc.canStartPictureInPictureAutomaticallyFromInline = true
        vc.entersFullScreenWhenPlaybackBegins = false
        vc.exitsFullScreenWhenPlaybackEnds = false
        vc.updatesNowPlayingInfoCenter = true
        vc.videoGravity = .resizeAspect
        vc.view.backgroundColor = .black
        vc.delegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: AVPlayerViewController, context: Context) {
        if vc.player !== player { vc.player = player }
    }

    final class Coordinator: NSObject, AVPlayerViewControllerDelegate {
        func playerViewControllerWillStartPictureInPicture(_ vc: AVPlayerViewController) {
            Task { @MainActor in PlayerHub.shared.pipActive = true }
        }
        func playerViewControllerDidStopPictureInPicture(_ vc: AVPlayerViewController) {
            Task { @MainActor in PlayerHub.shared.pipStopped() }
        }
        func playerViewControllerShouldAutomaticallyDismissAtPictureInPictureStart(_ vc: AVPlayerViewController) -> Bool { false }
        func playerViewController(_ vc: AVPlayerViewController,
                                  restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completion: @escaping (Bool) -> Void) {
            Task { @MainActor in
                PlayerHub.shared.isPresented = true
                completion(true)
            }
        }
    }
}

struct RoutePicker: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let v = AVRoutePickerView()
        v.tintColor = .white
        v.activeTintColor = UIColor(Theme.accent)
        v.prioritizesVideoDevices = true
        return v
    }
    func updateUIView(_ uiView: AVRoutePickerView, context: Context) {}
}

struct PlayerScreen: View {
    @EnvironmentObject var hub: PlayerHub
    var body: some View {
        if let c = hub.controller {
            PlayerContent(c: c)
        } else {
            Color.black.ignoresSafeArea().onAppear { hub.isPresented = false }
        }
    }
}

struct PlayerContent: View {
    @ObservedObject var c: PlayerController
    @EnvironmentObject var hub: PlayerHub
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var prayer: PrayerStore

    var body: some View {
        GeometryReader { geo in
            let landscape = geo.size.width > geo.size.height
            ZStack {
                Color.black.ignoresSafeArea()
                if landscape {
                    SystemPlayerView(player: c.player).ignoresSafeArea()
                    VStack {
                        HStack {
                            closeButton
                            Spacer()
                        }
                        Spacer()
                    }
                    .padding(.top, 54)
                    .padding(.horizontal, 8)
                } else {
                    VStack(spacing: 0) {
                        topBar
                        SystemPlayerView(player: c.player)
                            .aspectRatio(16 / 9, contentMode: .fit)
                        PlayerInfoPanel(c: c)
                    }
                }
                overlays
            }
        }
        .statusBarHidden(false)
    }

    private var closeButton: some View {
        Button { hub.close() } label: {
            Image(systemName: "chevron.down")
                .font(.headline.weight(.bold))
                .frame(width: 44, height: 44)
                .background(.ultraThinMaterial, in: Circle())
        }
        .accessibilityLabel(t("Close player"))
    }

    private var topBar: some View {
        HStack(spacing: 12) {
            closeButton
            VStack(alignment: .leading, spacing: 2) {
                Text(c.current.title).font(.headline).lineLimit(1)
                if let s = c.current.subtitle { Text(s).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
            }
            Spacer()
            RoutePicker().frame(width: 44, height: 44).accessibilityLabel(t("AirPlay"))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
    }

    @ViewBuilder private var overlays: some View {
        if let p = c.prayerBreak {
            PrayerBreakView(prayer: p, onResume: { c.resumeAfterPrayer() }, onClose: { hub.close() })
        } else if c.timeUp {
            TimeUpOverlay(onClose: { hub.close() })
        } else if case .failed(let msg) = c.status {
            VStack(spacing: 14) {
                Image(systemName: "exclamationmark.triangle.fill").font(.largeTitle).foregroundStyle(Theme.gold)
                Text(msg).multilineTextAlignment(.center)
                HStack {
                    if let n = c.nextItem {
                        Button(t("Next channel")) { c.start(n) }.buttonStyle(.bordered)
                    }
                    Button(t("Close")) { hub.close() }.buttonStyle(.borderedProminent)
                }
            }
            .padding(24)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 20))
            .padding(32)
        } else if c.status == .loading {
            ProgressView().controlSize(.large).allowsHitTesting(false)
        }
    }
}

struct PlayerInfoPanel: View {
    @ObservedObject var c: PlayerController
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var prayer: PrayerStore

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 8) {
                    if c.current.pkind == .live {
                        Label(t("LIVE"), systemImage: "dot.radiowaves.left.and.right")
                            .font(.caption.bold()).padding(.horizontal, 10).padding(.vertical, 5)
                            .background(Color.red.opacity(0.85), in: Capsule())
                    }
                    if let r = profiles.remainingSeconds {
                        Label(tf("%@ left today", Fmt.minutes(r)), systemImage: "hourglass")
                            .font(.caption.bold()).padding(.horizontal, 10).padding(.vertical, 5)
                            .background(Theme.card, in: Capsule())
                    }
                }
                PrayerChip()
                actions
                if c.current.pkind == .live, c.queue.count > 1 {
                    Text(t("More channels")).font(.headline)
                    LazyVStack(spacing: 8) {
                        ForEach(c.queue.prefix(200)) { p in
                            Button { c.start(p) } label: {
                                HStack(spacing: 12) {
                                    ArtworkView(url: p.artwork, title: p.title).frame(width: 64, height: 40)
                                    Text(p.title).lineLimit(1)
                                    Spacer()
                                    if p.id == c.current.id { Image(systemName: "speaker.wave.2.fill").foregroundStyle(Theme.accent) }
                                }
                                .padding(8)
                                .background(p.id == c.current.id ? Theme.accent.opacity(0.18) : Theme.card, in: RoundedRectangle(cornerRadius: 12))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                } else if c.current.pkind == .episode, let n = c.nextItem {
                    Button { c.start(n) } label: {
                        Label(tf("Next: %@", n.subtitle ?? n.title), systemImage: "forward.end.fill").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                }
            }
            .padding(16)
        }
    }

    private var actions: some View {
        HStack(spacing: 10) {
            if c.current.pkind == .live {
                Button { if let p = c.previousItem { c.start(p) } } label: {
                    Label(t("Previous"), systemImage: "chevron.backward")
                }
                .disabled(c.previousItem == nil)
                Button { if let n = c.nextItem { c.start(n) } } label: {
                    Label(t("Next"), systemImage: "chevron.forward")
                }
                .disabled(c.nextItem == nil)
            }
            Button { profiles.toggleFavorite(c.current) } label: {
                Label(profiles.isFavorite(c.current) ? t("Saved") : t("Favorite"),
                      systemImage: profiles.isFavorite(c.current) ? "star.fill" : "star")
            }
        }
        .buttonStyle(.bordered)
        .labelStyle(.titleAndIcon)
        .font(.subheadline)
    }
}

/// Small "next prayer" reminder shown under the video.
struct PrayerChip: View {
    @EnvironmentObject var prayer: PrayerStore
    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { _ in
            let now = AppClock.now()
            let next = prayer.next(after: now)
            let left = next.time.timeIntervalSince(now)
            HStack(spacing: 10) {
                Image(systemName: next.prayer.icon).foregroundStyle(Theme.gold)
                Text(tf("%@ in %@", next.prayer.title, Fmt.minutes(left)))
                Spacer()
                if prayer.autoPause {
                    Label(t("Auto-pause on"), systemImage: "pause.circle").font(.caption).foregroundStyle(.secondary)
                }
            }
            .font(.subheadline.weight(.semibold))
            .padding(12)
            .background(Theme.gold.opacity(left < 600 ? 0.25 : 0.1), in: RoundedRectangle(cornerRadius: 14))
        }
    }
}

struct PrayerBreakView: View {
    let prayer: Prayer
    var onResume: () -> Void
    var onClose: () -> Void
    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "moon.stars.fill").font(.system(size: 44)).foregroundStyle(Theme.gold)
            Text(tf("Time for %@ prayer", prayer.title)).font(.title2.bold()).multilineTextAlignment(.center)
            Text(t("Your video is paused. It will wait for you right here.")).foregroundStyle(.secondary).multilineTextAlignment(.center)
            HStack {
                Button(t("Close"), action: onClose).buttonStyle(.bordered)
                Button(t("Resume"), action: onResume).buttonStyle(.borderedProminent)
            }
        }
        .padding(28)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 24))
        .padding(28)
    }
}

struct TimeUpOverlay: View {
    var onClose: () -> Void
    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "hourglass.bottomhalf.filled").font(.system(size: 44)).foregroundStyle(Theme.gold)
            Text(t("Time's up for today")).font(.title2.bold())
            Text(t("Great watching! Come back tomorrow.")).foregroundStyle(.secondary)
            Button(t("OK"), action: onClose).buttonStyle(.borderedProminent)
        }
        .padding(28)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 24))
        .padding(28)
    }
}
