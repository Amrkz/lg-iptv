import SwiftUI

struct ArtworkView: View {
    let url: String?
    let title: String
    var corner: CGFloat = 10

    private var initials: String {
        let words = title.split(separator: " ").prefix(2)
        return words.compactMap { ArabicSearch.stripAl($0).first.map(String.init) }.joined()
    }

    var body: some View {
        ZStack {
            Rectangle().fill(Theme.gradient(for: title))
            Text(initials).font(.title3.bold()).foregroundStyle(.white.opacity(0.9)).minimumScaleFactor(0.5).padding(4)
            if let s = url, let u = URL(string: s), !s.isEmpty {
                AsyncImage(url: u) { phase in
                    if let img = phase.image {
                        img.resizable().scaledToFill()
                    }
                }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: corner, style: .continuous))
    }
}

struct PosterCell: View {
    let title: String
    let artwork: String?
    var progress: Double? = nil
    var badge: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ArtworkView(url: artwork, title: title, corner: 12)
                .aspectRatio(2 / 3, contentMode: .fit)
                .overlay(alignment: .bottom) {
                    if let p = progress {
                        GeometryReader { g in
                            Capsule().fill(Color.white.opacity(0.25)).frame(height: 4)
                                .overlay(alignment: .leading) { Capsule().fill(Theme.accent).frame(width: g.size.width * p, height: 4) }
                        }
                        .frame(height: 4).padding(8)
                    }
                }
                .overlay(alignment: .topLeading) {
                    if let b = badge {
                        Text(b).font(.caption2.bold()).padding(.horizontal, 6).padding(.vertical, 3)
                            .background(Theme.accent, in: Capsule()).padding(6)
                    }
                }
            Text(title).font(.caption.weight(.semibold)).lineLimit(2).multilineTextAlignment(.leading)
        }
    }
}

struct ChannelCell: View {
    let title: String
    let artwork: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ArtworkView(url: artwork, title: title, corner: 12).aspectRatio(16 / 9, contentMode: .fit)
            Text(title).font(.caption.weight(.semibold)).lineLimit(1)
        }
    }
}

struct ChannelRow: View {
    let item: Item
    @EnvironmentObject var profiles: ProfileStore
    var body: some View {
        HStack(spacing: 12) {
            ArtworkView(url: item.logo, title: item.name).frame(width: 72, height: 44)
            Text(item.name).font(.body.weight(.medium)).lineLimit(2)
            Spacer(minLength: 0)
            Button { profiles.toggleFavorite(item.playable) } label: {
                Image(systemName: profiles.isFavorite(item.playable) ? "star.fill" : "star")
                    .foregroundStyle(profiles.isFavorite(item.playable) ? Theme.gold : .secondary)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(t("Favorite"))
        }
        .contentShape(Rectangle())
    }
}

struct SectionTitle: View {
    let title: String
    var icon: String? = nil
    var body: some View {
        HStack(spacing: 8) {
            if let icon { Image(systemName: icon).foregroundStyle(Theme.accent) }
            Text(title).font(.title3.bold())
            Spacer()
        }
    }
}

struct CategoryChips: View {
    let categories: [Category]
    @Binding var selected: String?
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                chip(t("All"), id: nil)
                ForEach(categories) { c in chip(c.name, id: c.id) }
            }
            .padding(.horizontal, 16)
        }
    }
    private func chip(_ title: String, id: String?) -> some View {
        Button { selected = id } label: {
            Text(title).font(.subheadline.weight(.semibold)).lineLimit(1)
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(selected == id ? Theme.accent : Theme.card, in: Capsule())
                .foregroundStyle(selected == id ? Color.black : Color.primary)
        }
        .buttonStyle(.plain)
    }
}

struct AvatarView: View {
    let profile: Profile
    var size: CGFloat = 44
    var body: some View {
        Text(profile.avatar)
            .font(.system(size: size * 0.55))
            .frame(width: size, height: size)
            .background(Theme.avatarColor(profile.colorIndex).opacity(0.9), in: RoundedRectangle(cornerRadius: size * 0.28, style: .continuous))
    }
}

struct EmptyState: View {
    let icon: String
    let title: String
    var message: String? = nil
    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: icon).font(.system(size: 40)).foregroundStyle(.secondary)
            Text(title).font(.headline)
            if let message { Text(message).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center) }
        }
        .padding(32)
        .frame(maxWidth: .infinity)
    }
}
