//! OneNote for Windows through COM, on one dedicated single-threaded apartment.
//!
//! * Calls go through `IApplication`'s vtable. The slot layout and every
//!   parameter type were read from the installed type library
//!   (`{0EA692EE-BB50-4E3C-AEF0-356D91732725}` 1.1, see
//!   `examples/onenote_typelib.rs` and docs/onenote/spike-results.md run 3).
//! * One thread owns the COM object. Everything else sends it a job and waits
//!   with a timeout, so a OneNote that hangs on a dialog never blocks sync.
//!   While a call has been running past that timeout, new calls are refused
//!   at once as busy instead of each waiting behind it; one still running
//!   after `ABANDON_AFTER` is left behind and a fresh COM thread takes over.
//! * A message filter retries calls OneNote rejects while it is busy, for a
//!   bounded time, then gives up with `RPC_E_CALL_REJECTED`.
//! * OneNote is never started just to look: `is_running` checks for the
//!   process first and the provider skips the pass when it is closed.

#![allow(non_snake_case, dead_code)]

use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use windows::core::{implement, interface, IUnknown, BSTR, GUID, HRESULT};
use windows::Win32::Media::Audio::{CoRegisterMessageFilter, IMessageFilter, IMessageFilter_Impl};
use windows::Win32::Media::HTASK;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, IDispatch, IDispatch_Impl, IDispatch_Vtbl, CLSCTX_LOCAL_SERVER,
    COINIT_APARTMENTTHREADED, INTERFACEINFO,
};

use super::{CreateKind, OneNoteError, PageInfo, Scope};

/// `OneNote.Application` (the CLSID that ProgID resolves to on this machine class).
const CLSID_ONENOTE: GUID = GUID::from_u128(0xDC67E480_C3CB_49F8_8232_60B0C2056C8E);
/// `xs2013`: the current schema, which every call uses.
const XS_2013: i32 = 2;
/// How long the message filter keeps retrying a call OneNote rejected.
const RETRY_FOR_MS: u32 = 8_000;
/// How long a caller waits for the COM thread before reporting OneNote busy.
pub const CALL_TIMEOUT: Duration = Duration::from_secs(60);
/// A call slower than this is named in the log: OneNote answers in
/// milliseconds when nothing else holds it.
const SLOW_CALL: Duration = Duration::from_secs(5);

#[interface("452AC71A-B655-4967-A208-A4CC39DD7949")]
unsafe trait IApplication: IDispatch {
    // slot 7
    fn GetHierarchy(&self, start: *const u16, scope: i32, out: *mut BSTR, schema: i32) -> HRESULT;
    fn UpdateHierarchy(&self, changes: *const u16, schema: i32) -> HRESULT;
    fn OpenHierarchy(&self, path: *const u16, relative_to: *const u16, out: *mut BSTR, create: i32) -> HRESULT;
    fn DeleteHierarchy(&self, id: *const u16, expected_last_modified: f64, permanently: i16) -> HRESULT;
    fn CreateNewPage(&self, section: *const u16, out: *mut BSTR, style: i32) -> HRESULT;
    fn CloseNotebook(&self, id: *const u16, force: i16) -> HRESULT;
    fn GetHierarchyParent(&self, id: *const u16, out: *mut BSTR) -> HRESULT;
    fn GetPageContent(&self, page: *const u16, out: *mut BSTR, info: i32, schema: i32) -> HRESULT;
    fn UpdatePageContent(&self, xml: *const u16, expected_last_modified: f64, schema: i32, force: i16) -> HRESULT;
    fn GetBinaryPageContent(&self, page: *const u16, callback: *const u16, out: *mut BSTR) -> HRESULT;
    fn DeletePageContent(&self, page: *const u16, object: *const u16, expected_last_modified: f64, force: i16) -> HRESULT;
    fn NavigateTo(&self, id: *const u16, object: *const u16, new_window: i16) -> HRESULT;
    fn NavigateToUrl(&self, url: *const u16, new_window: i16) -> HRESULT;
    fn Publish(&self, id: *const u16, path: *const u16, format: i32, exporter: *const u16) -> HRESULT;
    fn OpenPackage(&self, path: *const u16, dest: *const u16, out: *mut BSTR) -> HRESULT;
    fn GetHyperlinkToObject(&self, id: *const u16, object: *const u16, out: *mut BSTR) -> HRESULT;
    fn FindPages(&self, start: *const u16, query: *const u16, out: *mut BSTR, unindexed: i16, display: i16, schema: i32) -> HRESULT;
    fn FindMeta(&self, start: *const u16, name: *const u16, out: *mut BSTR, unindexed: i16, schema: i32) -> HRESULT;
    fn GetSpecialLocation(&self, location: i32, out: *mut BSTR) -> HRESULT;
    fn MergeFiles(&self, base: *const u16, a: *const u16, b: *const u16, target: *const u16) -> HRESULT;
    fn QuickFiling(&self, out: *mut *mut core::ffi::c_void) -> HRESULT;
    // slot 28
    fn SyncHierarchy(&self, id: *const u16) -> HRESULT;
}

#[implement(IMessageFilter)]
struct BusyRetry;

impl IMessageFilter_Impl for BusyRetry_Impl {
    fn HandleInComingCall(&self, _call_type: u32, _caller: HTASK, _tick: u32, _info: *const INTERFACEINFO) -> u32 {
        0 // SERVERCALL_ISHANDLED
    }
    fn RetryRejectedCall(&self, _callee: HTASK, elapsed_ms: u32, reject_type: u32) -> u32 {
        // SERVERCALL_RETRYLATER (2): try again shortly, for a bounded time.
        if reject_type == 2 && elapsed_ms < RETRY_FOR_MS { 150 } else { u32::MAX }
    }
    fn MessagePending(&self, _callee: HTASK, _tick: u32, _pending_type: u32) -> u32 {
        2 // PENDINGMSG_WAITDEFPROCESS
    }
}

type Job = Box<dyn FnOnce(&mut Session) + Send>;

struct Session {
    app: Option<IApplication>,
}

impl Session {
    fn app(&mut self) -> Result<&IApplication, OneNoteError> {
        self.connect(false)
    }

    /// `start`: a person asked for this (opening a page, saving), so OneNote
    /// may be started in the background (no window, about 0.4 s measured).
    fn connect(&mut self, start: bool) -> Result<&IApplication, OneNoteError> {
        if self.app.is_none() {
            if !start && !is_running() {
                return Err(OneNoteError::Closed);
            }
            let app: IApplication = unsafe { CoCreateInstance(&CLSID_ONENOTE, None::<&IUnknown>, CLSCTX_LOCAL_SERVER) }
                .map_err(|error| OneNoteError::from_windows(error.code()))?;
            self.app = Some(app);
        }
        Ok(self.app.as_ref().expect("connected"))
    }

    /// Run one call; a broken connection (OneNote quit or restarted) is
    /// dropped so the next call reconnects.
    fn call(&mut self, run: impl FnOnce(&IApplication) -> HRESULT) -> Result<(), OneNoteError> {
        let app = self.app()?;
        let result = run(app);
        if result.is_ok() {
            return Ok(());
        }
        let error = OneNoteError::from_windows(result);
        if matches!(error, OneNoteError::Disconnected) {
            self.app = None;
        }
        Err(error)
    }
}

/// A handle to the COM thread. Cheap to clone; the thread ends when the last
/// handle is dropped.
#[derive(Clone)]
pub struct ComOneNote {
    worker: Arc<Mutex<Worker>>,
}

/// One COM thread and what it is running now: when the call began and which
/// call it is, so "Show logs" can name a call that never came back.
struct Worker {
    jobs: Sender<Job>,
    running: Arc<Mutex<Option<(Instant, &'static str)>>>,
}

impl Worker {
    fn spawn() -> (Self, JoinHandle<()>) {
        let (jobs, receiver) = mpsc::channel::<Job>();
        let handle = std::thread::Builder::new()
            .name("onenote-com".into())
            .spawn(move || run(receiver))
            .expect("spawn OneNote COM thread");
        (Self { jobs, running: Arc::default() }, handle)
    }
}

/// A call still running after this is given up on: its thread is left to
/// finish on its own and the next call starts a fresh connection, so one
/// call OneNote never answers does not stop sync until the Bridge restarts.
pub const ABANDON_AFTER: Duration = Duration::from_secs(180);

pub struct ComThread {
    handle: Option<JoinHandle<()>>,
}

impl Drop for ComThread {
    fn drop(&mut self) {
        // The thread exits once every sender is gone; nothing to join eagerly.
        self.handle.take();
    }
}

impl ComOneNote {
    pub fn start() -> (Self, ComThread) {
        let (worker, handle) = Worker::spawn();
        (Self { worker: Arc::new(Mutex::new(worker)) }, ComThread { handle: Some(handle) })
    }

    /// Start OneNote in the background if it is closed. Only for things a
    /// person asked for; polling never calls this.
    pub fn launch(&self) -> Result<(), OneNoteError> {
        self.exec("Connect", |session| session.connect(true).map(|_| ()))
    }

    fn exec<T: Send + 'static>(
        &self,
        what: &'static str,
        job: impl FnOnce(&mut Session) -> Result<T, OneNoteError> + Send + 'static,
    ) -> Result<T, OneNoteError> {
        let (jobs, running) = {
            let mut worker = self.worker.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let stuck = *worker.running.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some((since, call)) = stuck {
                if since.elapsed() >= ABANDON_AFTER {
                    eprintln!("[onenote] {call} did not return in {}s; reconnecting to OneNote", since.elapsed().as_secs());
                    let (fresh, _handle) = Worker::spawn();
                    *worker = fresh;
                } else if since.elapsed() >= CALL_TIMEOUT {
                    return Err(OneNoteError::Busy(format!("an earlier call ({call}) has not returned")));
                }
            }
            (worker.jobs.clone(), worker.running.clone())
        };
        let (reply, answer) = mpsc::channel();
        let queued = Instant::now();
        jobs.send(Box::new(move |session| {
            // A caller may already have timed out behind a stuck COM call.
            // In particular, never start a write its caller is retrying.
            if queued.elapsed() >= CALL_TIMEOUT {
                return;
            }
            let began = Instant::now();
            *running.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some((began, what));
            let result = job(session);
            *running.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
            if began.elapsed() >= SLOW_CALL {
                eprintln!("[onenote] {what} took {}ms", began.elapsed().as_millis());
            }
            let _ = reply.send(result);
        }))
        .map_err(|_| OneNoteError::Unavailable("OneNote connection stopped".into()))?;
        answer.recv_timeout(CALL_TIMEOUT.saturating_sub(queued.elapsed())).unwrap_or(Err(OneNoteError::Busy(format!("{what} timed out"))))
    }
}

fn run(receiver: Receiver<Job>) {
    unsafe {
        if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_err() {
            return;
        }
        let filter: IMessageFilter = BusyRetry.into();
        let _ = CoRegisterMessageFilter(&filter, None);
    }
    let mut session = Session { app: None };
    // A single-threaded apartment must keep its message queue moving. OneNote
    // sends messages to every COM window while it works; one this thread
    // leaves unread holds OneNote, and the next call waits a minute or more.
    loop {
        match receiver.recv_timeout(PUMP_EVERY) {
            Ok(job) => job(&mut session),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
        pump_messages();
    }
    session.app = None;
    unsafe {
        let _ = CoRegisterMessageFilter(None::<&IMessageFilter>, None);
        CoUninitialize();
    }
}

/// How often the idle COM thread reads its message queue.
const PUMP_EVERY: Duration = Duration::from_millis(15);

fn pump_messages() {
    use windows::Win32::UI::WindowsAndMessaging::{DispatchMessageW, PeekMessageW, TranslateMessage, MSG, PM_REMOVE};
    let mut message = MSG::default();
    // SAFETY: plain Win32 message loop on this thread's own queue.
    unsafe {
        while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
}

fn wide(value: &str) -> BSTR {
    BSTR::from(value)
}

/// The BSTR pointer itself. `BSTR::as_ptr` hands an empty string back as a
/// pointer to a static `0u16`, which is not a BSTR: the marshaller reads the
/// length before it and crashes. COM's empty BSTR is null.
fn raw(value: &BSTR) -> *const u16 {
    // SAFETY: BSTR is a transparent wrapper over the string pointer.
    unsafe { std::mem::transmute_copy(value) }
}

/// Whether OneNote for Windows is installed: its COM class is registered.
/// Reads the registry only.
pub fn installed() -> bool {
    use windows::core::w;
    use windows::Win32::System::Com::CLSIDFromProgID;
    unsafe { CLSIDFromProgID(w!("OneNote.Application")) }.is_ok()
}

/// Whether ONENOTE.EXE is running for this user. Never starts it.
pub fn is_running() -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return false };
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut found = false;
        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                let len = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
                if String::from_utf16_lossy(&entry.szExeFile[..len]).eq_ignore_ascii_case("ONENOTE.EXE") {
                    found = true;
                    break;
                }
                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);
        found
    }
}

impl super::OneNoteApi for ComOneNote {
    fn is_running(&self) -> bool {
        is_running()
    }

    // Strings cross to the COM thread as `String`; BSTRs are made there
    // (they are not `Send`) and live until the call returns.

    fn hierarchy(&self, start: &str, scope: Scope) -> Result<String, OneNoteError> {
        let start = start.to_string();
        self.exec("GetHierarchy", move |session| {
            let (start, mut out) = (wide(&start), BSTR::new());
            session.call(|app| unsafe { app.GetHierarchy(raw(&start), scope as i32, &mut out, XS_2013) })?;
            Ok(out.to_string())
        })
    }

    fn page_content(&self, page_id: &str, info: PageInfo) -> Result<String, OneNoteError> {
        let page = page_id.to_string();
        self.exec("GetPageContent", move |session| {
            let (page, mut out) = (wide(&page), BSTR::new());
            session.call(|app| unsafe { app.GetPageContent(raw(&page), &mut out, info as i32, XS_2013) })?;
            Ok(out.to_string())
        })
    }

    fn binary(&self, page_id: &str, callback_id: &str) -> Result<String, OneNoteError> {
        let (page, callback) = (page_id.to_string(), callback_id.to_string());
        self.exec("GetBinaryPageContent", move |session| {
            let (page, callback, mut out) = (wide(&page), wide(&callback), BSTR::new());
            session.call(|app| unsafe { app.GetBinaryPageContent(raw(&page), raw(&callback), &mut out) })?;
            Ok(out.to_string())
        })
    }

    fn update_page(&self, xml: &str, expected_last_modified: Option<f64>) -> Result<(), OneNoteError> {
        let xml = xml.to_string();
        self.exec("UpdatePageContent", move |session| {
            let xml = wide(&xml);
            session.call(|app| unsafe { app.UpdatePageContent(raw(&xml), expected_last_modified.unwrap_or(0.0), XS_2013, 0) })
        })
    }

    fn delete_page_object(&self, page_id: &str, object_id: &str, expected_last_modified: Option<f64>) -> Result<(), OneNoteError> {
        let (page, object) = (page_id.to_string(), object_id.to_string());
        self.exec("DeletePageContent", move |session| {
            let (page, object) = (wide(&page), wide(&object));
            session.call(|app| unsafe { app.DeletePageContent(raw(&page), raw(&object), expected_last_modified.unwrap_or(0.0), 0) })
        })
    }

    fn create_page(&self, section_id: &str) -> Result<String, OneNoteError> {
        let section = section_id.to_string();
        self.exec("CreateNewPage", move |session| {
            let (section, mut out) = (wide(&section), BSTR::new());
            // npsBlankPageWithTitle = 1
            session.call(|app| unsafe { app.CreateNewPage(raw(&section), &mut out, 1) })?;
            Ok(out.to_string())
        })
    }

    fn update_hierarchy(&self, xml: &str) -> Result<(), OneNoteError> {
        let xml = xml.to_string();
        self.exec("UpdateHierarchy", move |session| {
            let xml = wide(&xml);
            session.call(|app| unsafe { app.UpdateHierarchy(raw(&xml), XS_2013) })
        })
    }

    fn open_hierarchy(&self, path: &str, relative_to: &str, create: CreateKind) -> Result<String, OneNoteError> {
        let (path, relative_to) = (path.to_string(), relative_to.to_string());
        self.exec("OpenHierarchy", move |session| {
            let (path, relative_to, mut out) = (wide(&path), wide(&relative_to), BSTR::new());
            session.call(|app| unsafe { app.OpenHierarchy(raw(&path), raw(&relative_to), &mut out, create as i32) })?;
            Ok(out.to_string())
        })
    }

    fn delete_hierarchy(&self, id: &str, expected_last_modified: Option<f64>) -> Result<(), OneNoteError> {
        let id = id.to_string();
        // Never permanently: deleted pages go to OneNote's recycle bin.
        self.exec("DeleteHierarchy", move |session| {
            let id = wide(&id);
            session.call(|app| unsafe { app.DeleteHierarchy(raw(&id), expected_last_modified.unwrap_or(0.0), 0) })
        })
    }

    fn sync_hierarchy(&self, id: &str) -> Result<(), OneNoteError> {
        let id = id.to_string();
        self.exec("SyncHierarchy", move |session| {
            let id = wide(&id);
            session.call(|app| unsafe { app.SyncHierarchy(raw(&id)) })
        })
    }

    fn navigate_to(&self, id: &str) -> Result<(), OneNoteError> {
        let id = id.to_string();
        self.exec("NavigateTo", move |session| {
            let (id, object) = (wide(&id), BSTR::new());
            session.call(|app| unsafe { app.NavigateTo(raw(&id), raw(&object), 0) })
        })
    }

    fn navigate_to_url(&self, url: &str) -> Result<(), OneNoteError> {
        let url = url.to_string();
        self.exec("NavigateToUrl", move |session| {
            let url = wide(&url);
            session.call(|app| unsafe { app.NavigateToUrl(raw(&url), 0) })
        })
    }

    fn publish(&self, id: &str, path: &str, format: super::PublishFormat) -> Result<(), OneNoteError> {
        let (id, path) = (id.to_string(), path.to_string());
        self.exec("Publish", move |session| {
            let (id, path, exporter) = (wide(&id), wide(&path), BSTR::new());
            session.call(|app| unsafe { app.Publish(raw(&id), raw(&path), format as i32, raw(&exporter)) })
        })
    }

    fn hyperlink(&self, id: &str) -> Result<String, OneNoteError> {
        let id = id.to_string();
        self.exec("GetHyperlinkToObject", move |session| {
            let (id, object, mut out) = (wide(&id), BSTR::new(), BSTR::new());
            session.call(|app| unsafe { app.GetHyperlinkToObject(raw(&id), raw(&object), &mut out) })?;
            Ok(out.to_string())
        })
    }
}

