import Foundation
import CryptoKit

struct Profile: Codable, Identifiable, Hashable {
    var id = UUID()
    var name: String
    var avatar: String = "🙂"
    var colorIndex: Int = 0
    var isKids = false
    var hasPIN = false
    var allowedCategories: Set<String> = []
    var dailyLimitMinutes = 0
}

struct WatchProgress: Codable, Identifiable, Hashable {
    var item: Playable
    var position: Double
    var duration: Double
    var updated: Date
    var id: String { item.id }
    var fraction: Double { duration > 0 ? min(1, position / duration) : 0 }
}

struct TrackedSeries: Codable, Identifiable, Hashable {
    var id: String
    var item: Playable
    var totalEpisodes: Int = 30
    var watched: Set<Int> = []
    var hijriYear: Int
}

struct UserLibrary: Codable {
    var favorites: [Playable] = []
    var progress: [String: WatchProgress] = [:]
    var recent: [Playable] = []
    var tracked: [TrackedSeries] = []
    var usage: [String: Double] = [:]
}

@MainActor final class ProfileStore: ObservableObject {
    static let shared = ProfileStore()
    static let avatars = ["🙂", "🧔🏻", "👩🏻", "👨🏽", "🧕🏻", "👦🏻", "👧🏻", "🦁", "🐱", "🦄", "🚀", "⚽️", "🌙", "⭐️"]

    @Published private(set) var profiles: [Profile] = []
    @Published private(set) var currentID: UUID?
    @Published private(set) var data = UserLibrary()

    private let d = UserDefaults.standard
    private var unsavedUsage: Double = 0

    var current: Profile? { profiles.first { $0.id == currentID } }
    var isKids: Bool { current?.isKids ?? false }

    init() {
        if let raw = d.data(forKey: "kayan.profiles"), let list = try? JSONDecoder().decode([Profile].self, from: raw) {
            profiles = list
        }
        if profiles.isEmpty {
            profiles = [Profile(name: t("Me"))]
            saveProfiles()
        }
        if profiles.count == 1, !profiles[0].hasPIN { select(profiles[0]) }
    }

    // MARK: profiles

    func select(_ p: Profile) {
        flushUsage()
        currentID = p.id
        loadData()
    }

    func leaveProfile() {
        flushUsage()
        PlayerHub.shared.close(force: true)
        currentID = nil
        data = UserLibrary()
    }

    func upsert(_ p: Profile) {
        var p = p
        if let i = profiles.firstIndex(where: { $0.id == p.id }) {
            p.hasPIN = profiles[i].hasPIN
            profiles[i] = p
        } else {
            p.hasPIN = Keychain.get(pinKey(p.id)) != nil
            profiles.append(p)
        }
        saveProfiles()
    }

    func delete(_ p: Profile) {
        guard profiles.count > 1 else { return }
        profiles.removeAll { $0.id == p.id }
        d.removeObject(forKey: dataKey(p.id))
        Keychain.set(nil, for: pinKey(p.id))
        if currentID == p.id { currentID = nil; data = UserLibrary() }
        saveProfiles()
    }

    private func dataKey(_ id: UUID) -> String { "kayan.data.\(id.uuidString)" }
    private func pinKey(_ id: UUID) -> String { "kayan.pin.\(id.uuidString)" }

    private func loadData() {
        guard let id = currentID else { return }
        if let raw = d.data(forKey: dataKey(id)), let v = try? JSONDecoder().decode(UserLibrary.self, from: raw) {
            data = v
        } else {
            data = UserLibrary()
        }
    }

    private func saveData() {
        guard let id = currentID, let raw = try? JSONEncoder().encode(data) else { return }
        d.set(raw, forKey: dataKey(id))
    }

    private func saveProfiles() {
        if let raw = try? JSONEncoder().encode(profiles) { d.set(raw, forKey: "kayan.profiles") }
    }

    // MARK: PIN (salted SHA-256, stored in the Keychain)

    private func hash(_ pin: String, _ id: UUID) -> String {
        SHA256.hash(data: Data((id.uuidString + ":" + pin).utf8)).map { String(format: "%02x", $0) }.joined()
    }

    func setPIN(_ pin: String?, for id: UUID) {
        Keychain.set(pin.map { hash($0, id) }, for: pinKey(id))
        if let i = profiles.firstIndex(where: { $0.id == id }) {
            profiles[i].hasPIN = pin != nil
            saveProfiles()
        }
    }

    func verifyPIN(_ pin: String, for p: Profile) -> Bool {
        guard let stored = Keychain.get(pinKey(p.id)) else { return true }
        return stored == hash(pin, p.id)
    }

    // MARK: kids filter

    func allows(_ categoryKey: String?) -> Bool {
        guard let p = current, p.isKids else { return true }
        guard let categoryKey else { return false }
        return p.allowedCategories.contains(categoryKey)
    }

    // MARK: favorites, progress, recent

    func isFavorite(_ p: Playable) -> Bool { data.favorites.contains { $0.id == p.id } }

    func toggleFavorite(_ p: Playable) {
        if isFavorite(p) { data.favorites.removeAll { $0.id == p.id } } else { data.favorites.insert(p, at: 0) }
        saveData()
    }

    var favorites: [Playable] { data.favorites.filter { allows($0.categoryKey) } }
    var recent: [Playable] { data.recent.filter { allows($0.categoryKey) } }

    func progress(for p: Playable) -> WatchProgress? { data.progress[p.id] }

    func saveProgress(_ p: Playable, position: Double, duration: Double) {
        guard p.pkind != .live, duration > 0 else { return }
        data.progress[p.id] = WatchProgress(item: p, position: position, duration: duration, updated: Date())
        if data.progress.count > 300 {
            let oldest = data.progress.values.sorted { $0.updated < $1.updated }.prefix(50)
            for o in oldest { data.progress[o.id] = nil }
        }
        if p.pkind == .episode, position / duration > 0.8 { markWatched(p) }
        saveData()
    }

    var continueWatching: [WatchProgress] {
        data.progress.values
            .filter { $0.position > 20 && $0.fraction < 0.95 && allows($0.item.categoryKey) }
            .sorted { $0.updated > $1.updated }
    }

    func addRecent(_ p: Playable) {
        data.recent.removeAll { $0.id == p.id }
        data.recent.insert(p, at: 0)
        if data.recent.count > 20 { data.recent.removeLast(data.recent.count - 20) }
        saveData()
    }

    // MARK: daily viewing limit

    static func dayKey(_ date: Date = AppClock.now()) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }

    var usedTodaySeconds: Double { data.usage[Self.dayKey()] ?? 0 }

    var remainingSeconds: Double? {
        guard let p = current, p.isKids, p.dailyLimitMinutes > 0 else { return nil }
        return max(0, Double(p.dailyLimitMinutes * 60) - usedTodaySeconds)
    }

    var isTimeUp: Bool { (remainingSeconds ?? 1) <= 0 }

    func addUsage(_ seconds: Double) {
        guard current?.isKids == true, seconds > 0 else { return }
        data.usage[Self.dayKey(), default: 0] += seconds
        unsavedUsage += seconds
        if unsavedUsage >= 15 { flushUsage() }
    }

    func flushUsage() {
        guard unsavedUsage > 0 else { return }
        unsavedUsage = 0
        if data.usage.count > 14 {
            for k in data.usage.keys.sorted().dropLast(14) { data.usage[k] = nil }
        }
        saveData()
    }

    // MARK: Ramadan series tracker

    func isTracked(_ seriesKey: String) -> Bool { data.tracked.contains { $0.id == seriesKey } }

    func toggleTracked(_ p: Playable) {
        if isTracked(p.id) {
            data.tracked.removeAll { $0.id == p.id }
        } else {
            data.tracked.append(TrackedSeries(id: p.id, item: p, hijriYear: Hijri.year(AppClock.now())))
        }
        saveData()
    }

    func markWatched(_ episode: Playable) {
        guard let key = episode.seriesKey, let n = episode.episodeNum,
              let i = data.tracked.firstIndex(where: { $0.id == key }) else { return }
        data.tracked[i].watched.insert(n)
        saveData()
    }

    func toggleEpisode(_ n: Int, in id: String) {
        guard let i = data.tracked.firstIndex(where: { $0.id == id }) else { return }
        if data.tracked[i].watched.contains(n) { data.tracked[i].watched.remove(n) } else { data.tracked[i].watched.insert(n) }
        saveData()
    }

    func setTotal(_ n: Int, for id: String) {
        guard let i = data.tracked.firstIndex(where: { $0.id == id }) else { return }
        data.tracked[i].totalEpisodes = max(1, min(60, n))
        saveData()
    }

    #if DEBUG
    func seedDemo(kids: Bool) {
        let ar = L10n.isArabic
        let adult = Profile(name: ar ? "أحمد" : "Ahmed", avatar: "🧔🏻", colorIndex: 0)
        var kid = Profile(name: ar ? "سارة" : "Sara", avatar: "🦄", colorIndex: 3, isKids: true)
        kid.allowedCategories = DemoContent.kidsCategories
        kid.dailyLimitMinutes = 60
        for p in profiles { d.removeObject(forKey: dataKey(p.id)) }
        profiles = [adult, kid]
        saveProfiles()

        currentID = adult.id
        data = UserLibrary()
        let year = Hijri.year(AppClock.now())
        for (i, s) in DemoContent.trackedSeries.enumerated() {
            let p = Playable(pkind: .series, directURL: "demo-series-\(i)", title: s.0, categoryKey: "series:m3u:دراما")
            data.tracked.append(TrackedSeries(id: p.id, item: p, totalEpisodes: 30, watched: Set(1...s.1), hijriYear: year))
        }
        saveData()

        if kids {
            currentID = kid.id
            data = UserLibrary()
            data.usage[Self.dayKey()] = 22 * 60
            saveData()
        }
    }
    #endif
}
