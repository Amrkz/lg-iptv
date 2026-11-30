import SwiftUI

struct BrowseView: View {
    let kind: Kind
    @EnvironmentObject var library: Library
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var hub: PlayerHub
    @State private var category: String?
    @State private var query = ""

    private var list: [Item] {
        let base = library.visibleItems(kind, category: category, profiles: profiles)
        let tokens = ArabicSearch.tokens(query)
        if tokens.isEmpty { return base }
        return base.filter { ArabicSearch.score($0.search, tokens) != nil }
    }

    var body: some View {
        let cats = library.visibleCategories(kind, profiles: profiles)
        let items = list
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if !cats.isEmpty {
                    CategoryChips(categories: cats, selected: $category)
                }
                if items.isEmpty {
                    if library.isLoading { ProgressView().frame(maxWidth: .infinity).padding(40) }
                    else { EmptyState(icon: kind.icon, title: t("Nothing here yet")) }
                } else if kind == .live {
                    LazyVStack(spacing: 6) {
                        ForEach(items) { it in
                            Button { hub.play(it.playable, queue: items.map(\.playable)) } label: { ChannelRow(item: it) }
                                .buttonStyle(.plain)
                                .padding(.horizontal, 16)
                        }
                    }
                } else {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 104, maximum: 160), spacing: 12)], spacing: 16) {
                        ForEach(items) { it in
                            OpenButton(playable: it.playable, item: it) {
                                PosterCell(title: it.name, artwork: it.logo,
                                           progress: profiles.progress(for: it.playable)?.fraction)
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                }
            }
            .padding(.vertical, 8)
        }
        .navigationTitle(kind.title)
        .searchable(text: $query, prompt: t("Filter by name"))
        .itemDestinations()
    }
}

struct MovieDetailView: View {
    let item: Item
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var hub: PlayerHub
    @EnvironmentObject var app: AppModel
    @State private var plot: String?
    @State private var image: String?
    @State private var duration: String?

    var body: some View {
        let p = item.playable
        let prog = profiles.progress(for: p)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 16) {
                    ArtworkView(url: image ?? item.logo, title: item.name, corner: 14)
                        .aspectRatio(2 / 3, contentMode: .fit).frame(width: 130)
                    VStack(alignment: .leading, spacing: 8) {
                        Text(item.name).font(.title2.bold())
                        if let r = item.rating, !r.isEmpty, r != "0" { Label(r, systemImage: "star.fill").foregroundStyle(Theme.gold) }
                        if let duration { Label(duration, systemImage: "clock").foregroundStyle(.secondary) }
                    }
                }
                Button { hub.play(p) } label: {
                    Label(prog != nil && (prog?.fraction ?? 0) < 0.95 ? tf("Resume from %@", Fmt.countdown(prog?.position ?? 0)) : t("Play"),
                          systemImage: "play.fill").frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                Button { profiles.toggleFavorite(p) } label: {
                    Label(profiles.isFavorite(p) ? t("Saved") : t("Favorite"), systemImage: profiles.isFavorite(p) ? "star.fill" : "star")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                if let text = plot ?? item.plot, !text.isEmpty {
                    Text(text).foregroundStyle(.secondary)
                }
            }
            .padding(16)
        }
        .navigationTitle(item.name)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if case .xtream(let c) = app.provider, let id = item.streamId {
                let info = await c.movieInfo(id: id)
                plot = info.plot; image = info.image; duration = info.duration
            }
        }
    }
}

struct SeriesDetailView: View {
    let item: Item
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var hub: PlayerHub
    @EnvironmentObject var app: AppModel
    @State private var episodes: [Episode] = []
    @State private var season = 1
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        let seasons = Array(Set(episodes.map(\.season))).sorted()
        let shown = episodes.filter { $0.season == season }
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 16) {
                    ArtworkView(url: item.logo, title: item.name, corner: 14).aspectRatio(2 / 3, contentMode: .fit).frame(width: 120)
                    VStack(alignment: .leading, spacing: 10) {
                        Text(item.name).font(.title2.bold())
                        Button { profiles.toggleFavorite(item.playable) } label: {
                            Label(profiles.isFavorite(item.playable) ? t("Saved") : t("Favorite"),
                                  systemImage: profiles.isFavorite(item.playable) ? "star.fill" : "star")
                        }
                        .buttonStyle(.bordered)
                        Button { profiles.toggleTracked(item.playable) } label: {
                            Label(profiles.isTracked(item.playable.id) ? t("In Ramadan tracker") : t("Track in Ramadan"),
                                  systemImage: profiles.isTracked(item.playable.id) ? "moon.fill" : "moon")
                        }
                        .buttonStyle(.bordered)
                        .tint(Theme.gold)
                    }
                }
                if let plot = item.plot, !plot.isEmpty { Text(plot).foregroundStyle(.secondary) }
                if seasons.count > 1 {
                    Picker(t("Season"), selection: $season) {
                        ForEach(seasons, id: \.self) { s in Text(tf("Season %d", s)).tag(s) }
                    }
                    .pickerStyle(.menu)
                }
                if loading { ProgressView().frame(maxWidth: .infinity) }
                if let error { Text(error).foregroundStyle(.red) }
                LazyVStack(spacing: 8) {
                    ForEach(shown) { ep in
                        let p = ep.playable(series: item)
                        Button { hub.play(p, queue: shown.map { $0.playable(series: item) }) } label: {
                            HStack(spacing: 12) {
                                ArtworkView(url: ep.image ?? item.logo, title: "\(ep.num)").frame(width: 96, height: 54)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(tf("Episode %d", ep.num)).font(.subheadline.bold())
                                    if !ep.title.isEmpty { Text(ep.title).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                                    if let pr = profiles.progress(for: p) { ProgressView(value: pr.fraction).tint(Theme.accent) }
                                }
                                Spacer()
                                Image(systemName: "play.circle.fill").font(.title2).foregroundStyle(Theme.accent)
                            }
                            .padding(8)
                            .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(16)
        }
        .navigationTitle(item.name)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            defer { loading = false }
            guard case .xtream(let c) = app.provider, let id = item.streamId else { return }
            do {
                episodes = try await c.episodes(seriesId: id)
                season = episodes.first?.season ?? 1
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

struct SearchView: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var hub: PlayerHub
    @State private var query = ""
    @State private var results: [Kind: [Item]] = [:]
    @FocusState private var focused: Bool

    var body: some View {
        List {
            Section {
                HStack {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField(t("Search channels, movies and series"), text: $query)
                        .focused($focused)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    if !query.isEmpty { Button { query = "" } label: { Image(systemName: "xmark.circle.fill") }.buttonStyle(.plain) }
                }
            } footer: {
                Text(t("Arabic spelling differences are ignored: أ إ آ ا, ة ه, ى ي, and diacritics."))
            }
            ForEach(Kind.allCases) { k in
                if let list = results[k], !list.isEmpty {
                    Section(k.title) {
                        ForEach(list) { it in
                            if k == .live {
                                Button { hub.play(it.playable) } label: { ChannelRow(item: it) }.buttonStyle(.plain)
                            } else {
                                OpenButton(playable: it.playable, item: it) {
                                    HStack(spacing: 12) {
                                        ArtworkView(url: it.logo, title: it.name).frame(width: 44, height: 64)
                                        Text(it.name).lineLimit(2)
                                        Spacer()
                                    }
                                    .contentShape(Rectangle())
                                }
                            }
                        }
                    }
                }
            }
            if !query.isEmpty && results.values.allSatisfy({ $0.isEmpty }) {
                EmptyState(icon: "magnifyingglass", title: t("No results"))
            }
        }
        .navigationTitle(t("Search"))
        .onAppear { focused = true }
        .task(id: query) {
            try? await Task.sleep(nanoseconds: 250_000_000)
            if Task.isCancelled { return }
            results = library.search(query, profiles: profiles)
        }
    }
}
