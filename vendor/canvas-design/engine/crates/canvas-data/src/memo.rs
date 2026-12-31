//! What was worked out for a text before. The columns of a data file mostly hold the same texts again and again, and
//! looking one up takes far less time than reading it.

use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// A quick hash for the texts of a file.
#[derive(Clone, Default)]
pub struct Quick(u64);

impl Hasher for Quick {
    fn finish(&self) -> u64 {
        self.0 ^ (self.0 >> 29)
    }
    fn write(&mut self, bytes: &[u8]) {
        let (words, rest) = bytes.as_chunks::<8>();
        for word in words {
            self.write_u64(u64::from_le_bytes(*word));
        }
        if !rest.is_empty() {
            let mut word = [0; 8];
            word[..rest.len()].copy_from_slice(rest);
            self.write_u64(u64::from_le_bytes(word));
        }
    }
    fn write_u8(&mut self, n: u8) {
        self.write_u64(n.into());
    }
    fn write_usize(&mut self, n: usize) {
        self.write_u64(n as u64);
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0.rotate_left(5) ^ n).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
}

/// A map from texts that is quick to ask.
pub type Texts<K, V> = HashMap<K, V, BuildHasherDefault<Quick>>;

/// The most texts that are remembered.
const MOST: usize = 1 << 16;
/// After so many texts it is clear whether they come again.
const TRIED: u32 = 1 << 14;
/// Longer ones seldom come again.
const LETTERS: usize = 60;

/// Remembers what a text gave, unless hardly any comes twice.
#[derive(Clone, Debug)]
pub struct Memo<V> {
    known: Texts<Box<str>, V>,
    /// The text before this one, which often is the same.
    last: Option<(Box<str>, V)>,
    asked: u32,
    found: u32,
}

impl<V> Default for Memo<V> {
    fn default() -> Self {
        Self {
            known: Texts::with_hasher(BuildHasherDefault::new()),
            last: None,
            asked: 0,
            found: 0,
        }
    }
}

impl<V: Copy> Memo<V> {
    fn is_idle(&self) -> bool {
        self.asked >= TRIED && self.found < self.asked / 2
    }

    pub fn get(&mut self, text: &str) -> Option<V> {
        if text.len() > LETTERS {
            return None;
        }
        if let Some((last, value)) = &self.last
            && **last == *text
        {
            return Some(*value);
        }
        if self.is_idle() {
            return None;
        }
        if self.asked >= 2 * TRIED {
            (self.asked, self.found) = (self.asked / 2, self.found / 2);
        }
        self.asked += 1;
        let value = self.known.get(text).copied()?;
        self.found += 1;
        Some(value)
    }

    pub fn put(&mut self, text: &str, value: V) {
        if text.len() > LETTERS || self.is_idle() {
            return;
        }
        self.last = Some((text.into(), value));
        if self.known.len() < MOST {
            self.known.insert(text.into(), value);
        }
    }
}
