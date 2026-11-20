//! Phase 0 · S-1: read the installed OneNote type library and print every
//! interface's methods with their vtable offsets. Read-only: no notebook is
//! touched and OneNote is not started.
#[cfg(windows)]
fn main() -> windows::core::Result<()> {
    use windows::core::{BSTR, GUID};
    use windows::Win32::System::Com::*;
    use windows::Win32::System::Ole::LoadRegTypeLib;
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let lib = LoadRegTypeLib(&GUID::from_u128(0x0EA692EE_BB50_4E3C_AEF0_356D91732725), 1, 1, 0)?;
        for index in 0..lib.GetTypeInfoCount() {
            let info = lib.GetTypeInfo(index)?;
            let attr = info.GetTypeAttr()?;
            let (kind, guid, funcs, flags) = ((*attr).typekind, (*attr).guid, (*attr).cFuncs, (*attr).wTypeFlags);
            let mut name = BSTR::new();
            info.GetDocumentation(-1, Some(&mut name), None, std::ptr::null_mut(), None)?;
            if name == "IApplication" { println!("{:?} {} {{{:?}}} funcs={} flags={:#x}", kind, name, guid, funcs, flags); }
            for f in 0..funcs as u32 {
                let desc = info.GetFuncDesc(f)?;
                let mut fname = BSTR::new();
                info.GetDocumentation((*desc).memid, Some(&mut fname), None, std::ptr::null_mut(), None)?;
                let params: Vec<String> = (0..(*desc).cParams as usize).map(|p| {
                    let e = &*(*desc).lprgelemdescParam.add(p);
                    let vt = e.tdesc.vt.0;
                    let inner = if vt == 26 { (*e.tdesc.Anonymous.lptdesc).vt.0 } else { 0 };
                    format!("vt{}{}/f{:#x}", vt, if vt == 26 { format!("->{}", inner) } else { String::new() }, e.Anonymous.paramdesc.wParamFlags.0)
                }).collect();
                if name == "IApplication" { println!("   slot={:>2} {} ({})", (*desc).oVft as usize / 8, fname, params.join(", ")); }
                info.ReleaseFuncDesc(desc);
            }
            info.ReleaseTypeAttr(attr);
        }
    }
    Ok(())
}
#[cfg(not(windows))]
fn main() {}
