//! The Mac window's close, minimize and zoom buttons. macOS draws them over the page (`titleBarStyle: Overlay`) where a title
//! bar of its own height would have them. When the page's top row is something else (Tools › Options hides the title row and
//! a pane's header takes its place), the page says how tall that row is and the buttons are centred in it, so there is as much
//! room above them as below. AppKit puts them back where it wants them when the window is resized, goes full screen or comes
//! back, so they are placed again after each of those.
//!
//! On other systems the command does nothing.

use std::sync::Mutex;
use tauri::{Manager, WebviewWindow};

/// The row the page asked for, and where AppKit had the buttons before they were first moved (to put them back).
#[derive(Default)]
pub struct WindowButtons(Mutex<Placement>);

#[derive(Default)]
struct Placement {
    /// Height in points of the row at the window's top to centre the buttons in; None leaves them where AppKit puts them.
    row: Option<f64>,
    original: Option<Original>,
}

#[derive(Clone, Copy)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct Original {
    height: f64,
    ys: [f64; 3],
}

/// Centres the window's buttons in a row `height` points tall at the window's top, or with none, puts them back where macOS has them.
#[tauri::command]
pub fn window_buttons_center(window: WebviewWindow, height: Option<f64>) -> Result<(), String> {
    if let Some(h) = height {
        if !h.is_finite() || !(16.0..=80.0).contains(&h) {
            return Err("height out of range".to_string());
        }
    }
    window.state::<WindowButtons>().0.lock().map_err(|e| e.to_string())?.row = height;
    place_soon(&window);
    Ok(())
}

/// Places the buttons again after AppKit may have moved them back.
pub fn follow(window: &WebviewWindow) {
    let target = window.clone();
    window.on_window_event(move |event| {
        use tauri::WindowEvent::*;
        if matches!(event, Resized(_) | ScaleFactorChanged { .. } | ThemeChanged(_) | Focused(_)) {
            let moved = target.state::<WindowButtons>().0.lock().map(|p| p.row.is_some()).unwrap_or(false);
            if moved {
                place_soon(&target);
            }
        }
    });
}

fn place_soon(window: &WebviewWindow) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || place(&target));
}

#[cfg(not(target_os = "macos"))]
fn place(_window: &WebviewWindow) {}

#[cfg(target_os = "macos")]
fn place(window: &WebviewWindow) {
    use objc2_app_kit::{NSWindow, NSWindowButton, NSWindowStyleMask};

    let Ok(pointer) = window.ns_window() else { return };
    // SAFETY: the window's NSWindow, alive as long as `window`; this runs on the main thread (run_on_main_thread).
    let ns_window: &NSWindow = unsafe { &*(pointer as *const NSWindow) };
    // Full screen, the buttons are in the menu bar that slides down, not over the page.
    if ns_window.styleMask().contains(NSWindowStyleMask::FullScreen) {
        return;
    }
    let state = window.state::<WindowButtons>();
    let Ok(mut placement) = state.0.lock() else { return };
    if placement.row.is_none() && placement.original.is_none() {
        return;
    }
    let buttons = [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton].map(|kind| ns_window.standardWindowButton(kind));
    let [Some(close), Some(minimize), Some(zoom)] = buttons else { return };
    let buttons = [close, minimize, zoom];
    // SAFETY: plain view hierarchy reads: the buttons sit in the title bar view, inside the title bar's container.
    let Some(bar) = (unsafe { buttons[0].superview() }) else { return };
    let Some(container) = (unsafe { bar.superview() }) else { return };
    let original = *placement.original.get_or_insert_with(|| Original {
        height: container.frame().size.height,
        ys: [buttons[0].frame().origin.y, buttons[1].frame().origin.y, buttons[2].frame().origin.y],
    });
    let row = placement.row;
    let height = row.unwrap_or(original.height);

    let mut frame = container.frame();
    frame.size.height = height;
    frame.origin.y = ns_window.frame().size.height - height;
    container.setFrame(frame);
    let mut bar_frame = bar.frame();
    bar_frame.origin.y = 0.0;
    bar_frame.size.height = height;
    bar.setFrame(bar_frame);

    for (i, button) in buttons.iter().enumerate() {
        let mut origin = button.frame().origin;
        origin.y = match row {
            None => original.ys[i],
            Some(row) => {
                let size = button.frame().size.height;
                let top = (row - size) / 2.0;
                if bar.isFlipped() {
                    top
                } else {
                    row - top - size
                }
            }
        };
        button.setFrameOrigin(origin);
    }
    if row.is_none() {
        placement.original = None;
    }
}
