import MemosCore
import SwiftUI

struct LibraryStats {
    var memoCount = 0
    var dayCount = 0
    var attachmentCount = 0
    var placeCount = 0
    var tagCount = 0
    var archivedCount = 0

    init(memos: [Memo], calendar: Calendar = .current) {
        var days: Set<DateComponents> = []
        var tags: Set<String> = []
        for memo in memos {
            if memo.isArchived {
                archivedCount += 1
                continue
            }
            memoCount += 1
            days.insert(calendar.dateComponents([.year, .month, .day], from: memo.createdAt))
            attachmentCount += memo.attachments.count
            if memo.hasLocation { placeCount += 1 }
            tags.formUnion(memo.facts.tags)
        }
        dayCount = days.count
        tagCount = tags.count
    }
}

extension AccountSession {
    /// A saved view's filter in words, “#idea · Pinned”, when search could have built it.
    func summary(ofFilter filter: String) -> String? {
        guard let tokens = (try? MemoFilter(filter))?.tokens(spaceTitle: { self.space(named: $0)?.title }), !tokens.isEmpty else { return nil }
        return tokens.map(\.label).joined(separator: " · ")
    }
}
