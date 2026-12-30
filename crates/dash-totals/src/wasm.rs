//! The totals of a file as a WebAssembly module, for the page in that file. It speaks as the module of the canvas does
//! (`crates/dash-page`): call `alloc` for a buffer, write a request into it, call `open` or `call`, read the answer from
//! the pointer and length packed into the result (the pointer in the high 32 bits), and give both buffers back with
//! `dealloc`. It needs nothing from the page.

use std::cell::RefCell;

use canvas_metrics::{Code, Problem};
use serde_json::json;

use crate::Totals;

thread_local! {
    /// The pages that were opened, one after the other.
    static PAGES: RefCell<Vec<Totals>> = RefCell::default();
}

/// A buffer of `len` bytes for the page to write into.
#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// Give a buffer back.
///
/// # Safety
/// `ptr` and `len` must come from `alloc`, or from the result of a call, and be given back once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    // SAFETY: `alloc` and `hand_over` give out boxed slices of exactly this length.
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Open a page. The bytes are its totals and then the rows of each ticked table, unpacked, and before each of them its
/// length in four bytes, the lowest first. The answer is the number of the page for `call`.
///
/// # Safety
/// `ptr` must point to `len` bytes that were written after `alloc`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn open(ptr: *const u8, len: usize) -> u64 {
    // SAFETY: promised by the caller.
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    let opened = parts(bytes).and_then(|parts| match &parts[..] {
        [page, rows @ ..] => Totals::open(page, rows).ok(),
        [] => None,
    });
    hand_over(match opened {
        Some(totals) => PAGES.with_borrow_mut(|pages| {
            pages.push(totals);
            json!({ "ok": pages.len() - 1 }).to_string()
        }),
        None => {
            let message = "The numbers in this file cannot be read. It may be damaged.";
            json!({ "error": Problem::new(Code::Unsupported, message) }).to_string()
        }
    })
}

/// Answer a request about a page.
///
/// # Safety
/// `ptr` must point to `len` bytes that were written after `alloc`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn call(page: usize, ptr: *const u8, len: usize) -> u64 {
    // SAFETY: promised by the caller.
    let request = unsafe { std::slice::from_raw_parts(ptr, len) };
    let request = String::from_utf8_lossy(request);
    hand_over(PAGES.with_borrow_mut(|pages| pages[page].answer(&request)))
}

fn parts(mut bytes: &[u8]) -> Option<Vec<&[u8]>> {
    let mut all = Vec::new();
    while let Some((length, rest)) = bytes.split_first_chunk::<4>() {
        let (part, rest) = rest.split_at_checked(u32::from_le_bytes(*length) as usize)?;
        all.push(part);
        bytes = rest;
    }
    bytes.is_empty().then_some(all)
}

fn hand_over(answer: String) -> u64 {
    let answer = answer.into_bytes().into_boxed_slice();
    let len = answer.len() as u64;
    let ptr = Box::into_raw(answer).cast::<u8>() as usize as u64;
    ptr << 32 | len
}
