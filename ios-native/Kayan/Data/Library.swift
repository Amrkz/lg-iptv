import Foundation

@MainActor final class Library: ObservableObject {
    static let shared = Library()

    @Published private(set) var categories: [Kind: [Category]] = [:]
    @Published private(set) var items: [Kind: [Item]] = [:]
    @Published private(set) var isLoading = false
    @Published var error: String?
    @Published private(set) var updatedAt: Date?

    private struct Cache: Codable {
        var accountID: String
        var savedAt: Date
        var categories: [Category]
        var items: [Item]
    }

    private var cacheURL: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("kayan-catalog.json")
    }

    private var useCache: Bool {
        #if DEBUG
        return DemoContent.arg("KayanDemo") != "1"
        #else
        return true
        #endif
    }

    var isEmpty: Bool { items.values.allSatisfy { $0.isEmpty } }

    func reset() {
        categories = [:]; items = [:]; error = nil; updatedAt = nil
    }

    func loadAll(force: Bool = false) async {
        guard let account = AppModel.shared.account, let provider = AppModel.shared.provider else { return }
        if !force, useCache, isEmpty, let c = readCache(), c.accountID == account.cacheID {
            apply(c.categories, c.items, at: c.savedAt)
            if Date().timeIntervalSince(c.savedAt) < 12 * 3600 { return }
        } else if !force, !isEmpty {
            return
        }
        isLoading = true
        error = nil
        defer { isLoading = false }
        do {
            var cats: [Category] = []
            var all: [Item] = []
            switch provider {
            case .xtream(let client):
                var failures = 0
                for k in Kind.allCases {
                    do {
                        async let c = client.categories(k)
                        async let i = client.items(k)
                        cats += try await c
                        all += try await i
                    } catch {
                        failures += 1
                        if failures == Kind.allCases.count { throw error }
                    }
                }
            case .m3u(let url):
                (cats, all) = try await M3U.load(url)
            }
            if all.isEmpty { throw KayanError.empty }
            apply(cats, all, at: Date())
            writeCache(Cache(accountID: account.cacheID, savedAt: Date(), categories: cats, items: all))
        } catch {
            if isEmpty { self.error = error.localizedDescription }
        }
    }

    private func apply(_ cats: [Category], _ all: [Item], at date: Date) {
        var c: [Kind: [Category]] = [:]
        var i: [Kind: [Item]] = [:]
        for cat in cats { c[cat.kind, default: []].append(cat) }
        for it in all {
            var x = it
            if x.search.isEmpty { x.search = ArabicSearch.normalize(x.name) }
            i[x.kind, default: []].append(x)
        }
        // Categories that have no items are hidden.
        for k in Kind.allCases {
            let used = Set((i[k] ?? []).map(\.categoryId))
            c[k] = (c[k] ?? []).filter { used.contains($0.id) }
        }
        categories = c
        items = i
        updatedAt = date
    }

    private func readCache() -> Cache? {
        guard let d = try? Data(contentsOf: cacheURL) else { return nil }
        return try? JSONDecoder().decode(Cache.self, from: d)
    }

    private func writeCache(_ c: Cache) {
        guard let d = try? JSONEncoder().encode(c) else { return }
        try? d.write(to: cacheURL, options: [.atomic, .completeFileProtection])
    }

    // MARK: - Filtered views (kids profiles only see allowed categories)

    func visibleCategories(_ kind: Kind, profiles: ProfileStore) -> [Category] {
        (categories[kind] ?? []).filter { profiles.allows($0.key) }
    }

    func visibleItems(_ kind: Kind, category: String?, profiles: ProfileStore) -> [Item] {
        (items[kind] ?? []).filter { it in
            (category == nil || it.categoryId == category) && profiles.allows(it.categoryKey)
        }
    }

    func search(_ query: String, kinds: [Kind] = Kind.allCases, profiles: ProfileStore, limit: Int = 60) -> [Kind: [Item]] {
        let tokens = ArabicSearch.tokens(query)
        guard !tokens.isEmpty else { return [:] }
        var out: [Kind: [Item]] = [:]
        for k in kinds {
            var scored: [(Int, Item)] = []
            for it in items[k] ?? [] where profiles.allows(it.categoryKey) {
                if let s = ArabicSearch.score(it.search, tokens) { scored.append((s, it)) }
            }
            scored.sort { $0.0 != $1.0 ? $0.0 > $1.0 : $0.1.name.count < $1.1.name.count }
            out[k] = scored.prefix(limit).map(\.1)
        }
        return out
    }

    func item(for p: Playable) -> Item? {
        for k in Kind.allCases {
            if let hit = items[k]?.first(where: { $0.playable.id == p.id }) { return hit }
        }
        return nil
    }

    /// Channels in the same category, for zapping in the player.
    func siblings(of p: Playable) -> [Playable] {
        guard p.pkind == .live, let key = p.categoryKey else { return [] }
        return (items[.live] ?? []).filter { $0.categoryKey == key }.map(\.playable)
    }
}
