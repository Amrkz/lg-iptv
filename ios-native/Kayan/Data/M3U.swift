import Foundation

enum M3U {
    static func load(_ url: URL) async throws -> ([Category], [Item]) {
        let text: String
        #if DEBUG
        if url.scheme == "demo" {
            return parse(DemoContent.playlist)
        }
        #endif
        if url.isFileURL {
            text = try String(contentsOf: url, encoding: .utf8)
        } else {
            text = String(decoding: try await Net.data(url), as: UTF8.self)
        }
        let r = parse(text)
        if r.1.isEmpty { throw KayanError.empty }
        return r
    }

    static func attr(_ name: String, in line: String) -> String? {
        guard let r = line.range(of: name + "=\"") else { return nil }
        let rest = line[r.upperBound...]
        guard let end = rest.firstIndex(of: "\"") else { return nil }
        let v = String(rest[..<end]).trimmingCharacters(in: .whitespaces)
        return v.isEmpty ? nil : v
    }

    static func kind(for url: String, hint: String?) -> Kind {
        switch hint?.lowercased() {
        case "movie", "movies", "vod": return .movie
        case "series", "show": return .series
        case "live": return .live
        default: break
        }
        let l = url.lowercased()
        if l.contains("/movie/") { return .movie }
        if l.contains("/series/") { return .series }
        let path = URL(string: url)?.path.lowercased() ?? l
        for e in [".mp4", ".mkv", ".mov", ".avi", ".m4v"] where path.hasSuffix(e) { return .movie }
        return .live
    }

    static func parse(_ text: String) -> ([Category], [Item]) {
        var cats: [String: Category] = [:]
        var order: [String] = []
        var items: [Item] = []
        var pending: (name: String, logo: String?, group: String, hint: String?)?
        var groupOverride: String?
        var counter = 0

        for raw in text.split(whereSeparator: \.isNewline) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            if line.hasPrefix("#EXTINF") {
                var name = ""
                let searchStart = line.lastIndex(of: "\"") ?? line.startIndex
                if let comma = line[searchStart...].firstIndex(of: ",") {
                    name = String(line[line.index(after: comma)...]).trimmingCharacters(in: .whitespaces)
                }
                pending = (name.isEmpty ? (attr("tvg-name", in: line) ?? "—") : name,
                           attr("tvg-logo", in: line),
                           attr("group-title", in: line) ?? t("Other"),
                           attr("tvg-type", in: line))
                groupOverride = nil
            } else if line.hasPrefix("#EXTGRP:") {
                groupOverride = String(line.dropFirst(8)).trimmingCharacters(in: .whitespaces)
            } else if !line.hasPrefix("#"), let p = pending {
                let k = kind(for: line, hint: p.hint)
                let group = groupOverride ?? p.group
                let catID = "m3u:" + group
                let key = "\(k.rawValue):\(catID)"
                if cats[key] == nil { cats[key] = Category(id: catID, name: group, kind: k); order.append(key) }
                counter += 1
                var it = Item(kind: k, streamId: nil, name: p.name, logo: p.logo, categoryId: catID,
                              ext: nil, url: line, plot: nil, rating: nil)
                it.search = ArabicSearch.normalize(p.name)
                items.append(it)
                pending = nil
            }
        }
        return (order.compactMap { cats[$0] }, items)
    }
}
