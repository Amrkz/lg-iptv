#if DEBUG
import Foundation

/// DEBUG-only demo used for simulator screenshots. Not compiled into Release/App Store builds.
/// Launch arguments: -KayanDemo 1 -KayanLang ar -KayanDemoProfile kids|adult -KayanDemoTab 0-4
///                   -KayanDemoDate 2027-02-20T16:40:00+03:00 -KayanDemoCity riyadh -KayanDemoPlay 1
/// Videos are Blender Foundation open movies (CC BY) and Apple's public test stream.
enum DemoContent {
    static func arg(_ k: String) -> String? { UserDefaults.standard.string(forKey: k) }
    static var initialTab: Int { Int(arg("KayanDemoTab") ?? "") ?? 0 }
    private static var didAutoplay = false

    static let kidsCategories: Set<String> = ["live:m3u:أطفال", "movie:m3u:أطفال", "series:m3u:أطفال"]
    static let trackedSeries: [(String, Int)] = [("الحارة القديمة", 12), ("بيت العائلة", 11), ("طريق الصحراء", 9)]

    @MainActor static func applyLaunchArguments() {
        if let d = arg("KayanDemoDate"), let date = ISO8601DateFormatter().date(from: d) {
            AppClock.offset = date.timeIntervalSinceNow
        }
        if let l = arg("KayanLang"), let lang = AppLanguage(rawValue: l) { AppModel.shared.language = lang }
        guard arg("KayanDemo") == "1" else { return }
        AppModel.shared.signIn(Account(type: .m3u, server: "demo", username: "", name: "Demo"), secret: "demo://kayan")
        ProfileStore.shared.seedDemo(kids: arg("KayanDemoProfile") == "kids")
        if let c = arg("KayanDemoCity") { PrayerStore.shared.setCity(c) }
        PrayerStore.shared.autoPause = true
    }

    @MainActor static func autoplayIfNeeded() {
        guard arg("KayanDemoPlay") == "1", !didAutoplay, !Library.shared.isEmpty else { return }
        let target = arg("KayanDemoPlayKind") == "live" ? Kind.live : Kind.movie
        guard let item = Library.shared.visibleItems(target, category: nil, profiles: ProfileStore.shared).first else { return }
        didAutoplay = true
        PlayerHub.shared.play(item.playable)
    }

    // Public test streams that play in AVPlayer: Big Buck Bunny (Mux), Tears of Steel (Unified Streaming), Apple bipbop.
    private static let hlsBBB = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"
    private static let tears = "https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8"
    private static let bipbop = "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8"
    private static let bbb = hlsBBB
    private static let elephants = tears
    private static let sintel = tears

    static var playlist: String {
        var s = "#EXTM3U\n"
        func add(_ name: String, _ group: String, _ url: String, _ type: String) {
            s += "#EXTINF:-1 tvg-type=\"\(type)\" group-title=\"\(group)\",\(name)\n\(url)\n"
        }
        add("قناة المغامرات الصغيرة", "أطفال", hlsBBB, "live")
        add("عالم الكرتون", "أطفال", hlsBBB, "live")
        add("براعم الغابة", "أطفال", hlsBBB, "live")
        add("أخبار اليوم", "أخبار", bipbop, "live")
        add("نشرة الخليج", "أخبار", bipbop, "live")
        add("العالم الآن", "أخبار", bipbop, "live")
        add("رحلات وثائقية", "وثائقي", bipbop, "live")
        add("عالم الطبيعة", "وثائقي", hlsBBB, "live")
        add("أمسيات رمضان", "رمضان", bipbop, "live")
        add("رياضة ١", "رياضة", bipbop, "live")
        add("الأرنب الكبير", "أطفال", bbb, "movie")
        add("حلم الفيل", "أطفال", elephants, "movie")
        add("سينتل", "مغامرات", sintel, "movie")
        add("دموع الفولاذ", "مغامرات", tears, "movie")
        add("مغامرة في الغابة", "أطفال", bbb, "movie")
        add("الحارة القديمة · الحلقة ١", "دراما", sintel, "series")
        add("بيت العائلة · الحلقة ١", "دراما", tears, "series")
        add("طريق الصحراء · الحلقة ١", "دراما", elephants, "series")
        add("حكايات الأرنب · الحلقة ١", "أطفال", bbb, "series")
        return s
    }
}
#endif
