import SwiftUI

struct SettingsView: View {
    @EnvironmentObject var app: AppModel
    @EnvironmentObject var library: Library
    @EnvironmentObject var profiles: ProfileStore
    @State private var confirmSignOut = false

    var body: some View {
        Form {
            Section(t("Language")) {
                Picker(t("Language"), selection: $app.language) {
                    Text("العربية").tag(AppLanguage.ar)
                    Text("English").tag(AppLanguage.en)
                }
                .pickerStyle(.segmented)
            }
            Section(t("Account")) {
                if let a = app.account {
                    LabeledContent(t("Type"), value: a.type == .xtream ? t("Xtream Codes") : t("M3U playlist"))
                    LabeledContent(t("Server"), value: a.name)
                    if !a.username.isEmpty { LabeledContent(t("Username"), value: a.username) }
                }
                if let d = library.updatedAt {
                    LabeledContent(t("Updated"), value: d.formatted(date: .abbreviated, time: .shortened))
                }
                Button { Task { await library.loadAll(force: true) } } label: {
                    HStack { Label(t("Reload playlist"), systemImage: "arrow.clockwise"); Spacer(); if library.isLoading { ProgressView() } }
                }
                Button(t("Sign out"), role: .destructive) { confirmSignOut = true }
            }
            Section(t("Family")) {
                NavigationLink { ProfilesView() } label: { Label(t("Profiles and kids mode"), systemImage: "person.2.fill") }
            }
            Section(t("Prayer & Ramadan")) {
                NavigationLink { PrayerSettingsView() } label: { Label(t("Prayer settings"), systemImage: "moon.stars") }
            }
            Section(t("About")) {
                LabeledContent(t("Version"), value: "\(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "") (\(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""))")
                Link(destination: URL(string: "https://amrkz.github.io/lg-iptv/")!) { Label(t("Privacy policy"), systemImage: "hand.raised") }
                Text(t("Kayan collects nothing. Favorites, progress, profiles and prayer settings stay on this iPhone."))
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
        .navigationTitle(t("Settings"))
        .confirmationDialog(t("Sign out of this provider?"), isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button(t("Sign out"), role: .destructive) { app.signOut() }
        }
    }
}
