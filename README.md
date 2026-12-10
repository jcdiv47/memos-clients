<div align="center">
  <img alt="Memos app icon" src="MemosNSH/assets/icon.png" width="112" height="112">

  <h1>Memos for macOS and iOS</h1>

  <p>
    A client for self-hosted <a href="https://github.com/usememos/memos">Memos</a>, written once in TSX on
    <a href="https://nsh.dev">Native Shell</a> and rendered with each platform's own views.<br>
    <em>Paper for what you wrote, Liquid Glass for what you do.</em>
  </p>
</div>

---

The app lives in [`MemosNSH/`](MemosNSH/); its [README](MemosNSH/README.md) covers what it does, how to run and
test it, and how the code is laid out, and [`DESIGN.md`](MemosNSH/DESIGN.md) holds its design decisions.

The original native SwiftUI app for iOS and iPadOS (widgets, share extension, offline outbox, on-device photo
search, and more) is kept on the [`swift-ios`](https://github.com/jcdiv47/memos-clients/tree/swift-ios) branch.

## Server Compatibility

| Memos Server | Status |
| --- | --- |
| **26.x** (`memos.api`) | Supported |
| **0.31.x** (`memos.api.v1`) | Supported, with field translation in [`api/client.ts`](MemosNSH/api/client.ts) |
| **0.30 and earlier** | Not supported |

## Running Against a Local Memos Server

```sh
# In your usememos/memos checkout
go build -o /tmp/memos ./cmd/memos
/tmp/memos --port 5230 --data /tmp/memos-data --rate-limit=false

# Back here: seed sample users (you / memos-dev, mira / memos-dev) and three Spaces
scripts/seed_dev_server.py
```

To test against Memos `0.31.0`, build the `v0.31.0` tag on another port (e.g. `5231`) and run
`scripts/seed_dev_server.py http://localhost:5231`. Then sign in at `http://localhost:5230` as `you` / `memos-dev`.

## Repository Layout

| Path | Contents |
| --- | --- |
| [`MemosNSH/`](MemosNSH/) | The Native Shell app for macOS and iOS |
| [`proto/`](proto/) | Vendored upstream `proto/api/*.proto` (at [`UPSTREAM_COMMIT`](proto/UPSTREAM_COMMIT)), as an API reference |
| [`design/`](design/) | The original design proposal and design system specification ([`DESIGN_SYSTEM.md`](design/DESIGN_SYSTEM.md)) |
| [`scripts/`](scripts/) | Dev-server seeder ([`seed_dev_server.py`](scripts/seed_dev_server.py)) |
