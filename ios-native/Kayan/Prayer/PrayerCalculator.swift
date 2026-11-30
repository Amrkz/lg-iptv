import Foundation

enum Prayer: String, CaseIterable, Codable, Identifiable {
    case fajr, sunrise, dhuhr, asr, maghrib, isha
    var id: String { rawValue }
    var isPrayer: Bool { self != .sunrise }
    var title: String {
        switch self {
        case .fajr: return t("Fajr")
        case .sunrise: return t("Sunrise")
        case .dhuhr: return t("Dhuhr")
        case .asr: return t("Asr")
        case .maghrib: return t("Maghrib")
        case .isha: return t("Isha")
        }
    }
    var icon: String {
        switch self {
        case .fajr: return "sun.haze"
        case .sunrise: return "sunrise"
        case .dhuhr: return "sun.max"
        case .asr: return "sun.min"
        case .maghrib: return "sunset"
        case .isha: return "moon.stars"
        }
    }
}

enum CalcMethod: String, CaseIterable, Codable, Identifiable {
    case ummAlQura, mwl, egyptian, isna, karachi, gulf, kuwait, qatar
    var id: String { rawValue }
    var title: String {
        switch self {
        case .ummAlQura: return t("Umm al-Qura (Makkah)")
        case .mwl: return t("Muslim World League")
        case .egyptian: return t("Egyptian Authority")
        case .isna: return t("North America (ISNA)")
        case .karachi: return t("Karachi University")
        case .gulf: return t("Gulf region")
        case .kuwait: return t("Kuwait")
        case .qatar: return t("Qatar")
        }
    }
    var fajrAngle: Double {
        switch self {
        case .ummAlQura: return 18.5
        case .mwl: return 18
        case .egyptian: return 19.5
        case .isna: return 15
        case .karachi: return 18
        case .gulf: return 19.5
        case .kuwait: return 18
        case .qatar: return 18
        }
    }
    /// Either an angle or a fixed number of minutes after Maghrib.
    func isha(ramadan: Bool) -> (angle: Double?, minutes: Double?) {
        switch self {
        case .ummAlQura: return (nil, ramadan ? 120 : 90)
        case .mwl: return (17, nil)
        case .egyptian: return (17.5, nil)
        case .isna: return (15, nil)
        case .karachi: return (18, nil)
        case .gulf: return (nil, 90)
        case .kuwait: return (17.5, nil)
        case .qatar: return (nil, 90)
        }
    }
}

struct PrayerDay {
    var times: [Prayer: Date]
}

/// On-device prayer time calculation (standard solar-position method, as used by PrayTimes.org).
enum PrayerCalculator {
    private static func rad(_ d: Double) -> Double { d * .pi / 180 }
    private static func deg(_ r: Double) -> Double { r * 180 / .pi }
    private static func fix(_ a: Double, _ b: Double) -> Double { let x = a - b * floor(a / b); return x < 0 ? x + b : x }

    private static func julian(_ y: Int, _ m: Int, _ d: Int) -> Double {
        var y = y, m = m
        if m <= 2 { y -= 1; m += 12 }
        let a = floor(Double(y) / 100)
        let b = 2 - a + floor(a / 4)
        return floor(365.25 * Double(y + 4716)) + floor(30.6001 * Double(m + 1)) + Double(d) + b - 1524.5
    }

    private static func sun(_ jd: Double) -> (decl: Double, eqt: Double) {
        let D = jd - 2451545.0
        let g = fix(357.529 + 0.98560028 * D, 360)
        let q = fix(280.459 + 0.98564736 * D, 360)
        let L = fix(q + 1.915 * sin(rad(g)) + 0.020 * sin(rad(2 * g)), 360)
        let e = 23.439 - 0.00000036 * D
        let ra = fix(deg(atan2(cos(rad(e)) * sin(rad(L)), cos(rad(L)))) / 15, 24)
        let eqt = q / 15 - ra
        let decl = deg(asin(sin(rad(e)) * sin(rad(L))))
        return (decl, eqt)
    }

    static func compute(date: Date, lat: Double, lng: Double, tz: TimeZone, method: CalcMethod, hanafi: Bool, ramadan: Bool) -> PrayerDay {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let c = cal.dateComponents([.year, .month, .day], from: date)
        let start = cal.startOfDay(for: date)
        let offset = Double(tz.secondsFromGMT(for: start.addingTimeInterval(12 * 3600))) / 3600
        let jd = julian(c.year ?? 2000, c.month ?? 1, c.day ?? 1) - lng / (15 * 24)

        func midday(_ t: Double) -> Double { fix(12 - sun(jd + t / 24).eqt, 24) }
        func angleTime(_ angle: Double, _ t: Double, before: Bool) -> Double? {
            let decl = sun(jd + t / 24).decl
            let x = (-sin(rad(angle)) - sin(rad(decl)) * sin(rad(lat))) / (cos(rad(decl)) * cos(rad(lat)))
            guard x >= -1, x <= 1 else { return nil }
            let h = deg(acos(x)) / 15
            return midday(t) + (before ? -h : h)
        }
        func asrTime(_ t: Double) -> Double? {
            let decl = sun(jd + t / 24).decl
            let factor: Double = hanafi ? 2 : 1
            let g = -deg(atan(1 / (factor + tan(rad(abs(lat - decl))))))
            return angleTime(g, t, before: false)
        }

        let dhuhr = midday(12)
        let sunrise = angleTime(0.833, 6, before: true) ?? (dhuhr - 6)
        let maghrib = angleTime(0.833, 18, before: false) ?? (dhuhr + 6)
        let night = 24 - (maghrib - sunrise)
        var fajr = angleTime(method.fajrAngle, 5, before: true) ?? (sunrise - night / 7)
        if sunrise - fajr > night / 2 { fajr = sunrise - night / 7 }
        let asr = asrTime(13) ?? (dhuhr + 3)
        let ishaRule = method.isha(ramadan: ramadan)
        var isha: Double
        if let m = ishaRule.minutes { isha = maghrib + m / 60 }
        else { isha = angleTime(ishaRule.angle ?? 17, 18, before: false) ?? (maghrib + night / 7) }
        if ishaRule.minutes == nil, isha - maghrib > night / 2 { isha = maghrib + night / 7 }

        let shift = offset - lng / 15
        func toDate(_ h: Double) -> Date {
            let mins = ((h + shift) * 60).rounded()
            return start.addingTimeInterval(mins * 60)
        }
        return PrayerDay(times: [
            .fajr: toDate(fajr), .sunrise: toDate(sunrise), .dhuhr: toDate(dhuhr),
            .asr: toDate(asr), .maghrib: toDate(maghrib), .isha: toDate(isha)
        ])
    }
}

enum Hijri {
    static var calendar: Calendar {
        var c = Calendar(identifier: .islamicUmmAlQura)
        c.timeZone = .current
        return c
    }
    static func comps(_ d: Date) -> DateComponents { calendar.dateComponents([.year, .month, .day], from: d) }
    static func year(_ d: Date) -> Int { comps(d).year ?? 0 }
    static func isRamadan(_ d: Date) -> Bool { comps(d).month == 9 }
    static func ramadanDay(_ d: Date) -> Int? { let c = comps(d); return c.month == 9 ? c.day : nil }

    static func string(_ d: Date) -> String {
        let f = DateFormatter()
        f.calendar = calendar
        f.locale = L10n.current.locale
        f.setLocalizedDateFormatFromTemplate("dMMMMy")
        return f.string(from: d) + (L10n.isArabic ? " هـ" : " AH")
    }

    static func nextRamadanStart(after d: Date) -> Date? {
        let c = comps(d)
        var y = c.year ?? 0
        if (c.month ?? 0) >= 9 { y += 1 }
        return calendar.date(from: DateComponents(year: y, month: 9, day: 1))
    }
}
