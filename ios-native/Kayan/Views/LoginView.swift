import SwiftUI

struct LoginView: View {
    @EnvironmentObject var app: AppModel
    @State private var type: LoginType = .xtream
    @State private var server = ""
    @State private var username = ""
    @State private var password = ""
    @State private var playlist = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Image("Logo").resizable().scaledToFit().frame(width: 72, height: 72)
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        Text(t("Welcome to Kayan")).font(.title.bold())
                        Text(t("Kayan plays the TV service you already subscribe to. It has no channels of its own: sign in with the details your provider gave you."))
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 6)
                    Picker(t("Language"), selection: $app.language) {
                        Text("العربية").tag(AppLanguage.ar)
                        Text("English").tag(AppLanguage.en)
                    }
                    .pickerStyle(.segmented)
                }
                Section {
                    Picker(t("Login type"), selection: $type) {
                        Text(t("Xtream Codes")).tag(LoginType.xtream)
                        Text(t("M3U playlist")).tag(LoginType.m3u)
                    }
                    .pickerStyle(.segmented)
                    if type == .xtream {
                        TextField(t("Server address"), text: $server).keyboardType(.URL)
                        TextField(t("Username"), text: $username)
                        SecureField(t("Password"), text: $password)
                    } else {
                        TextField(t("Playlist link (http…/.m3u)"), text: $playlist).keyboardType(.URL)
                    }
                } footer: {
                    Text(t("Your password is saved only in this iPhone's Keychain."))
                }
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                if let error {
                    Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
                }
                Section {
                    Button { Task { await signIn() } } label: {
                        HStack { Spacer(); if busy { ProgressView() } else { Text(t("Sign in")).bold() }; Spacer() }
                    }
                    .disabled(busy || !canSubmit)
                }
            }
            .navigationTitle(t("Sign in"))
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var canSubmit: Bool {
        type == .xtream ? !(server.isEmpty || username.isEmpty || password.isEmpty) : !playlist.isEmpty
    }

    private func signIn() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            if type == .xtream {
                let s = XtreamClient.normalize(server: server)
                let u = username.trimmingCharacters(in: .whitespaces)
                try await XtreamClient(server: s, user: u, pass: password).login()
                app.signIn(Account(type: .xtream, server: s, username: u, name: URL(string: s)?.host ?? s), secret: password)
            } else {
                var link = playlist.trimmingCharacters(in: .whitespacesAndNewlines)
                if !link.lowercased().hasPrefix("http") { link = "http://" + link }
                guard let url = URL(string: link) else { throw KayanError.badURL }
                _ = try await M3U.load(url)
                app.signIn(Account(type: .m3u, server: url.host ?? "", username: "", name: url.host ?? t("Playlist")), secret: link)
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
