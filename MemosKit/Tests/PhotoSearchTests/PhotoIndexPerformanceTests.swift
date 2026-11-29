import Foundation
import XCTest
@testable import PhotoSearch

/// Benchmarks for `PhotoIndex` similarity search and binary plist persistence at 2,000 photos
/// (512-dimensional MobileCLIP embeddings).
final class PhotoIndexPerformanceTests: XCTestCase {
    private static func normalizedVector(seed: Int, dimensions: Int = 512) -> [Float] {
        var vector = [Float](repeating: 0, count: dimensions)
        var state = UInt64(bitPattern: Int64(seed &* 6364136223846793005 &+ 1442695040888963407))
        var sumSquares: Float = 0
        for index in 0..<dimensions {
            state = state &* 2862933555777941757 &+ 3037000493
            let value = Float(Int32(truncatingIfNeeded: state >> 33)) / Float(Int32.max)
            vector[index] = value
            sumSquares += value * value
        }
        let norm = sqrt(sumSquares)
        for index in 0..<dimensions { vector[index] /= norm }
        return vector
    }

    private static func makeIndex(count: Int) -> (index: PhotoIndex, query: [Float]) {
        var index = PhotoIndex(variant: .s0)
        for i in 0..<count {
            index.set(normalizedVector(seed: i + 1), for: "attachments/photo-\(i)")
        }
        let query = normalizedVector(seed: 42)
        return (index, query)
    }

    private var metrics: [XCTMetric] {
        [XCTClockMetric(), XCTMemoryMetric()]
    }

    func testPhotoIndexMatches2000EmbeddingsPerformance() {
        let (index, query) = Self.makeIndex(count: 2_000)
        measure(metrics: metrics) {
            let matches = index.matches(for: query)
            XCTAssertEqual(matches.first?.name, "attachments/photo-41")
        }
    }

    func testPhotoIndexWriteAndRead2000EmbeddingsPerformance() throws {
        let (index, _) = Self.makeIndex(count: 2_000)
        let url = FileManager.default.temporaryDirectory.appending(path: "photo-index-perf-\(UUID().uuidString).plist")
        defer { try? FileManager.default.removeItem(at: url) }

        measure(metrics: metrics) {
            do {
                try index.write(to: url)
                let loaded = PhotoIndex.read(url, variant: .s0)
                XCTAssertEqual(loaded?.count, 2_000)
            } catch {
                XCTFail("PhotoIndex round-trip failed: \(error)")
            }
        }
    }
}
