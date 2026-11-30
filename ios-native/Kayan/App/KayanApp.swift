import SwiftUI
import AVFoundation

@main
struct KayanApp: App {
    @StateObject private var app = AppModel.shared
    @StateObject private var library = Library.shared
    @StateObject private var profiles = ProfileStore.shared
    @StateObject private var prayer = PrayerStore.shared
    @StateObject private var hub = PlayerHub.shared
    @Environment(\.scenePhase) private var phase

    init() {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        #if DEBUG
        DemoContent.applyLaunchArguments()
        #endif
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .kayanEnvironment()
                .id(app.language)
        }
        .onChange(of: phase) { p in
            if p == .active { prayer.refreshNotifications() }
            if p == .background { profiles.flushUsage() }
        }
    }
}

/// Applies the shared stores, language, layout direction and look to any view tree (also used for sheets).
struct KayanEnvironment: ViewModifier {
    func body(content: Content) -> some View {
        content
            .environmentObject(AppModel.shared)
            .environmentObject(Library.shared)
            .environmentObject(ProfileStore.shared)
            .environmentObject(PrayerStore.shared)
            .environmentObject(PlayerHub.shared)
            .environment(\.layoutDirection, L10n.isArabic ? .rightToLeft : .leftToRight)
            .environment(\.locale, L10n.current.locale)
            .preferredColorScheme(.dark)
            .tint(Theme.accent)
    }
}

extension View {
    func kayanEnvironment() -> some View { modifier(KayanEnvironment()) }
}

struct RootView: View {
    @EnvironmentObject var app: AppModel
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var library: Library

    var body: some View {
        Group {
            if app.account == nil {
                LoginView()
            } else if profiles.current == nil {
                ProfilePickerView()
            } else if profiles.isTimeUp {
                TimeUpView()
            } else {
                MainTabs()
            }
        }
        .task(id: app.account) {
            if app.account != nil { await library.loadAll() }
        }
    }
}
