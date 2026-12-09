//! The app's Rust (`nsh.json` `"dependencies"`): what TSX imports from
//! `memos-native`. NSH's `onWheel` carries a scroll's deltas but not the
//! trackpad's phases, and an interactive swipe needs them: fingers resting
//! mid-swipe send no events, fingers lifted send `ended`, and only the
//! phase tells the two apart. `Trackpad` reports AppKit's own.

use std::cell::{Cell, RefCell};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use nsh_core::prelude::*;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};

/// What the nshm exports to TSX, imported from `memos-native`.
#[native_module("memos-native")]
fn native(registry: &mut Registry) {
    registry.module::<Trackpad>();
}

/// A step of a two-finger trackpad scroll over one of the app's windows,
/// as AppKit reports it.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TrackpadScroll {
    /// Where the fingers are: `"mayBegin"` (they rest on the trackpad),
    /// `"began"`, `"changed"`, `"stationary"`, `"ended"` (lifted),
    /// `"cancelled"`, or `""` during the momentum that follows.
    pub phase: String,
    /// The momentum after the fingers lifted: `"began"`, `"changed"`,
    /// `"ended"`, `"cancelled"`, or `""` while the fingers are down.
    pub momentum: String,
    /// How far the fingers moved across since the last step, in points:
    /// positive toward the right, whichever way the system scrolls content.
    pub dx: f64,
    /// How far the fingers moved down since the last step, in points.
    pub dy: f64,
    /// Where the pointer is in the window, from its top left corner.
    pub x: f64,
    /// Where the pointer is in the window, from its top left corner.
    pub y: f64,
    /// When, in milliseconds since the system started.
    pub time: f64,
}

/// The trackpad's scroll gestures with their phases (macOS; elsewhere it
/// reports nothing).
#[module]
pub struct Trackpad;

/// The listeners on the engine thread, by id.
type Listeners = Vec<(u64, Callback<TrackpadScroll>)>;

thread_local! {
    static LISTENERS: RefCell<Listeners> = const { RefCell::new(Vec::new()) };
    static NEXT_ID: Cell<u64> = const { Cell::new(0) };
    /// Whether a pump task is running on this engine thread.
    static PUMPING: Cell<bool> = const { Cell::new(false) };
}

/// How many listeners there are: the main thread sends nothing without any.
static LISTENING: AtomicUsize = AtomicUsize::new(0);
/// Where the main thread's monitor sends steps: the running pump's channel.
static SINK: Mutex<Option<UnboundedSender<TrackpadScroll>>> = Mutex::new(None);

/// Ends the pump's turn: a later `start` begins a new one.
struct PumpGuard;

impl Drop for PumpGuard {
    fn drop(&mut self) {
        PUMPING.with(|p| p.set(false));
        if let Ok(mut sink) = SINK.lock() {
            sink.take();
        }
    }
}

#[module]
impl Trackpad {
    /// Starts following the trackpad, once for the app; again after the
    /// code that started it reloads. Call it before `onScroll`.
    pub fn start(cx: &mut ModuleCx) {
        if PUMPING.with(Cell::get) {
            return;
        }
        PUMPING.with(|p| p.set(true));
        let (tx, mut rx) = unbounded_channel::<TrackpadScroll>();
        if let Ok(mut sink) = SINK.lock() {
            *sink = Some(tx);
        }
        drop(cx.run_on_main_thread(platform::install));
        spawn(async move {
            let _guard = PumpGuard;
            while let Some(step) = rx.recv().await {
                let listeners: Vec<_> = LISTENERS.with(|l| l.borrow().iter().map(|(_, cb)| cb.clone()).collect());
                for listener in listeners {
                    listener.post(step.clone());
                }
            }
        });
    }

    /// Calls `listener` with each step of the trackpad's scrolls until the
    /// returned function is called, or what called this goes.
    pub fn on_scroll(#[args(event)] listener: Callback<TrackpadScroll>) -> Stop {
        let id = NEXT_ID.with(|n| {
            let id = n.get();
            n.set(id + 1);
            id
        });
        LISTENERS.with(|l| l.borrow_mut().push((id, listener)));
        LISTENING.fetch_add(1, Ordering::Relaxed);
        Stop::new(move || {
            let removed = LISTENERS.with(|l| {
                let mut l = l.borrow_mut();
                let before = l.len();
                l.retain(|(i, _)| *i != id);
                before != l.len()
            });
            if removed {
                LISTENING.fetch_sub(1, Ordering::Relaxed);
            }
        })
    }
}

/// Sends `step` to the pump, when anyone listens.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn send(step: TrackpadScroll) {
    if LISTENING.load(Ordering::Relaxed) == 0 {
        return;
    }
    if let Ok(sink) = SINK.lock()
        && let Some(tx) = sink.as_ref()
    {
        let _ = tx.send(step);
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicBool, Ordering};

    use block2::RcBlock;
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventPhase};
    use objc2::MainThreadMarker;

    use super::{TrackpadScroll, send};

    /// Whether the monitor is installed: once for the process.
    static INSTALLED: AtomicBool = AtomicBool::new(false);

    fn phase_name(phase: NSEventPhase) -> &'static str {
        if phase.contains(NSEventPhase::Began) {
            "began"
        } else if phase.contains(NSEventPhase::Changed) {
            "changed"
        } else if phase.contains(NSEventPhase::Ended) {
            "ended"
        } else if phase.contains(NSEventPhase::Cancelled) {
            "cancelled"
        } else if phase.contains(NSEventPhase::Stationary) {
            "stationary"
        } else if phase.contains(NSEventPhase::MayBegin) {
            "mayBegin"
        } else {
            ""
        }
    }

    fn step(event: &NSEvent, mtm: MainThreadMarker) -> Option<TrackpadScroll> {
        let phase = event.phase();
        let momentum = event.momentumPhase();
        // Mouse wheels have neither: not a trackpad gesture.
        if phase.is_empty() && momentum.is_empty() {
            return None;
        }
        let window = event.window(mtm)?;
        let content = window.contentView()?;
        let height = content.frame().size.height;
        let location = event.locationInWindow();
        // AppKit's deltas move the content; the fingers move the other way
        // unless the system scrolls "naturally" (inverted from the device).
        let sign = if event.isDirectionInvertedFromDevice() { 1.0 } else { -1.0 };
        let (dx, dy) = if event.hasPreciseScrollingDeltas() {
            (event.scrollingDeltaX(), event.scrollingDeltaY())
        } else {
            (event.scrollingDeltaX() * 10.0, event.scrollingDeltaY() * 10.0)
        };
        Some(TrackpadScroll {
            phase: phase_name(phase).to_owned(),
            momentum: phase_name(momentum).to_owned(),
            dx: dx * sign,
            dy: dy * sign,
            x: location.x,
            y: height - location.y,
            time: event.timestamp() * 1000.0,
        })
    }

    /// Installs the window-wide scroll monitor (on the main thread; a no-op
    /// elsewhere, as in headless tests). It only observes: every event goes
    /// on to the views as before.
    pub(super) fn install() {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        if INSTALLED.swap(true, Ordering::SeqCst) {
            return;
        }
        let handler = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
            // SAFETY: AppKit hands the monitor a live event for the call.
            let ns = unsafe { event.as_ref() };
            if let Some(step) = step(ns, mtm) {
                send(step);
            }
            event.as_ptr()
        });
        // SAFETY: the handler returns the event it was given, a valid pointer.
        let monitor = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::ScrollWheel, &handler) };
        // Kept for the process's life: the monitor is never removed.
        std::mem::forget(monitor);
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    /// No trackpad phases to report here.
    pub(super) fn install() {}
}
