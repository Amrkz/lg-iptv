import Foundation
import CoreLocation
import UserNotifications

struct Place: Codable, Equatable {
    var lat: Double
    var lng: Double
    var tz: String
    var name: String
    var timeZone: TimeZone { TimeZone(identifier: tz) ?? .current }
}

/// Prayer settings and times. Everything is calculated on the phone; location is optional.
@MainActor final class PrayerStore: NSObject, ObservableObject, CLLocationManagerDelegate {
    static let shared = PrayerStore()
    private let d = UserDefaults.standard
    private let manager = CLLocationManager()

    @Published var cityID: String { didSet { d.set(cityID, forKey: "kayan.prayer.city") } }
    @Published var method: CalcMethod { didSet { d.set(method.rawValue, forKey: "kayan.prayer.method"); refreshNotifications() } }
    @Published var hanafi: Bool { didSet { d.set(hanafi, forKey: "kayan.prayer.hanafi"); refreshNotifications() } }
    @Published var alerts: Bool { didSet { d.set(alerts, forKey: "kayan.prayer.alerts"); refreshNotifications() } }
    @Published var autoPause: Bool { didSet { d.set(autoPause, forKey: "kayan.prayer.autopause") } }
    @Published private(set) var gps: Place? { didSet { if let g = gps, let raw = try? JSONEncoder().encode(g) { d.set(raw, forKey: "kayan.prayer.gps") } } }
    @Published private(set) var locating = false
    @Published var locationError: String?

    override init() {
        let d = UserDefaults.standard
        cityID = d.string(forKey: "kayan.prayer.city") ?? PrayerStore.defaultCity()
        method = d.string(forKey: "kayan.prayer.method").flatMap(CalcMethod.init(rawValue:))
            ?? Cities.city(d.string(forKey: "kayan.prayer.city") ?? PrayerStore.defaultCity())?.method ?? .ummAlQura
        hanafi = d.bool(forKey: "kayan.prayer.hanafi")
        alerts = d.bool(forKey: "kayan.prayer.alerts")
        autoPause = d.object(forKey: "kayan.prayer.autopause") as? Bool ?? true
        if let raw = d.data(forKey: "kayan.prayer.gps") { gps = try? JSONDecoder().decode(Place.self, from: raw) }
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
    }

    /// Best guess from the phone's time zone; the user can change it.
    private static func defaultCity() -> String {
        let tz = TimeZone.current.identifier
        return Cities.all.first { $0.tz == tz }?.id ?? "makkah"
    }

    var place: Place {
        if cityID == "gps", let g = gps { return g }
        let c = Cities.city(cityID) ?? Cities.all[0]
        return Place(lat: c.lat, lng: c.lng, tz: c.tz, name: c.name)
    }

    func setCity(_ id: String) {
        cityID = id
        if let c = Cities.city(id) { method = c.method }
        refreshNotifications()
    }

    func day(_ date: Date) -> PrayerDay {
        let p = place
        return PrayerCalculator.compute(date: date, lat: p.lat, lng: p.lng, tz: p.timeZone,
                                        method: method, hanafi: hanafi, ramadan: Hijri.isRamadan(date))
    }

    func next(after now: Date) -> (prayer: Prayer, time: Date) {
        let today = day(now)
        for p in Prayer.allCases where p.isPrayer {
            if let t = today.times[p], t > now { return (p, t) }
        }
        let tomorrow = day(now.addingTimeInterval(86400))
        return (.fajr, tomorrow.times[.fajr] ?? now)
    }

    /// The prayer whose time fell between two ticks of the player (used for auto-pause).
    func prayerStarted(between a: Date, and b: Date) -> Prayer? {
        guard b > a, b.timeIntervalSince(a) < 120 else { return nil }
        let today = day(b)
        for p in Prayer.allCases where p.isPrayer {
            if let t = today.times[p], t > a, t <= b { return p }
        }
        return nil
    }

    /// Iftar = Maghrib, Suhoor ends at Fajr. Only during Ramadan.
    func ramadanCountdown(now: Date) -> (title: String, target: Date, fastStart: Date, fastEnd: Date)? {
        guard Hijri.isRamadan(now) else { return nil }
        let today = day(now)
        guard let fajr = today.times[.fajr], let maghrib = today.times[.maghrib] else { return nil }
        if now < fajr { return (t("Suhoor ends in"), fajr, fajr, maghrib) }
        if now < maghrib { return (t("Iftar in"), maghrib, fajr, maghrib) }
        let tomorrow = day(now.addingTimeInterval(86400))
        let nf = tomorrow.times[.fajr] ?? now
        return (t("Suhoor ends in"), nf, nf, tomorrow.times[.maghrib] ?? nf)
    }

    // MARK: alerts

    func enableAlerts(_ on: Bool) async {
        if on {
            let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
            alerts = granted
        } else {
            alerts = false
        }
    }

    func refreshNotifications() {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()
        guard alerts else { return }
        let now = Date()
        let name = place.name
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = .current
        for offset in 0..<3 {
            let dayTimes = day(now.addingTimeInterval(Double(offset) * 86400))
            for p in Prayer.allCases where p.isPrayer {
                guard let time = dayTimes.times[p], time > now else { continue }
                let content = UNMutableNotificationContent()
                content.title = tf("Time for %@ prayer", p.title)
                content.body = name
                content.sound = .default
                let comps = cal.dateComponents([.year, .month, .day, .hour, .minute], from: time)
                let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)
                center.add(UNNotificationRequest(identifier: "prayer-\(p.rawValue)-\(Int(time.timeIntervalSince1970))", content: content, trigger: trigger))
            }
        }
    }

    // MARK: location (optional)

    func useMyLocation() {
        locationError = nil
        locating = true
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .denied, .restricted:
            locating = false
            locationError = t("Location is off for Kayan. Pick your city from the list, or allow location in Settings.")
        default: manager.requestLocation()
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        let status = m.authorizationStatus
        Task { @MainActor in
            guard self.locating else { return }
            if status == .authorizedWhenInUse || status == .authorizedAlways { self.manager.requestLocation() }
            else if status == .denied || status == .restricted {
                self.locating = false
                self.locationError = t("Location is off for Kayan. Pick your city from the list, or allow location in Settings.")
            }
        }
    }

    nonisolated func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let loc = locations.last else { return }
        Task { @MainActor in await self.apply(loc) }
    }

    nonisolated func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in
            self.locating = false
            self.locationError = t("Could not find your location. Pick your city from the list.")
        }
    }

    private func apply(_ loc: CLLocation) async {
        let marks = try? await CLGeocoder().reverseGeocodeLocation(loc)
        let name = marks?.first?.locality ?? t("My location")
        gps = Place(lat: loc.coordinate.latitude, lng: loc.coordinate.longitude, tz: TimeZone.current.identifier, name: name)
        cityID = "gps"
        locating = false
        refreshNotifications()
    }
}
