import SwiftUI

struct MainTabs: View {
    @EnvironmentObject var hub: PlayerHub
    @EnvironmentObject var library: Library
    @State private var tab: Int = {
        #if DEBUG
        return DemoContent.initialTab
        #else
        return 0
        #endif
    }()

    var body: some View {
        TabView(selection: $tab) {
            NavigationStack { HomeView(openGuide: { tab = 4 }) }
                .tabItem { Label(t("Home"), systemImage: "house.fill") }.tag(0)
            NavigationStack { BrowseView(kind: .live) }
                .tabItem { Label(Kind.live.title, systemImage: Kind.live.icon) }.tag(1)
            NavigationStack { BrowseView(kind: .movie) }
                .tabItem { Label(Kind.movie.title, systemImage: Kind.movie.icon) }.tag(2)
            NavigationStack { BrowseView(kind: .series) }
                .tabItem { Label(Kind.series.title, systemImage: Kind.series.icon) }.tag(3)
            NavigationStack { GuideView() }
                .tabItem { Label(t("Prayer & Ramadan"), systemImage: "moon.stars.fill") }.tag(4)
        }
        .fullScreenCover(isPresented: $hub.isPresented) {
            PlayerScreen().kayanEnvironment()
        }
        #if DEBUG
        .task(id: library.isEmpty) { DemoContent.autoplayIfNeeded() }
        #endif
    }
}
