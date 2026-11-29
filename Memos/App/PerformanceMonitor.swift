import Foundation
import MetricKit
import os

/// Collects real-world MetricKit performance payloads (launch, memory peak, hitches, battery)
/// and diagnostic payloads (hangs, CPU/disk exceptions, crashes). Logs a concise summary to the
/// unified log (`app.memos` / `metrics`) and keeps the latest JSON payloads in `Caches/MetricKit/`
/// for inspection without any third-party telemetry.
nonisolated final class PerformanceMonitor: NSObject, MXMetricManagerSubscriber, Sendable {
    static let shared = PerformanceMonitor()

    private let logger = Logger(subsystem: "app.memos", category: "metrics")
    private let maxStoredPayloads = 30

    private override init() {
        super.init()
    }

    func start() {
        MXMetricManager.shared.add(self)
    }

    func didReceive(_ payloads: [MXMetricPayload]) {
        for payload in payloads {
            let peakMemory = payload.memoryMetrics?.peakMemoryUsage.converted(to: .megabytes).value
            let resumeTime = payload.applicationLaunchMetrics?.histogrammedApplicationResumeTime
            let hitchRate = payload.animationMetrics?.scrollHitchTimeRatio.value
            logger.notice(
                "MetricKit payload \(payload.timeStampBegin.ISO8601Format(), privacy: .public)..\(payload.timeStampEnd.ISO8601Format(), privacy: .public) peakMB=\(peakMemory ?? -1, format: .fixed(precision: 1)) hitchRatio=\(hitchRate ?? -1, format: .fixed(precision: 4)) resumeBuckets=\(resumeTime?.totalBucketCount ?? 0)"
            )
            persist(payload.jsonRepresentation(), kind: "metric", timestamp: payload.timeStampEnd)
        }
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            let hangs = payload.hangDiagnostics?.count ?? 0
            let crashes = payload.crashDiagnostics?.count ?? 0
            let cpu = payload.cpuExceptionDiagnostics?.count ?? 0
            let disk = payload.diskWriteExceptionDiagnostics?.count ?? 0
            logger.warning(
                "MetricKit diagnostic \(payload.timeStampEnd.ISO8601Format(), privacy: .public) hangs=\(hangs) crashes=\(crashes) cpu=\(cpu) disk=\(disk)"
            )
            persist(payload.jsonRepresentation(), kind: "diagnostic", timestamp: payload.timeStampEnd)
        }
    }

    private func persist(_ data: Data, kind: String, timestamp: Date) {
        let manager = FileManager.default
        guard let caches = manager.urls(for: .cachesDirectory, in: .userDomainMask).first else { return }
        let directory = caches.appending(path: "MetricKit", directoryHint: .isDirectory)
        do {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
            let stamp = Int(timestamp.timeIntervalSince1970)
            let url = directory.appending(path: "\(kind)-\(stamp)-\(UUID().uuidString.prefix(8)).json")
            try data.write(to: url, options: .atomic)
            prune(in: directory)
        } catch {
            logger.error("Failed to write MetricKit payload: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func prune(in directory: URL) {
        let manager = FileManager.default
        guard let files = try? manager.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: [.contentModificationDateKey],
            options: .skipsHiddenFiles
        ), files.count > maxStoredPayloads else { return }

        let sorted = files.sorted { a, b in
            let dateA = (try? a.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let dateB = (try? b.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return dateA < dateB
        }
        for file in sorted.prefix(files.count - maxStoredPayloads) {
            try? manager.removeItem(at: file)
        }
    }
}
