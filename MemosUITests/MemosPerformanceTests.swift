import XCTest

/// App-level latency, scroll hitch, CPU, and memory benchmarks using the on-device library
/// seeded with 200 varied Markdown memos (no external server required).
///
/// Run via:
///     xcodebuild test -scheme Memos -testPlan MemosPerformance -destination 'platform=iOS Simulator,name=iPhone 17 Pro'
///
/// For real-device numbers, run on a physical iPhone with a Release build.
final class MemosPerformanceTests: XCTestCase {
    private static let seedCount = "200"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    private func seedOnDeviceLibrary() {
        let app = XCUIApplication()
        app.launchEnvironment["MEMOS_DEV_RESET"] = "1"
        app.launchEnvironment["MEMOS_DEV_ON_DEVICE"] = "1"
        app.launchEnvironment["MEMOS_DEV_SEED_COUNT"] = Self.seedCount
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["captureField"].firstMatch.waitForExistence(timeout: 15))
        app.terminate()
    }

    @MainActor
    private func makeSeededApp() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["MEMOS_DEV_ON_DEVICE"] = "1"
        return app
    }

    /// Measures cold/warm launch until the timeline is responsive, plus memory usage and the
    /// custom `App.restore` signpost interval.
    @MainActor
    func testLaunchPerformance() {
        seedOnDeviceLibrary()
        let app = makeSeededApp()
        let metrics: [XCTMetric] = [
            XCTApplicationLaunchMetric(waitUntilResponsive: true),
            XCTMemoryMetric(application: app),
            XCTOSSignpostMetric(subsystem: "app.memos", category: "perf", name: "App.restore"),
        ]
        let options = XCTMeasureOptions.default
        options.iterationCount = 5
        measure(metrics: metrics, options: options) {
            app.launch()
            XCTAssertTrue(app.descendants(matching: .any)["captureField"].firstMatch.waitForExistence(timeout: 15))
        }
    }

    /// Measures scroll hitch rate, CPU, and physical memory while flinging through 200 rich memos.
    @MainActor
    func testTimelineScrollPerformance() {
        seedOnDeviceLibrary()
        let app = makeSeededApp()
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["captureField"].firstMatch.waitForExistence(timeout: 15))

        let list = app.collectionViews.firstMatch
        XCTAssertTrue(list.waitForExistence(timeout: 10))

        let metrics: [XCTMetric] = [
            XCTOSSignpostMetric.scrollingAndDecelerationMetric,
            XCTMemoryMetric(application: app),
            XCTCPUMetric(application: app),
        ]
        let options = XCTMeasureOptions.default
        options.iterationCount = 5

        measure(metrics: metrics, options: options) {
            for _ in 0..<4 {
                list.swipeUp(velocity: .fast)
            }
            for _ in 0..<4 {
                list.swipeDown(velocity: .fast)
            }
        }
    }

    /// Measures local search latency (`Search.local` signpost), wall clock time, and memory while
    /// typing queries against 200 memos.
    @MainActor
    func testLocalSearchPerformance() {
        seedOnDeviceLibrary()
        let app = makeSeededApp()
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["captureField"].firstMatch.waitForExistence(timeout: 15))

        let searchButton = app.buttons["Search"].firstMatch
        XCTAssertTrue(searchButton.waitForExistence(timeout: 10))
        searchButton.tap()

        let searchField = app.searchFields.firstMatch
        XCTAssertTrue(searchField.waitForExistence(timeout: 10))

        let metrics: [XCTMetric] = [
            XCTClockMetric(),
            XCTMemoryMetric(application: app),
            XCTOSSignpostMetric(subsystem: "app.memos", category: "perf", name: "Search.local"),
        ]
        let options = XCTMeasureOptions.default
        options.iterationCount = 5

        measure(metrics: metrics, options: options) {
            searchField.tap()
            searchField.typeText("kiln")
            XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Kiln is free'")).firstMatch.waitForExistence(timeout: 10))
            if let clear = searchField.buttons["Clear text"].firstMatch as XCUIElement?, clear.exists {
                clear.tap()
            } else {
                searchField.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 4))
            }
        }
    }
}
