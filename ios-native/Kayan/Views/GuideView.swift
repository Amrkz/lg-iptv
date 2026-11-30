import SwiftUI

struct GuideView: View {
    @EnvironmentObject var prayer: PrayerStore
    @EnvironmentObject var profiles: ProfileStore
    @State private var showCities = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            let now = AppClock.now()
            let tz = prayer.place.timeZone
            let today = prayer.day(now)
            let next = prayer.next(after: now)
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    header(now: now, tz: tz)
                    RamadanCard(now: now)
                    nextCard(next: next, now: now, tz: tz)
                    VStack(spacing: 0) {
                        ForEach(Prayer.allCases) { p in
                            let time = today.times[p] ?? now
                            let isNext = p == next.prayer && Calendar.current.isDate(next.time, inSameDayAs: time)
                            HStack {
                                Image(systemName: p.icon).frame(width: 28).foregroundStyle(isNext ? Theme.gold : .secondary)
                                Text(p.title).font(.body.weight(isNext ? .bold : .regular))
                                Spacer()
                                Text(Fmt.time(time, tz: tz)).font(.body.monospacedDigit().weight(isNext ? .bold : .regular))
                            }
                            .padding(.vertical, 12).padding(.horizontal, 14)
                            .background(isNext ? Theme.gold.opacity(0.15) : Color.clear)
                            if p != .isha { Divider().padding(.leading, 50) }
                        }
                    }
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
                    toggles
                    RamadanTrackerSection()
                    Text(tf("Calculated on your phone · %@", prayer.method.title))
                        .font(.footnote).foregroundStyle(.secondary)
                }
                .padding(16)
            }
        }
        .navigationTitle(t("Prayer & Ramadan"))
        .toolbar {
            ToolbarItem(placement: .navigationBarTrailing) {
                NavigationLink { PrayerSettingsView() } label: { Image(systemName: "slider.horizontal.3") }
                    .accessibilityLabel(t("Prayer settings"))
            }
        }
        .sheet(isPresented: $showCities) { NavigationStack { CityPickerView() }.kayanEnvironment() }
    }

    private func header(now: Date, tz: TimeZone) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(Hijri.string(now)).font(.title.bold()).foregroundStyle(Theme.gold)
            Text(Fmt.gregorian(now, tz: tz)).foregroundStyle(.secondary)
            Button { showCities = true } label: {
                Label(prayer.place.name, systemImage: prayer.cityID == "gps" ? "location.fill" : "mappin.and.ellipse")
                    .font(.subheadline.weight(.semibold))
            }
        }
    }

    private func nextCard(next: (prayer: Prayer, time: Date), now: Date, tz: TimeZone) -> some View {
        HStack(spacing: 16) {
            Image(systemName: next.prayer.icon).font(.system(size: 34)).foregroundStyle(Theme.gold)
            VStack(alignment: .leading, spacing: 4) {
                Text(t("Next prayer")).font(.caption).foregroundStyle(.secondary)
                Text(tf("%@ · %@", next.prayer.title, Fmt.time(next.time, tz: tz))).font(.title3.bold())
            }
            Spacer()
            Text(Fmt.countdown(next.time.timeIntervalSince(now)))
                .font(.title2.monospacedDigit().bold())
                .environment(\.layoutDirection, .leftToRight)
        }
        .card()
    }

    private var toggles: some View {
        VStack(spacing: 0) {
            Toggle(isOn: Binding(get: { prayer.alerts }, set: { on in Task { await prayer.enableAlerts(on) } })) {
                Label(t("Alert me at prayer time"), systemImage: "bell.badge")
            }
            .padding(14)
            Divider()
            Toggle(isOn: $prayer.autoPause) {
                VStack(alignment: .leading, spacing: 2) {
                    Label(t("Pause video at prayer time"), systemImage: "pause.circle")
                    Text(t("The player stops and waits for you when the adhan time comes."))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .padding(14)
        }
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
    }
}

struct RamadanCard: View {
    let now: Date
    @EnvironmentObject var prayer: PrayerStore

    var body: some View {
        if let r = prayer.ramadanCountdown(now: now) {
            let total = r.fastEnd.timeIntervalSince(r.fastStart)
            let done = now.timeIntervalSince(r.fastStart)
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Label(tf("Ramadan · day %d", Hijri.ramadanDay(now) ?? 1), systemImage: "moon.stars.fill")
                        .font(.headline).foregroundStyle(Theme.gold)
                    Spacer()
                    Text(t("Ramadan Kareem")).font(.subheadline).foregroundStyle(.secondary)
                }
                Text(r.title).font(.subheadline).foregroundStyle(.secondary)
                Text(Fmt.countdown(r.target.timeIntervalSince(now)))
                    .font(.system(size: 52, weight: .bold, design: .rounded).monospacedDigit())
                    .frame(maxWidth: .infinity)
                    .environment(\.layoutDirection, .leftToRight)
                if total > 0, done > 0, done < total {
                    ProgressView(value: done / total).tint(Theme.gold)
                    HStack {
                        Label(tf("Suhoor %@", Fmt.time(r.fastStart, tz: prayer.place.timeZone)), systemImage: "sun.haze")
                        Spacer()
                        Label(tf("Iftar %@", Fmt.time(r.fastEnd, tz: prayer.place.timeZone)), systemImage: "sunset")
                    }
                    .font(.caption).foregroundStyle(.secondary)
                }
            }
            .padding(18)
            .background(
                LinearGradient(colors: [Theme.gold.opacity(0.28), Theme.accent.opacity(0.18)], startPoint: .topLeading, endPoint: .bottomTrailing),
                in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        } else if let start = Hijri.nextRamadanStart(after: now) {
            let days = max(0, Int(ceil(start.timeIntervalSince(now) / 86400)))
            HStack(spacing: 14) {
                Image(systemName: "moon.stars").font(.title).foregroundStyle(Theme.gold)
                VStack(alignment: .leading, spacing: 4) {
                    Text(tf("Ramadan starts in %d days", days)).font(.headline)
                    Text(Hijri.string(start)).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .card()
        }
    }
}

struct RamadanTrackerSection: View {
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var library: Library
    @State private var adding = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                SectionTitle(title: t("Ramadan series tracker"), icon: "checklist")
                Button { adding = true } label: { Image(systemName: "plus.circle.fill").font(.title2) }
                    .accessibilityLabel(t("Add series"))
            }
            if profiles.data.tracked.isEmpty {
                Text(t("Add the series you follow this Ramadan. Kayan ticks each episode you finish, one a night."))
                    .font(.subheadline).foregroundStyle(.secondary).card()
            }
            ForEach(profiles.data.tracked) { s in TrackedRow(series: s) }
        }
        .sheet(isPresented: $adding) { NavigationStack { AddTrackedView() }.kayanEnvironment() }
    }
}

struct TrackedRow: View {
    let series: TrackedSeries
    @EnvironmentObject var profiles: ProfileStore
    @State private var expanded = false

    var body: some View {
        let today = Hijri.ramadanDay(AppClock.now())
        VStack(alignment: .leading, spacing: 10) {
            Button { withAnimation { expanded.toggle() } } label: {
                HStack(spacing: 12) {
                    ArtworkView(url: series.item.artwork, title: series.item.title).frame(width: 46, height: 66)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(series.item.title).font(.headline).lineLimit(1)
                        Text(tf("%d of %d episodes", series.watched.count, series.totalEpisodes)).font(.caption).foregroundStyle(.secondary)
                        ProgressView(value: Double(series.watched.count), total: Double(max(1, series.totalEpisodes))).tint(Theme.gold)
                        if let d = today, !series.watched.contains(d) {
                            Text(tf("Tonight: episode %d", d)).font(.caption.bold()).foregroundStyle(Theme.gold)
                        }
                    }
                    Image(systemName: expanded ? "chevron.up" : "chevron.down").foregroundStyle(.secondary)
                }
            }
            .buttonStyle(.plain)
            if expanded {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 6), spacing: 6) {
                    ForEach(1...series.totalEpisodes, id: \.self) { n in
                        let done = series.watched.contains(n)
                        Button { profiles.toggleEpisode(n, in: series.id) } label: {
                            Text("\(n)").font(.caption.bold().monospacedDigit())
                                .frame(maxWidth: .infinity, minHeight: 34)
                                .background(done ? Theme.gold : Theme.card, in: RoundedRectangle(cornerRadius: 8))
                                .foregroundStyle(done ? Color.black : (n == today ? Theme.gold : Color.primary))
                        }
                        .buttonStyle(.plain)
                    }
                }
                HStack {
                    Stepper(tf("%d episodes", series.totalEpisodes), value: Binding(
                        get: { series.totalEpisodes }, set: { profiles.setTotal($0, for: series.id) }), in: 1...60)
                    Button(role: .destructive) { profiles.toggleTracked(series.item) } label: { Image(systemName: "trash") }
                        .accessibilityLabel(t("Remove"))
                }
                .font(.subheadline)
            }
        }
        .card()
    }
}

struct AddTrackedView: View {
    @EnvironmentObject var library: Library
    @EnvironmentObject var profiles: ProfileStore
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        let all = library.visibleItems(.series, category: nil, profiles: profiles)
        let tokens = ArabicSearch.tokens(query)
        let list = tokens.isEmpty ? Array(all.prefix(300)) : all.filter { ArabicSearch.score($0.search, tokens) != nil }
        List {
            if all.isEmpty { EmptyState(icon: "play.rectangle.on.rectangle", title: t("No series in your playlist")) }
            ForEach(list) { it in
                Button { profiles.toggleTracked(it.playable) } label: {
                    HStack(spacing: 12) {
                        ArtworkView(url: it.logo, title: it.name).frame(width: 40, height: 58)
                        Text(it.name).lineLimit(2)
                        Spacer()
                        if profiles.isTracked(it.playable.id) { Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.gold) }
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .searchable(text: $query, prompt: t("Search series"))
        .navigationTitle(t("Add series"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Done")) { dismiss() } } }
    }
}

struct CityPickerView: View {
    @EnvironmentObject var prayer: PrayerStore
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        let tokens = ArabicSearch.tokens(query)
        let cities = tokens.isEmpty ? Cities.all : Cities.all.filter {
            ArabicSearch.score(ArabicSearch.normalize($0.ar + " " + $0.en), tokens) != nil
        }
        List {
            Section {
                Button { prayer.useMyLocation() } label: {
                    HStack {
                        Label(t("Use my location"), systemImage: "location.fill")
                        Spacer()
                        if prayer.locating { ProgressView() }
                        if prayer.cityID == "gps" { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                    }
                }
                if let e = prayer.locationError { Text(e).font(.footnote).foregroundStyle(.secondary) }
            } footer: {
                Text(t("Optional. Your location stays on this phone and is only used for prayer times."))
            }
            Section(t("Cities")) {
                ForEach(cities) { c in
                    Button { prayer.setCity(c.id); dismiss() } label: {
                        HStack {
                            Text(c.name)
                            Spacer()
                            if prayer.cityID == c.id { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                        }
                    }
                    .foregroundStyle(.primary)
                }
            }
        }
        .searchable(text: $query, prompt: t("Search cities"))
        .navigationTitle(t("Choose city"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Done")) { dismiss() } } }
        .onChange(of: prayer.cityID) { id in if id == "gps" { dismiss() } }
    }
}

struct PrayerSettingsView: View {
    @EnvironmentObject var prayer: PrayerStore
    var body: some View {
        Form {
            Section(t("Location")) {
                NavigationLink { CityPickerView() } label: {
                    HStack { Text(t("City")); Spacer(); Text(prayer.place.name).foregroundStyle(.secondary) }
                }
            }
            Section(t("Calculation")) {
                Picker(t("Method"), selection: $prayer.method) {
                    ForEach(CalcMethod.allCases) { m in Text(m.title).tag(m) }
                }
                Toggle(t("Hanafi Asr (later)"), isOn: $prayer.hanafi)
            }
            Section {
                Toggle(t("Alert me at prayer time"), isOn: Binding(get: { prayer.alerts }, set: { on in Task { await prayer.enableAlerts(on) } }))
                Toggle(t("Pause video at prayer time"), isOn: $prayer.autoPause)
            }
        }
        .navigationTitle(t("Prayer settings"))
    }
}
