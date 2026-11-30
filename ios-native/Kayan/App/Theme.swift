import SwiftUI

enum Theme {
    static let accent = Color(red: 0.16, green: 0.72, blue: 0.64)
    static let gold = Color(red: 0.95, green: 0.76, blue: 0.36)
    static let night = Color(red: 0.05, green: 0.07, blue: 0.12)
    static let card = Color.white.opacity(0.07)
    static let avatarColors: [Color] = [
        Color(red: 0.16, green: 0.72, blue: 0.64), Color(red: 0.36, green: 0.46, blue: 0.95),
        Color(red: 0.93, green: 0.45, blue: 0.35), Color(red: 0.86, green: 0.42, blue: 0.78),
        Color(red: 0.95, green: 0.70, blue: 0.25), Color(red: 0.40, green: 0.75, blue: 0.35)
    ]
    static func avatarColor(_ i: Int) -> Color { avatarColors[abs(i) % avatarColors.count] }

    /// Stable gradient for items without artwork (hashValue is random per launch, so sum the scalars).
    static func gradient(for title: String) -> LinearGradient {
        let seed = title.unicodeScalars.reduce(0) { $0 &+ Int($1.value) }
        let a = avatarColors[seed % avatarColors.count]
        let b = avatarColors[(seed / 7 + 2) % avatarColors.count]
        return LinearGradient(colors: [a.opacity(0.85), b.opacity(0.55)], startPoint: .topLeading, endPoint: .bottomTrailing)
    }
}

struct CardBackground: ViewModifier {
    func body(content: Content) -> some View {
        content.padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

extension View {
    func card() -> some View { modifier(CardBackground()) }
}

enum Fmt {
    static func countdown(_ seconds: TimeInterval) -> String {
        let s = max(0, Int(seconds))
        return String(format: "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60)
    }
    static func minutes(_ seconds: TimeInterval) -> String {
        let m = max(0, Int((seconds / 60).rounded(.up)))
        if m >= 60 { return tf("%d h %d min", m / 60, m % 60) }
        return tf("%d min", m)
    }
    static func time(_ d: Date, tz: TimeZone = .current) -> String {
        let f = DateFormatter()
        f.locale = L10n.current.locale
        f.timeZone = tz
        f.timeStyle = .short
        f.dateStyle = .none
        return f.string(from: d)
    }
    static func gregorian(_ d: Date, tz: TimeZone = .current) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = L10n.current.locale
        f.timeZone = tz
        f.setLocalizedDateFormatFromTemplate("EEEEdMMMMy")
        return f.string(from: d)
    }
}
