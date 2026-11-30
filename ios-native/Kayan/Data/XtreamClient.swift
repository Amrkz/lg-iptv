import Foundation

struct XtreamClient {
    var server: String
    var user: String
    var pass: String

    static func normalize(server s: String) -> String {
        var x = s.trimmingCharacters(in: .whitespacesAndNewlines)
        if !x.lowercased().hasPrefix("http") { x = "http://" + x }
        if let r = x.range(of: "/player_api.php") { x = String(x[..<r.lowerBound]) }
        if let r = x.range(of: "/get.php") { x = String(x[..<r.lowerBound]) }
        while x.hasSuffix("/") { x.removeLast() }
        return x
    }

    private func api(_ action: String?, _ extra: [URLQueryItem] = []) throws -> URL {
        guard var c = URLComponents(string: server + "/player_api.php") else { throw KayanError.badURL }
        var q = [URLQueryItem(name: "username", value: user), URLQueryItem(name: "password", value: pass)]
        if let action { q.append(URLQueryItem(name: "action", value: action)) }
        c.queryItems = q + extra
        guard let u = c.url else { throw KayanError.badURL }
        return u
    }

    private func json(_ url: URL) async throws -> Any {
        let d = try await Net.data(url)
        return try JSONSerialization.jsonObject(with: d, options: [.fragmentsAllowed])
    }

    func login() async throws {
        let j = try await json(try api(nil)) as? [String: Any]
        let info = j?["user_info"] as? [String: Any]
        guard J.int(info?["auth"]) == 1 else { throw KayanError.badLogin }
    }

    func categories(_ kind: Kind) async throws -> [Category] {
        let action: String
        switch kind {
        case .live: action = "get_live_categories"
        case .movie: action = "get_vod_categories"
        case .series: action = "get_series_categories"
        }
        let arr = try await json(try api(action)) as? [[String: Any]] ?? []
        return arr.compactMap { d in
            guard let id = J.str(d["category_id"]) else { return nil }
            return Category(id: id, name: J.str(d["category_name"]) ?? "—", kind: kind)
        }
    }

    func items(_ kind: Kind) async throws -> [Item] {
        let action: String
        switch kind {
        case .live: action = "get_live_streams"
        case .movie: action = "get_vod_streams"
        case .series: action = "get_series"
        }
        let arr = try await json(try api(action)) as? [[String: Any]] ?? []
        return arr.compactMap { d in
            let id = kind == .series ? J.int(d["series_id"]) : J.int(d["stream_id"])
            guard let id else { return nil }
            var it = Item(kind: kind, streamId: id, name: J.str(d["name"]) ?? J.str(d["title"]) ?? "—",
                          logo: J.str(d["stream_icon"]) ?? J.str(d["cover"]),
                          categoryId: J.str(d["category_id"]) ?? "0",
                          ext: J.str(d["container_extension"]), url: nil,
                          plot: J.str(d["plot"]), rating: J.str(d["rating"]))
            it.search = ArabicSearch.normalize(it.name)
            return it
        }
    }

    func episodes(seriesId: Int) async throws -> [Episode] {
        let j = try await json(try api("get_series_info", [URLQueryItem(name: "series_id", value: String(seriesId))])) as? [String: Any]
        var raw: [(Int, [String: Any])] = []
        if let dict = j?["episodes"] as? [String: Any] {
            for (k, v) in dict { for e in (v as? [[String: Any]]) ?? [] { raw.append((Int(k) ?? 1, e)) } }
        } else if let arr = j?["episodes"] as? [[Any]] {
            for (i, list) in arr.enumerated() { for e in list.compactMap({ $0 as? [String: Any] }) { raw.append((i + 1, e)) } }
        }
        return raw.compactMap { season, e in
            guard let id = J.int(e["id"]) else { return nil }
            let info = e["info"] as? [String: Any]
            return Episode(id: id, season: J.int(e["season"]) ?? season, num: J.int(e["episode_num"]) ?? 0,
                           title: J.str(e["title"]) ?? "", ext: J.str(e["container_extension"]) ?? "mp4",
                           plot: J.str(info?["plot"]), image: J.str(info?["movie_image"]))
        }.sorted { ($0.season, $0.num) < ($1.season, $1.num) }
    }

    func movieInfo(id: Int) async -> (plot: String?, image: String?, duration: String?) {
        guard let url = try? api("get_vod_info", [URLQueryItem(name: "vod_id", value: String(id))]),
              let j = try? await json(url) as? [String: Any], let info = j["info"] as? [String: Any] else { return (nil, nil, nil) }
        return (J.str(info["plot"]) ?? J.str(info["description"]), J.str(info["movie_image"]), J.str(info["duration"]))
    }

    private static func pe(_ s: String) -> String {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/?#")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }

    func streamURL(_ p: Playable) -> URL? {
        guard let id = p.streamId else { return nil }
        let u = Self.pe(user), pw = Self.pe(pass)
        switch p.pkind {
        case .live: return URL(string: "\(server)/live/\(u)/\(pw)/\(id).m3u8")
        case .movie: return URL(string: "\(server)/movie/\(u)/\(pw)/\(id).\(p.ext ?? "mp4")")
        case .episode: return URL(string: "\(server)/series/\(u)/\(pw)/\(id).\(p.ext ?? "mp4")")
        case .series: return nil
        }
    }
}
