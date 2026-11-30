import Foundation

struct City: Identifiable, Hashable {
    let id: String
    let en: String
    let ar: String
    let lat: Double
    let lng: Double
    let tz: String
    let method: CalcMethod
    var name: String { L10n.isArabic ? ar : en }
}

enum Cities {
    static let all: [City] = [
        City(id: "riyadh", en: "Riyadh", ar: "الرياض", lat: 24.7136, lng: 46.6753, tz: "Asia/Riyadh", method: .ummAlQura),
        City(id: "jeddah", en: "Jeddah", ar: "جدة", lat: 21.4858, lng: 39.1925, tz: "Asia/Riyadh", method: .ummAlQura),
        City(id: "makkah", en: "Makkah", ar: "مكة المكرمة", lat: 21.3891, lng: 39.8579, tz: "Asia/Riyadh", method: .ummAlQura),
        City(id: "madinah", en: "Madinah", ar: "المدينة المنورة", lat: 24.5247, lng: 39.5692, tz: "Asia/Riyadh", method: .ummAlQura),
        City(id: "dammam", en: "Dammam", ar: "الدمام", lat: 26.4207, lng: 50.0888, tz: "Asia/Riyadh", method: .ummAlQura),
        City(id: "abha", en: "Abha", ar: "أبها", lat: 18.2164, lng: 42.5053, tz: "Asia/Riyadh", method: .ummAlQura),
        City(id: "tabuk", en: "Tabuk", ar: "تبوك", lat: 28.3835, lng: 36.5662, tz: "Asia/Riyadh", method: .ummAlQura),
        City(id: "dubai", en: "Dubai", ar: "دبي", lat: 25.2048, lng: 55.2708, tz: "Asia/Dubai", method: .gulf),
        City(id: "abudhabi", en: "Abu Dhabi", ar: "أبوظبي", lat: 24.4539, lng: 54.3773, tz: "Asia/Dubai", method: .gulf),
        City(id: "doha", en: "Doha", ar: "الدوحة", lat: 25.2854, lng: 51.5310, tz: "Asia/Qatar", method: .qatar),
        City(id: "kuwait", en: "Kuwait City", ar: "الكويت", lat: 29.3759, lng: 47.9774, tz: "Asia/Kuwait", method: .kuwait),
        City(id: "manama", en: "Manama", ar: "المنامة", lat: 26.2285, lng: 50.5860, tz: "Asia/Bahrain", method: .ummAlQura),
        City(id: "muscat", en: "Muscat", ar: "مسقط", lat: 23.5880, lng: 58.3829, tz: "Asia/Muscat", method: .mwl),
        City(id: "cairo", en: "Cairo", ar: "القاهرة", lat: 30.0444, lng: 31.2357, tz: "Africa/Cairo", method: .egyptian),
        City(id: "alexandria", en: "Alexandria", ar: "الإسكندرية", lat: 31.2001, lng: 29.9187, tz: "Africa/Cairo", method: .egyptian),
        City(id: "amman", en: "Amman", ar: "عمّان", lat: 31.9454, lng: 35.9284, tz: "Asia/Amman", method: .mwl),
        City(id: "jerusalem", en: "Jerusalem", ar: "القدس", lat: 31.7683, lng: 35.2137, tz: "Asia/Jerusalem", method: .mwl),
        City(id: "beirut", en: "Beirut", ar: "بيروت", lat: 33.8938, lng: 35.5018, tz: "Asia/Beirut", method: .mwl),
        City(id: "damascus", en: "Damascus", ar: "دمشق", lat: 33.5138, lng: 36.2765, tz: "Asia/Damascus", method: .egyptian),
        City(id: "baghdad", en: "Baghdad", ar: "بغداد", lat: 33.3152, lng: 44.3661, tz: "Asia/Baghdad", method: .mwl),
        City(id: "sanaa", en: "Sanaa", ar: "صنعاء", lat: 15.3694, lng: 44.1910, tz: "Asia/Aden", method: .ummAlQura),
        City(id: "khartoum", en: "Khartoum", ar: "الخرطوم", lat: 15.5007, lng: 32.5599, tz: "Africa/Khartoum", method: .egyptian),
        City(id: "casablanca", en: "Casablanca", ar: "الدار البيضاء", lat: 33.5731, lng: -7.5898, tz: "Africa/Casablanca", method: .mwl),
        City(id: "tunis", en: "Tunis", ar: "تونس", lat: 36.8065, lng: 10.1815, tz: "Africa/Tunis", method: .mwl),
        City(id: "algiers", en: "Algiers", ar: "الجزائر", lat: 36.7538, lng: 3.0588, tz: "Africa/Algiers", method: .mwl),
        City(id: "istanbul", en: "Istanbul", ar: "إسطنبول", lat: 41.0082, lng: 28.9784, tz: "Europe/Istanbul", method: .mwl),
        City(id: "london", en: "London", ar: "لندن", lat: 51.5074, lng: -0.1278, tz: "Europe/London", method: .mwl),
        City(id: "paris", en: "Paris", ar: "باريس", lat: 48.8566, lng: 2.3522, tz: "Europe/Paris", method: .mwl),
        City(id: "berlin", en: "Berlin", ar: "برلين", lat: 52.5200, lng: 13.4050, tz: "Europe/Berlin", method: .mwl),
        City(id: "newyork", en: "New York", ar: "نيويورك", lat: 40.7128, lng: -74.0060, tz: "America/New_York", method: .isna),
        City(id: "toronto", en: "Toronto", ar: "تورونتو", lat: 43.6532, lng: -79.3832, tz: "America/Toronto", method: .isna),
        City(id: "kualalumpur", en: "Kuala Lumpur", ar: "كوالالمبور", lat: 3.1390, lng: 101.6869, tz: "Asia/Kuala_Lumpur", method: .mwl),
        City(id: "jakarta", en: "Jakarta", ar: "جاكرتا", lat: -6.2088, lng: 106.8456, tz: "Asia/Jakarta", method: .mwl),
        City(id: "karachi", en: "Karachi", ar: "كراتشي", lat: 24.8607, lng: 67.0011, tz: "Asia/Karachi", method: .karachi)
    ]
    static func city(_ id: String) -> City? { all.first { $0.id == id } }
}
