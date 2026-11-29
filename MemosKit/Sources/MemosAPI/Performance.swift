import os

/// Shared `OSSignposter` for measuring latency across the app and `MemosKit` in Instruments
/// (Points of Interest) and `XCTOSSignpostMetric`. Near-zero overhead when not profiling.
public enum PerformanceSignpost {
    public static let subsystem = "app.memos"
    public static let category = "perf"
    public static let signposter = OSSignposter(subsystem: subsystem, category: category)
}
