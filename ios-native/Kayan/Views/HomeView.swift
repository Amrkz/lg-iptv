import SwiftUI

/// Opens an item: series and movies go to their detail page, channels and episodes play right away.
struct OpenButton<Content: View>: View {
    let playable: Playable
    var item: Item? = nil
    var playDirectly = false
    @ViewBuilder var content: () -> Content
    @EnvironmentObject var hub: PlayerHub
    @EnvironmentObject var library: Library

    var body: some View {
        let target = item ?? (playable.pkind == .series || (!playDirectly && playable.pkind == .movie) ? library.item(for: playable) : nil)
        if let target, (target.kind == .series && target.url == nil) || (!playDirectly && target.kind == .movie) {
            NavigationLink(value: target) { content() }.buttonStyle(.plain)
        } else {
            Button { hub.play(playable) } label: { content() }.buttonStyle(.plain)
        }
    }
}

extension View {
    func itemDestinations() -> some View {
        navigationDestination(for: Item.self) { item in
            if item.kind == .series && item.url == nil {
                SeriesDetailView(item: item)
            } else {
                MovieDetailView(item: item)
            }
        }
    }
}

struct HomeView: View {
    var openGuide: () -> Void
    @EnvironmentObject var library: Library
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var prayer: PrayerStore
    @EnvironmentObject var app: AppModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if profiles.isKids { KidsBanner() }
                Button(action: openGuide) { NextPrayerCard() }.buttonStyle(.plain)
                if library.isLoading && library.isEmpty {
                    HStack(spacing: 12) { ProgressView(); Text(t("Loading your playlist…")) }.card()
                }
                if let err = library.error {
                    VStack(alignment: .leading, spacing: 10) {
                        Label(err, systemImage: "wifi.exclamationmark")
                        Button(t("Try again")) { Task { await library.loadAll(force: true) } }.buttonStyle(.borderedProminent)
                    }
                    .card()
                }
                continueRow
                playableRow(t("Favorites"), icon: "star.fill", items: profiles.favorites)
                playableRow(t("Recent channels"), icon: "clock.arrow.circlepath", items: profiles.recent, direct: true)
                ForEach(Kind.allCases) { k in kindRow(k) }
                if profiles.isKids && library.visibleCategories(.live, profiles: profiles).isEmpty
                    && library.visibleCategories(.movie, profiles: profiles).isEmpty && !library.isEmpty {
                    EmptyState(icon: "lock.shield", title: t("Nothing is allowed yet"),
                               message: t("Ask a parent to choose the categories for this profile."))
                }
            }
            .padding(.vertical, 12)
        }
        .navigationTitle(tf("Hello, %@", profiles.current?.name ?? ""))
        .toolbar {
            ToolbarItem(placement: .navigationBarLeading) {
                Button { profiles.leaveProfile() } label: {
                    if let p = profiles.current { AvatarView(profile: p, size: 32) }
                }
                .accessibilityLabel(t("Switch profile"))
            }
            ToolbarItemGroup(placement: .navigationBarTrailing) {
                NavigationLink { SearchView() } label: { Image(systemName: "magnifyingglass") }
                    .accessibilityLabel(t("Search"))
                if !profiles.isKids {
                    NavigationLink { SettingsView() } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel(t("Settings"))
                }
            }
        }
        .refreshable { await library.loadAll(force: true) }
        .itemDestinations()
    }

    @ViewBuilder private var continueRow: some View {
        let list = profiles.continueWatching
        if !list.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                SectionTitle(title: t("Continue watching"), icon: "play.circle.fill").padding(.horizontal, 16)
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 12) {
                        ForEach(list.prefix(20)) { p in
                            OpenButton(playable: p.item, playDirectly: true) {
                                VStack(alignment: .leading, spacing: 4) {
                                    PosterCell(title: p.item.title, artwork: p.item.artwork, progress: p.fraction)
                                    if let s = p.item.subtitle { Text(s).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
                                }
                                .frame(width: 120)
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                }
            }
        }
    }

    @ViewBuilder private func playableRow(_ title: String, icon: String, items: [Playable], direct: Bool = false) -> some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                SectionTitle(title: title, icon: icon).padding(.horizontal, 16)
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 12) {
                        ForEach(items.prefix(20)) { p in
                            OpenButton(playable: p, playDirectly: direct) {
                                if p.pkind == .live {
                                    ChannelCell(title: p.title, artwork: p.artwork).frame(width: 150)
                                } else {
                                    PosterCell(title: p.title, artwork: p.artwork).frame(width: 110)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                }
            }
        }
    }

    @ViewBuilder private func kindRow(_ k: Kind) -> some View {
        let list = Array(library.visibleItems(k, category: nil, profiles: profiles).prefix(15))
        if !list.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                SectionTitle(title: k.title, icon: k.icon).padding(.horizontal, 16)
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 12) {
                        ForEach(list) { it in
                            OpenButton(playable: it.playable, item: it) {
                                if k == .live {
                                    ChannelCell(title: it.name, artwork: it.logo).frame(width: 150)
                                } else {
                                    PosterCell(title: it.name, artwork: it.logo).frame(width: 110)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                }
            }
        }
    }
}

struct KidsBanner: View {
    @EnvironmentObject var profiles: ProfileStore
    var body: some View {
        HStack(spacing: 14) {
            Text("🧸").font(.system(size: 36))
            VStack(alignment: .leading, spacing: 4) {
                Text(t("Kids mode")).font(.headline)
                if let r = profiles.remainingSeconds {
                    Text(tf("%@ left today", Fmt.minutes(r))).font(.subheadline).foregroundStyle(.secondary)
                    if let limit = profiles.current?.dailyLimitMinutes, limit > 0 {
                        ProgressView(value: min(1, profiles.usedTodaySeconds / Double(limit * 60))).tint(Theme.gold)
                    }
                } else {
                    Text(t("Only the categories a parent allowed are shown.")).font(.subheadline).foregroundStyle(.secondary)
                }
            }
        }
        .card()
        .padding(.horizontal, 16)
    }
}

struct NextPrayerCard: View {
    @EnvironmentObject var prayer: PrayerStore
    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            let now = AppClock.now()
            let next = prayer.next(after: now)
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Label(Hijri.string(now), systemImage: "moon.fill").font(.subheadline).foregroundStyle(Theme.gold)
                    Spacer()
                    Text(prayer.place.name).font(.subheadline).foregroundStyle(.secondary)
                }
                let ramadan = prayer.ramadanCountdown(now: now)
                if let r = ramadan {
                    HStack(alignment: .firstTextBaseline) {
                        Text(r.title).font(.headline)
                        Spacer()
                        Text(Fmt.countdown(r.target.timeIntervalSince(now))).font(.title2.monospacedDigit().bold()).environment(\.layoutDirection, .leftToRight)
                    }
                }
                if ramadan?.target != next.time {
                HStack(alignment: .firstTextBaseline) {
                    Image(systemName: next.prayer.icon).foregroundStyle(Theme.gold)
                    Text(tf("Next: %@ at %@", next.prayer.title, Fmt.time(next.time, tz: prayer.place.timeZone))).font(.headline)
                    Spacer()
                    Text(Fmt.countdown(next.time.timeIntervalSince(now))).font(.headline.monospacedDigit()).foregroundStyle(.secondary)
                        .environment(\.layoutDirection, .leftToRight)
                }
                } else {
                    Label(tf("Next: %@ at %@", next.prayer.title, Fmt.time(next.time, tz: prayer.place.timeZone)), systemImage: next.prayer.icon)
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .card()
            .padding(.horizontal, 16)
        }
    }
}
