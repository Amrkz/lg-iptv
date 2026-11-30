import Foundation
import UIKit

enum AppClock {
    /// Only changed by DEBUG demo launch arguments (used for screenshots).
    static var offset: TimeInterval = 0
    static func now() -> Date { Date().addingTimeInterval(offset) }
}

enum LoginType: String, Codable { case xtream, m3u }

/// Non-secret part of the login. The password (Xtream) or the playlist URL (M3U) lives in the Keychain.
struct Account: Codable, Equatable, Hashable {
    var type: LoginType
    var server: String
    var username: String
    var name: String
    var cacheID: String { "\(type.rawValue)|\(server)|\(username)" }
}

enum Provider {
    case xtream(XtreamClient)
    case m3u(URL)
}

@MainActor final class AppModel: ObservableObject {
    static let shared = AppModel()
    private let secretKey = "kayan.secret"

    @Published var language: AppLanguage {
        didSet {
            L10n.current = language
            AppModel.applyDirection(language)
            UserDefaults.standard.set(language.rawValue, forKey: "kayan.lang")
        }
    }
    @Published private(set) var account: Account?

    init() {
        let saved = UserDefaults.standard.string(forKey: "kayan.lang").flatMap(AppLanguage.init(rawValue:))
        let system: AppLanguage = (Locale.preferredLanguages.first ?? "en").hasPrefix("ar") ? .ar : .en
        let lang = saved ?? system
        language = lang
        L10n.current = lang
        AppModel.applyDirection(lang)
        if let raw = UserDefaults.standard.data(forKey: "kayan.account"),
           let a = try? JSONDecoder().decode(Account.self, from: raw),
           Keychain.get(secretKey) != nil {
            account = a
        }
    }

    /// UIKit parts (tab bar, navigation bars, lists) follow this, so Arabic is fully right-to-left
    /// even when the phone itself is set to English. The view tree is rebuilt on change (`.id(language)`).
    static func applyDirection(_ lang: AppLanguage) {
        UIView.appearance().semanticContentAttribute = lang == .ar ? .forceRightToLeft : .forceLeftToRight
    }

    func signIn(_ a: Account, secret: String) {
        Keychain.set(secret, for: secretKey)
        if let raw = try? JSONEncoder().encode(a) { UserDefaults.standard.set(raw, forKey: "kayan.account") }
        Library.shared.reset()
        account = a
    }

    func signOut() {
        PlayerHub.shared.close(force: true)
        Keychain.set(nil, for: secretKey)
        UserDefaults.standard.removeObject(forKey: "kayan.account")
        Library.shared.reset()
        account = nil
    }

    var provider: Provider? {
        guard let a = account, let secret = Keychain.get(secretKey) else { return nil }
        switch a.type {
        case .xtream: return .xtream(XtreamClient(server: a.server, user: a.username, pass: secret))
        case .m3u: return URL(string: secret).map { .m3u($0) }
        }
    }

    func streamURL(for p: Playable) -> URL? {
        if let d = p.directURL { return URL(string: d) }
        if case .xtream(let c) = provider { return c.streamURL(p) }
        return nil
    }
}
