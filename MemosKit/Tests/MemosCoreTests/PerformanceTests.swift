import Foundation
import SwiftProtobuf
import XCTest
@testable import MemosCore

/// Pure-Swift microbenchmarks for the hottest CPU and memory paths in `MemosCore`:
/// Markdown parsing, syntax highlighting, CEL memo filtering, and protobuf archive I/O.
///
/// Run with `swift test --filter MemosCorePerformanceTests` or `xcodebuild test -scheme Memos`.
final class MemosCorePerformanceTests: XCTestCase {
    private static let sampleMarkdown = """
    # Architecture Notes

    Reading notes on *The Design of Everyday Things* and **Swift Concurrency** #reading #ios/perf

    > Good design is as little design as possible. See [Wikipedia](https://en.wikipedia.org/wiki/Dieter_Rams).

    - [x] Profile cold launch with App Launch instrument
    - [ ] Measure timeline scroll hitches on 2,000 memos
    - [ ] Check dirty memory footprint in Allocations

    Inline math $E = mc^2$ and display math:

    $$
    \\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
    $$

    ```swift
    struct Benchmark {
        let iterations: Int
        func run() -> Double {
            (0..<iterations).reduce(0.0) { $0 + Double($1) * 0.5 }
        }
    }
    ```

    | Metric | Target | Notes |
    | --- | --- | --- |
    | Launch | < 400ms | Cold start |
    | Hitch | < 5ms/s | 120Hz scroll |
    """

    private static let sampleSwiftCode = String(repeating: """
    import Foundation

    /// Synchronizes local changes with the remote server.
    public final class Worker: Sendable {
        let batchSize = 256
        func process(items: [String]) -> [Int] {
            items.enumerated().compactMap { index, value in
                guard !value.isEmpty else { return nil }
                return index * batchSize + value.utf8.count
            }
        }
    }

    """, count: 12)

    private static func makeMemos(count: Int) -> [Memo] {
        let baseTime = Date(timeIntervalSince1970: 1_792_400_000)
        let tags = ["#work", "#reading", "#ios/perf", "#idea", "#quote", "#studio"]
        return (0..<count).map { index in
            var memo = Memo()
            memo.name = "memos/perf-\(index)"
            memo.creator = "users/you"
            memo.state = .normal
            memo.visibility = index.isMultiple(of: 5) ? .public : .private
            memo.pinned = index < 3
            memo.spaceName = index.isMultiple(of: 2) ? "spaces/personal" : "spaces/studio"
            let tag = tags[index % tags.count]
            let task = index.isMultiple(of: 3) ? "\n- [ ] Follow up item \(index)" : ""
            memo.content = "Memo #\(index): \(index.isMultiple(of: 7) ? "Kiln schedule and glaze notes" : "Daily engineering log and reading capture") \(tag)\(task)"
            let created = baseTime.addingTimeInterval(Double(-index * 3600))
            memo.createTime = Google_Protobuf_Timestamp(date: created)
            memo.updateTime = memo.createTime
            memo.refreshDerivedFields()
            return memo
        }
    }

    private var metrics: [XCTMetric] {
        [XCTClockMetric(), XCTMemoryMetric()]
    }

    func testMarkdownParsePerformance() {
        let inputs = (0..<100).map { "\(Self.sampleMarkdown)\n\nEntry \($0)" }
        measure(metrics: metrics) {
            var blockCount = 0
            for text in inputs {
                blockCount += MarkdownDocument(parsing: text).blocks.count
            }
            XCTAssertGreaterThan(blockCount, 0)
        }
    }

    func testSyntaxHighlightingPerformance() {
        let code = Self.sampleSwiftCode
        measure(metrics: metrics) {
            let segments = SyntaxHighlighter.segments(of: code, language: "swift")
            XCTAssertGreaterThan(segments.count, 100)
        }
    }

    func testMemoFilterOver2000MemosPerformance() throws {
        let memos = Self.makeMemos(count: 2_000)
        let now = Date(timeIntervalSince1970: 1_792_400_000)
        let filter = try MemoFilter(#"content.contains("kiln") || (tag in ["ios"] && has_incomplete_tasks)"#)
        measure(metrics: metrics) {
            var matched = 0
            for memo in memos {
                if (try? filter.matches(memo.facts, now: now)) == true {
                    matched += 1
                }
            }
            XCTAssertGreaterThan(matched, 0)
        }
    }

    @MainActor
    func testMemoStoreQueryPerformance() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: "memos-perf-store-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: directory) }

        let store = MemoStore(location: .onDevice(container: directory))
        store.replaceOwn(with: Self.makeMemos(count: 2_000))
        let filter = try MemoFilter(#"tag in ["work", "ios"] && has_incomplete_tasks"#)
        let query = MemoQuery(scope: .mine, space: "spaces/personal", filter: filter)

        measure(metrics: metrics) {
            let results = store.memos(query)
            XCTAssertGreaterThan(results.count, 0)
        }
    }

    func testAccountArchiveWriteAndRead2000MemosPerformance() {
        let directory = FileManager.default.temporaryDirectory.appending(path: "memos-perf-archive-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: directory) }
        let location = AccountLocation.onDevice(container: directory)
        let memos = Self.makeMemos(count: 2_000)

        measure(metrics: metrics) {
            let done = expectation(description: "archive round-trip")
            Task {
                do {
                    try await AccountArchive.write(location, own: memos)
                    let snapshot = await AccountArchive.read(location)
                    XCTAssertEqual(snapshot.own.count, memos.count)
                } catch {
                    XCTFail("Archive round-trip failed: \(error)")
                }
                done.fulfill()
            }
            wait(for: [done], timeout: 30)
        }
    }
}
