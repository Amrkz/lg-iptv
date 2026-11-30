import Foundation

/// Search that treats أ/إ/آ/ا, ة/ه, ى/ي, harakat, tatweel, Arabic-Indic digits and the "ال" prefix as equal.
enum ArabicSearch {
    static func normalize(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for u in s.lowercased().unicodeScalars {
            switch u.value {
            case 0x064B...0x065F, 0x0670, 0x06D6...0x06ED, 0x0640:
                continue
            case 0x0622, 0x0623, 0x0625, 0x0671:
                out.append(Unicode.Scalar(0x0627)!)
            case 0x0629:
                out.append(Unicode.Scalar(0x0647)!)
            case 0x0649, 0x0626, 0x06CC:
                out.append(Unicode.Scalar(0x064A)!)
            case 0x0624:
                out.append(Unicode.Scalar(0x0648)!)
            case 0x06A9:
                out.append(Unicode.Scalar(0x0643)!)
            case 0x0660...0x0669:
                out.append(Unicode.Scalar(u.value - 0x0660 + 48)!)
            case 0x06F0...0x06F9:
                out.append(Unicode.Scalar(u.value - 0x06F0 + 48)!)
            default:
                out.append(u)
            }
        }
        let folded = String(out).folding(options: [.diacriticInsensitive, .widthInsensitive], locale: nil)
        var result = ""
        var lastSpace = true
        for ch in folded {
            if ch.isLetter || ch.isNumber {
                result.append(ch); lastSpace = false
            } else if !lastSpace {
                result.append(" "); lastSpace = true
            }
        }
        return result.trimmingCharacters(in: .whitespaces)
    }

    static func stripAl(_ w: Substring) -> Substring {
        if w.hasPrefix("ال") && w.count > 3 { return w.dropFirst(2) }
        if w.hasPrefix("al") && w.count > 4 { return w.dropFirst(2) }
        return w
    }

    static func tokens(_ q: String) -> [String] {
        normalize(q).split(separator: " ").map { String(stripAl($0)) }.filter { !$0.isEmpty }
    }

    /// nil = no match; higher = better.
    static func score(_ hay: String, _ tokens: [String]) -> Int? {
        guard !tokens.isEmpty else { return nil }
        let words = hay.split(separator: " ")
        var score = 0
        for tk in tokens {
            if hay.hasPrefix(tk) { score += 4 }
            else if words.contains(where: { $0.hasPrefix(tk) || stripAl($0).hasPrefix(tk) }) { score += 3 }
            else if hay.contains(tk) { score += 1 }
            else { return nil }
        }
        if words.count == tokens.count { score += 1 }
        return score
    }
}
