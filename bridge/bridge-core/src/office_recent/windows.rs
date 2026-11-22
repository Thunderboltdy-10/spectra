//! Read saved document paths from an already running Office application.

use ::windows::Win32::System::{
    Com::{
        CLSIDFromProgID, COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize,
        DISPATCH_METHOD, DISPATCH_PROPERTYGET, DISPPARAMS, IDispatch,
    },
    Ole::GetActiveObject,
    Variant::{VARIANT, VT_BSTR, VT_DISPATCH, VT_I4, VariantClear},
};
use windows_core::{GUID, Interface, PCWSTR, w};

pub fn open_targets(app: &str) -> Vec<String> {
    let (program, collection) = match app {
        "word" => (w!("Word.Application"), w!("Documents")),
        "excel" => (w!("Excel.Application"), w!("Workbooks")),
        "powerpoint" => (w!("PowerPoint.Application"), w!("Presentations")),
        _ => return Vec::new(),
    };
    let Ok(_apartment) = Apartment::initialize() else { return Vec::new() };
    read_collection(program, collection).unwrap_or_default()
}

struct Apartment;

impl Apartment {
    fn initialize() -> windows_core::Result<Self> {
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()? };
        Ok(Self)
    }
}

impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

fn read_collection(program: PCWSTR, collection: PCWSTR) -> windows_core::Result<Vec<String>> {
    // GetActiveObject only connects to an existing instance. The list must
    // never start Office or open anything in it.
    let mut running = None;
    unsafe { GetActiveObject(&CLSIDFromProgID(program)?, None, &mut running)? };
    let Some(running) = running else { return Ok(Vec::new()) };
    let app: IDispatch = running.cast()?;
    let documents = read(&app, collection, None)?;
    let Some(documents) = documents.dispatch() else { return Ok(Vec::new()) };
    let count = read(documents, w!("Count"), None)?.integer().unwrap_or(0);
    Ok((1..=count)
        .filter_map(|index| {
            let document = read(documents, w!("Item"), Some(index)).ok()?;
            read(document.dispatch()?, w!("FullName"), None).ok()?.string()
        })
        .collect())
}

fn read(object: &IDispatch, name: PCWSTR, index: Option<i32>) -> windows_core::Result<Value> {
    let mut id = 0;
    let interface = GUID::zeroed();
    let mut parameters = DISPPARAMS::default();
    let mut argument = VARIANT::default();
    if let Some(index) = index {
        // The default variant starts empty. This argument stores an i32 inline.
        unsafe {
            let value = &mut *argument.Anonymous.Anonymous;
            value.vt = VT_I4;
            value.Anonymous.lVal = index;
        }
        parameters.rgvarg = &mut argument;
        parameters.cArgs = 1;
    }
    let mut result = Value(VARIANT::default());
    unsafe {
        object.GetIDsOfNames(&interface, &name, 1, 0, &mut id)?;
        object.Invoke(id, &interface, 0, DISPATCH_PROPERTYGET | DISPATCH_METHOD, &parameters, Some(&mut result.0), None, None)?;
    }
    Ok(result)
}

struct Value(VARIANT);

impl Value {
    fn dispatch(&self) -> Option<&IDispatch> {
        let value = unsafe { &*self.0.Anonymous.Anonymous };
        (value.vt == VT_DISPATCH).then(|| unsafe { value.Anonymous.pdispVal.as_ref() }).flatten()
    }

    fn integer(&self) -> Option<i32> {
        let value = unsafe { &*self.0.Anonymous.Anonymous };
        if value.vt == VT_I4 {
            Some(unsafe { value.Anonymous.lVal })
        } else {
            None
        }
    }

    fn string(&self) -> Option<String> {
        let value = unsafe { &*self.0.Anonymous.Anonymous };
        (value.vt == VT_BSTR).then(|| unsafe { value.Anonymous.bstrVal.to_string() })
    }
}

impl Drop for Value {
    fn drop(&mut self) {
        let _ = unsafe { VariantClear(&mut self.0) };
    }
}
