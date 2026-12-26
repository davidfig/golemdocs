//! Remembering where the window was. The window-state plugin only writes to disk on a clean quit, so a crash, a force-quit or a `tauri dev`
//! restart forgets it. This also saves half a second after the window stops moving or resizing.
//!
//! The save runs on the main thread. The plugin locks its record of the window and then asks the window for its size and place, which only the
//! main thread can answer; and when the window moves, the main thread waits for that same lock. So a save on any other thread that met a move
//! left each waiting for the other, and the app frozen for good.

use std::{
    sync::mpsc::{channel, Receiver},
    thread,
    time::Duration,
};

use tauri::Manager;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

const STILL: Duration = Duration::from_millis(500);

pub fn save_on_change(window: &tauri::WebviewWindow) {
    let (changed, changes) = channel();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)) {
            let _ = changed.send(());
        }
    });
    let app = window.app_handle().clone();
    let saver = app.clone();
    save_when_still(
        changes,
        STILL,
        move |save| {
            let _ = app.run_on_main_thread(save);
        },
        move || {
            let _ = saver.save_window_state(StateFlags::all());
        },
    );
}

/// Has `on_main` run `save` each time changes have come and then stopped for `still`. Ends when the sender of the changes is gone.
fn save_when_still(
    changes: Receiver<()>,
    still: Duration,
    on_main: impl Fn(Box<dyn FnOnce() + Send>) + Send + 'static,
    save: impl Fn() + Clone + Send + 'static,
) {
    thread::spawn(move || {
        while changes.recv().is_ok() {
            while changes.recv_timeout(still).is_ok() {}
            on_main(Box::new(save.clone()));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The app and the plugin in small: a main thread that takes the lock for each move and answers what the save asks it while it has the lock.
    #[test]
    fn a_save_that_meets_a_move_does_not_freeze_the_main_thread() {
        type Job = Box<dyn FnOnce() + Send>;
        let (to_main, main_jobs) = channel::<Job>();
        let (changed, changes) = channel();
        let record = std::sync::Arc::new(std::sync::Mutex::new(()));
        let main = thread::spawn(move || main_jobs.into_iter().for_each(|job| job()));
        let main_id = main.thread().id();

        let (saving, save_began) = channel();
        let (saved, save_ended) = channel();
        let (ask, lock) = (to_main.clone(), record.clone());
        let save = move || {
            let _held = lock.lock().unwrap();
            let _ = saving.send(());
            if thread::current().id() != main_id {
                // As the plugin does from another thread: the size is asked of the main thread, once the move below is ahead of the question.
                thread::sleep(Duration::from_millis(100));
                let (answer, size) = channel();
                ask.send(Box::new(move || answer.send(()).unwrap_or(()))).unwrap();
                let _ = size.recv();
            }
            let _ = saved.send(());
        };
        let on_main = to_main.clone();
        save_when_still(changes, Duration::from_millis(10), move |job| on_main.send(job).unwrap(), save);

        changed.send(()).unwrap();
        save_began.recv_timeout(Duration::from_secs(5)).expect("the save began");
        let (moved, handled) = channel();
        to_main
            .send(Box::new(move || {
                let _held = record.lock().unwrap();
                let _ = moved.send(());
            }))
            .unwrap();
        handled.recv_timeout(Duration::from_secs(5)).expect("the main thread handled the move");
        save_ended.recv_timeout(Duration::from_secs(5)).expect("the save ended");
    }

    #[test]
    fn it_saves_once_when_the_changes_stop_and_again_after_the_next() {
        let (changed, changes) = channel();
        let (saved, saves) = channel();
        for _ in 0..5 {
            changed.send(()).unwrap();
        }
        save_when_still(changes, Duration::from_millis(50), |job| job(), move || saved.send(()).unwrap());
        saves.recv_timeout(Duration::from_secs(5)).expect("saved once they stopped");
        assert!(saves.recv_timeout(Duration::from_millis(300)).is_err(), "only once");
        changed.send(()).unwrap();
        saves.recv_timeout(Duration::from_secs(5)).expect("saved after the next change");
    }
}
