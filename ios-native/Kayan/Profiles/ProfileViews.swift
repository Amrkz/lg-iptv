import SwiftUI

struct ProfilePickerView: View {
    @EnvironmentObject var profiles: ProfileStore
    @State private var pinFor: Profile?

    var body: some View {
        VStack(spacing: 28) {
            Spacer()
            Text(t("Who's watching?")).font(.largeTitle.bold())
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 20)], spacing: 24) {
                ForEach(profiles.profiles) { p in
                    Button {
                        if p.hasPIN { pinFor = p } else { profiles.select(p) }
                    } label: {
                        VStack(spacing: 10) {
                            AvatarView(profile: p, size: 96)
                                .overlay(alignment: .bottomTrailing) {
                                    if p.hasPIN {
                                        Image(systemName: "lock.fill").font(.caption).padding(6).background(.black.opacity(0.6), in: Circle()).padding(4)
                                    }
                                }
                            Text(p.name).font(.headline)
                            if p.isKids {
                                Text(t("Kids")).font(.caption.bold()).padding(.horizontal, 8).padding(.vertical, 2)
                                    .background(Theme.gold, in: Capsule()).foregroundStyle(.black)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 32)
            Spacer()
        }
        .sheet(item: $pinFor) { p in
            PinPadView(title: tf("Enter the PIN for %@", p.name)) { pin in
                guard profiles.verifyPIN(pin, for: p) else { return false }
                pinFor = nil
                profiles.select(p)
                return true
            }
            .kayanEnvironment()
            .presentationDetents([.medium, .large])
        }
    }
}

/// Four-digit PIN pad. `onComplete` returns false to shake and clear.
struct PinPadView: View {
    let title: String
    var onComplete: (String) -> Bool
    @State private var pin = ""
    @State private var wrong = false

    var body: some View {
        VStack(spacing: 22) {
            Text(title).font(.title3.bold()).multilineTextAlignment(.center).padding(.top, 24)
            HStack(spacing: 16) {
                ForEach(0..<4, id: \.self) { i in
                    Circle().fill(i < pin.count ? Theme.accent : Color.white.opacity(0.2)).frame(width: 16, height: 16)
                }
            }
            .offset(x: wrong ? 8 : 0)
            .animation(wrong ? .default.repeatCount(3, autoreverses: true).speed(4) : .default, value: wrong)
            if wrong { Text(t("Wrong PIN, try again")).font(.footnote).foregroundStyle(.red) }
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(80), spacing: 16), count: 3), spacing: 14) {
                ForEach(["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"], id: \.self) { k in
                    if k.isEmpty {
                        Color.clear.frame(height: 64)
                    } else {
                        Button { press(k) } label: {
                            Text(k).font(.title.weight(.medium)).frame(width: 80, height: 64)
                                .background(Theme.card, in: RoundedRectangle(cornerRadius: 16))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(k == "⌫" ? t("Delete") : k)
                    }
                }
            }
            .environment(\.layoutDirection, .leftToRight)
            Spacer(minLength: 0)
        }
        .padding()
    }

    private func press(_ k: String) {
        if k == "⌫" { if !pin.isEmpty { pin.removeLast() }; return }
        guard pin.count < 4 else { return }
        wrong = false
        pin.append(k)
        if pin.count == 4 {
            if !onComplete(pin) {
                wrong = true
                pin = ""
            }
        }
    }
}

struct TimeUpView: View {
    @EnvironmentObject var profiles: ProfileStore
    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "moon.zzz.fill").font(.system(size: 64)).foregroundStyle(Theme.gold)
            Text(t("Time's up for today")).font(.title.bold())
            Text(tf("%@ has watched for %@ today. See you tomorrow!", profiles.current?.name ?? "", Fmt.minutes(profiles.usedTodaySeconds)))
                .multilineTextAlignment(.center).foregroundStyle(.secondary)
            Button(t("Switch profile")) { profiles.leaveProfile() }.buttonStyle(.borderedProminent)
        }
        .padding(32)
    }
}

struct ProfilesView: View {
    @EnvironmentObject var profiles: ProfileStore
    @State private var editing: Profile?

    var body: some View {
        List {
            Section {
                ForEach(profiles.profiles) { p in
                    Button { editing = p } label: {
                        HStack(spacing: 12) {
                            AvatarView(profile: p, size: 40)
                            VStack(alignment: .leading) {
                                Text(p.name).font(.headline)
                                Text(summary(p)).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            if p.hasPIN { Image(systemName: "lock.fill").foregroundStyle(.secondary) }
                        }
                    }
                    .foregroundStyle(.primary)
                }
            } footer: {
                Text(t("Tip: give grown-up profiles a PIN so kids can't switch into them."))
            }
            Section {
                Button { editing = Profile(name: "", avatar: "👧🏻", colorIndex: profiles.profiles.count, isKids: true, dailyLimitMinutes: 60) } label: {
                    Label(t("Add kids profile"), systemImage: "figure.and.child.holdinghands")
                }
                Button { editing = Profile(name: "", avatar: "🙂", colorIndex: profiles.profiles.count) } label: {
                    Label(t("Add profile"), systemImage: "person.badge.plus")
                }
            }
        }
        .navigationTitle(t("Profiles"))
        .sheet(item: $editing) { p in NavigationStack { ProfileEditorView(draft: p) }.kayanEnvironment() }
    }

    private func summary(_ p: Profile) -> String {
        guard p.isKids else { return t("Full access") }
        let limit = p.dailyLimitMinutes > 0 ? tf("%d min a day", p.dailyLimitMinutes) : t("No time limit")
        return tf("Kids · %d categories · %@", p.allowedCategories.count, limit)
    }
}

struct ProfileEditorView: View {
    @State var draft: Profile
    @EnvironmentObject var profiles: ProfileStore
    @EnvironmentObject var library: Library
    @Environment(\.dismiss) private var dismiss
    @State private var settingPIN = false
    @State private var confirmDelete = false

    private var exists: Bool { profiles.profiles.contains { $0.id == draft.id } }
    private var hasPIN: Bool { profiles.profiles.first { $0.id == draft.id }?.hasPIN ?? false }

    var body: some View {
        Form {
            Section {
                TextField(t("Name"), text: $draft.name)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        ForEach(ProfileStore.avatars, id: \.self) { a in
                            Button { draft.avatar = a } label: {
                                Text(a).font(.title).frame(width: 48, height: 48)
                                    .background(draft.avatar == a ? Theme.accent.opacity(0.4) : Theme.card, in: RoundedRectangle(cornerRadius: 12))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                Picker(t("Color"), selection: $draft.colorIndex) {
                    ForEach(0..<Theme.avatarColors.count, id: \.self) { i in
                        Circle().fill(Theme.avatarColor(i)).frame(width: 20, height: 20).tag(i)
                    }
                }
                .pickerStyle(.segmented)
            }
            Section {
                Toggle(t("Kids profile"), isOn: $draft.isKids)
                if draft.isKids {
                    NavigationLink { CategoryAllowView(allowed: $draft.allowedCategories) } label: {
                        HStack { Text(t("Allowed categories")); Spacer(); Text("\(draft.allowedCategories.count)").foregroundStyle(.secondary) }
                    }
                    Stepper(value: $draft.dailyLimitMinutes, in: 0...300, step: 15) {
                        Text(draft.dailyLimitMinutes == 0 ? t("No daily limit") : tf("Daily limit: %d min", draft.dailyLimitMinutes))
                    }
                }
            } footer: {
                if draft.isKids { Text(t("Kids see only the categories you allow, and the player stops when today's time is used up.")) }
            }
            Section(t("PIN")) {
                Button(hasPIN ? t("Change PIN") : t("Set a PIN")) { saveDraft(); settingPIN = true }
                if hasPIN {
                    Button(t("Remove PIN"), role: .destructive) { profiles.setPIN(nil, for: draft.id) }
                }
            }
            if exists && profiles.profiles.count > 1 && profiles.currentID != draft.id {
                Section {
                    Button(t("Delete profile"), role: .destructive) { confirmDelete = true }
                }
            }
        }
        .navigationTitle(exists ? draft.name : t("New profile"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button(t("Cancel")) { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button(t("Save")) { saveDraft(); dismiss() }.disabled(draft.name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .sheet(isPresented: $settingPIN) {
            PinPadView(title: t("Choose a 4-digit PIN")) { pin in
                profiles.setPIN(pin, for: draft.id)
                settingPIN = false
                return true
            }
            .kayanEnvironment()
            .presentationDetents([.medium, .large])
        }
        .confirmationDialog(t("Delete this profile?"), isPresented: $confirmDelete, titleVisibility: .visible) {
            Button(t("Delete profile"), role: .destructive) {
                if let p = profiles.profiles.first(where: { $0.id == draft.id }) { profiles.delete(p) }
                dismiss()
            }
        }
    }

    private func saveDraft() {
        var p = draft
        if p.name.trimmingCharacters(in: .whitespaces).isEmpty { p.name = p.isKids ? t("Kids") : t("Profile") }
        profiles.upsert(p)
    }
}

struct CategoryAllowView: View {
    @Binding var allowed: Set<String>
    @EnvironmentObject var library: Library
    static let kidsWords = ["kid", "child", "cartoon", "anime", "anim", "family", "junior", "baby", "disney",
                            "اطفال", "طفل", "كرتون", "رسوم", "عائل", "براعم", "اسر"]

    var body: some View {
        List {
            Section {
                Button(t("Pick kids categories for me")) {
                    for k in Kind.allCases {
                        for c in library.categories[k] ?? [] {
                            let n = ArabicSearch.normalize(c.name)
                            if Self.kidsWords.contains(where: { n.contains($0) }) { allowed.insert(c.key) }
                        }
                    }
                }
                Button(t("Clear all"), role: .destructive) { allowed.removeAll() }
            }
            ForEach(Kind.allCases) { k in
                let cats = library.categories[k] ?? []
                if !cats.isEmpty {
                    Section(k.title) {
                        ForEach(cats) { c in
                            Toggle(c.name, isOn: Binding(
                                get: { allowed.contains(c.key) },
                                set: { on in if on { allowed.insert(c.key) } else { allowed.remove(c.key) } }))
                        }
                    }
                }
            }
        }
        .navigationTitle(t("Allowed categories"))
    }
}
