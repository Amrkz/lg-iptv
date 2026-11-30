# Kayan for iPhone — native app (1.1.0)

A from-scratch SwiftUI + AVKit iPhone app that replaces the Capacitor wrapper in `ios-app/` for the App Store
(bundle id `com.amrkz.kayaniptv`, team `PK946N7D6L`, version **1.1.0 (10)**, iOS 16+, iPhone only).
No third-party SDKs or Swift packages; no template code. The LG/Android web app is unchanged.

## What it does
- **Your own provider**: Xtream Codes (server, username, password) or an M3U playlist link. Live TV, Movies and
  Series (seasons and episodes from Xtream). The password / playlist link is kept in the iOS **Keychain**.
- **Search** across channels, movies and series with Arabic normalisation (أ/إ/آ/ا, ة/ه, ى/ي, harakat, tatweel,
  Arabic-Indic digits, the "ال" prefix). **Favorites**, **Continue watching** (resume position), recent channels.
- **Player**: AVKit (touch controls, scrubbing, **picture-in-picture**, **AirPlay**), portrait layout with channel list
  and next/previous channel, full-screen landscape. Plays HLS/MP4 (raw `.ts` and MKV need an HLS link from the provider).
- **Prayer & Ramadan guide** (calculated on the phone, no network): next prayer and countdown, Hijri date
  (Umm al-Qura calendar), 34 cities in Arabic/English or optional GPS, 8 calculation methods, Hanafi Asr,
  optional prayer-time **alerts**, and **auto-pause** of the video at prayer time. During Ramadan: day number,
  **Iftar / Suhoor countdown** with fasting progress, and a **Ramadan series tracker** (episode per night,
  ticks itself when you finish 80% of a tracked series' episode). Outside Ramadan: "Ramadan starts in N days".
- **Family profiles**: "Who's watching?" picker, a 4-digit **PIN per profile** (salted SHA-256 in the Keychain),
  **kids mode** limited to the categories a parent allows (with "pick kids categories for me"), and a
  **daily viewing limit** that stops the player and locks the profile when the time is used up.
- **Arabic and English** everywhere (`App/L10n.swift`, 174 strings), switchable in-app; Arabic is fully right-to-left,
  including UIKit tab and navigation bars. Home-screen name: "كيان" in Arabic, "Kayan" in English.
- `PrivacyInfo.xcprivacy`: no tracking, no collected data, UserDefaults reason CA92.1.

## Layout
```
ios-native/
  KayanNative.xcodeproj      Xcode 16 project (synchronized folder; new files in Kayan/ are picked up automatically)
  Kayan-Info.plist
  build.sh                   sim | archive | shots | all   (never uploads)
  scripts/screenshots.sh     simulator screenshots with demo data (DEBUG only)
  Kayan/
    App/       KayanApp, AppModel (account, language, RTL), L10n (Arabic table), Theme, DemoContent (#if DEBUG)
    Data/      Models, XtreamClient, M3U, Library (catalog + cache + kids filter + search), ArabicSearch, Keychain
    Prayer/    PrayerCalculator (+ Hijri), Cities, PrayerStore (settings, location, alerts)
    Profiles/  ProfileStore (profiles, PIN, favorites, progress, usage, Ramadan tracker), ProfileViews
    Player/    PlayerController (+ PlayerHub), PlayerScreen (AVPlayerViewController, AirPlay, prayer/time-up overlays)
    Views/     MainTabs, HomeView, BrowseView (+ movie/series detail, search), GuideView, LoginView, SettingsView, Components
    Resources/ PrivacyInfo.xcprivacy, en/ar InfoPlist.strings
    Assets.xcassets  AppIcon (same art as the existing Kayan icon), Logo, AccentColor
```

## Build
```
bash ios-native/build.sh sim       # simulator build
bash ios-native/build.sh archive   # signed archive -> ~/Developer/kayan-native-archive/Kayan-1.1.0-10.xcarchive
```
Upload only with Amr's explicit OK (Xcode Organizer → Distribute App).

## Screenshots
`store/ios-native-screenshots/6.9/` (1320×2868, iPhone 16 Pro Max) and `6.5/` (1242×2688, iPhone 11 Pro Max), Arabic,
portrait. They use the DEBUG demo (`-KayanDemo 1`): a built-in playlist of public test streams (Big Buck Bunny,
Tears of Steel — Blender open movies; Apple bipbop), demo profiles "أحمد" and kids "سارة", Riyadh, and the clock set to
20 Feb 2027 16:40 (13 Ramadan 1448) so the Iftar countdown shows. The demo code is not compiled into Release.
