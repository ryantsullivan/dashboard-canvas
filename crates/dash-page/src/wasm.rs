//! Plain memory and JSON: call `alloc` for a buffer, write a request into it, call `call`, `load` or `sentence`, read
//! the answer from the pointer and length packed into the result (the pointer in the high 32 bits), and give both
//! buffers back with `dealloc`. It needs nothing from the page: it has no clock and no randomness.

use std::cell::RefCell;

use crate::Session;

thread_local! {
    static SESSION: RefCell<Session> = RefCell::default();
}

/// A buffer of `len` bytes for the page to write a request into.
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

/// Answer a request to the metrics engine.
///
/// # Safety
/// `ptr` must point to `len` bytes that were written after `alloc`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn call(ptr: *const u8, len: usize) -> u64 {
    // SAFETY: promised by the caller.
    let request = unsafe { std::slice::from_raw_parts(ptr, len) };
    answer(|session| session.metrics(&String::from_utf8_lossy(request)))
}

/// Take a large table as bytes.
///
/// # Safety
/// `ptr` must point to `len` bytes that were written after `alloc`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn load(ptr: *const u8, len: usize) -> u64 {
    // SAFETY: promised by the caller.
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    answer(|session| session.load(bytes))
}

/// Answer a request about a sentence.
///
/// # Safety
/// `ptr` must point to `len` bytes that were written after `alloc`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sentence(ptr: *const u8, len: usize) -> u64 {
    // SAFETY: promised by the caller.
    let request = unsafe { std::slice::from_raw_parts(ptr, len) };
    answer(|session| session.sentence(&String::from_utf8_lossy(request)))
}

fn answer(work: impl FnOnce(&mut Session) -> String) -> u64 {
    let answer = SESSION.with_borrow_mut(work).into_bytes().into_boxed_slice();
    let len = answer.len() as u64;
    let ptr = Box::into_raw(answer).cast::<u8>() as usize as u64;
    ptr << 32 | len
}
