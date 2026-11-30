import Foundation

enum Kind: String, Codable, CaseIterable, Identifiable {
    case live, movie, series
    var id: String { rawValue }
    var title: String {
        switch self {
        case .live: return t("Live TV")
        case .movie: return t("Movies")
        case .series: return t("Series")
        }
    }
    var icon: String {
        switch self {
        case .live: return "dot.radiowaves.left.and.right"
        case .movie: return "film"
        case .series: return "play.rectangle.on.rectangle"
        }
    }
}

struct Category: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var kind: Kind
    /// Unique across kinds; used for kids allow-lists.
    var key: String { "\(kind.rawValue):\(id)" }
}

struct Item: Codable, Identifiable, Hashable {
    var kind: Kind
    var streamId: Int?
    var name: String
    var logo: String?
    var categoryId: String
    var ext: String?
    var url: String?
    var plot: String?
    var rating: String?
    var search: String = ""

    /// Unique even when a playlist lists the same stream in several groups.
    var id: String { playable.id + "|" + categoryId }
    var categoryKey: String { "\(kind.rawValue):\(categoryId)" }

    var playable: Playable {
        let pk: Playable.PKind
        switch kind {
        case .live: pk = .live
        case .movie: pk = .movie
        case .series: pk = url != nil ? .movie : .series
        }
        return Playable(pkind: pk, streamId: streamId, ext: ext, directURL: url, title: name,
                        artwork: logo, categoryKey: categoryKey)
    }
}

/// Something the player can open (or, for `.series`, a series to open in detail).
struct Playable: Codable, Identifiable, Hashable {
    enum PKind: String, Codable { case live, movie, episode, series }
    var pkind: PKind
    var streamId: Int?
    var ext: String?
    var directURL: String?
    var title: String
    var subtitle: String?
    var artwork: String?
    var categoryKey: String?
    var seriesKey: String?
    var seasonNum: Int?
    var episodeNum: Int?

    var id: String {
        if let s = streamId { return "\(pkind.rawValue):\(s)" }
        return "\(pkind.rawValue):\(directURL ?? "")#\(title)"
    }
}

struct Episode: Identifiable, Hashable {
    var id: Int
    var season: Int
    var num: Int
    var title: String
    var ext: String
    var plot: String?
    var image: String?

    func playable(series: Item) -> Playable {
        Playable(pkind: .episode, streamId: id, ext: ext, directURL: nil,
                 title: series.name, subtitle: tf("S%d · E%d", season, num) + (title.isEmpty ? "" : " — \(title)"),
                 artwork: image ?? series.logo, categoryKey: series.categoryKey,
                 seriesKey: series.playable.id, seasonNum: season, episodeNum: num)
    }
}

enum KayanError: LocalizedError {
    case badLogin, http(Int), empty, badURL
    var errorDescription: String? {
        switch self {
        case .badLogin: return t("The server refused this username or password.")
        case .http(let c): return tf("The server answered with error %d.", c)
        case .empty: return t("The playlist is empty or could not be read.")
        case .badURL: return t("Please check the address.")
        }
    }
}

enum Net {
    static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 30
        c.timeoutIntervalForResource = 180
        c.httpAdditionalHeaders = ["User-Agent": "Kayan/1.1 (iPhone; iOS)"]
        return URLSession(configuration: c)
    }()

    static func data(_ url: URL) async throws -> Data {
        let (d, r) = try await session.data(from: url)
        if let h = r as? HTTPURLResponse, h.statusCode >= 400 { throw KayanError.http(h.statusCode) }
        return d
    }
}

/// Providers mix numbers and strings in the same field.
enum J {
    static func str(_ v: Any?) -> String? {
        switch v {
        case let s as String: return s.isEmpty ? nil : s
        case let n as NSNumber: return n.stringValue
        default: return nil
        }
    }
    static func int(_ v: Any?) -> Int? {
        switch v {
        case let n as NSNumber: return n.intValue
        case let s as String: return Int(s.trimmingCharacters(in: .whitespaces))
        default: return nil
        }
    }
}
