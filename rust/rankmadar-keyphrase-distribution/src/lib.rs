//! Keyphrase distribution — an independent RankMadar assessment.
//!
//! Deliberately not a translation of any third-party implementation: the region model, the
//! thresholds and the wording are defined here, from the product requirement "is the keyphrase
//! present throughout the text, or only in one place?".
//!
//! Evidence model: the document is split into regions (paragraphs and headings). A region is a
//! hit when it contains the keyphrase as a whole phrase. The assessment then reports one of four
//! states plus a 0–100 score and actionable advice in Arabic and English.
//!
//! Sources are listed in PROVENANCE.md; this file contains no third-party copy.

// `unsafe` is confined to the WebAssembly FFI boundary at the bottom of this file.
#![deny(unsafe_op_in_unsafe_fn)]

use std::collections::HashMap;

/// Minimum word count for the assessment to be meaningful. Below this, the honest answer is
/// "not applicable": two paragraphs cannot demonstrate a distribution.
pub const MIN_WORDS: usize = 150;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DistributionState {
    NotApplicable,
    Missing,
    Concentrated,
    Uneven,
    Even,
}

impl DistributionState {
    pub fn as_str(self) -> &'static str {
        match self {
            DistributionState::NotApplicable => "not_applicable",
            DistributionState::Missing => "missing",
            DistributionState::Concentrated => "concentrated",
            DistributionState::Uneven => "uneven",
            DistributionState::Even => "even",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Distribution {
    pub state: DistributionState,
    pub score: u8,
    /// Regions that contain the keyphrase / regions considered.
    pub regions_with_hit: usize,
    pub regions_total: usize,
    /// Share of all hits that fall inside the busiest single region, 0–100.
    pub busiest_share: u8,
    pub hits: usize,
    pub words: usize,
}

impl Distribution {
    /// Recommendation in the requested language. Original wording.
    pub fn recommendation(&self, lang: &str) -> String {
        let ar = lang.eq_ignore_ascii_case("ar");
        match self.state {
            DistributionState::NotApplicable => {
                if ar {
                    "النص أقصر من أن يُقاس توزيع العبارة عليه؛ اكتب محتوى أطول قبل الحكم."
                        .to_string()
                } else {
                    "The text is too short to judge keyphrase distribution; write more content first."
                        .to_string()
                }
            }
            DistributionState::Missing => {
                if ar {
                    "العبارة المفتاحية غير موجودة في النص؛ أدخلها في مقدمة الصفحة وأحد العناوين الفرعية."
                        .to_string()
                } else {
                    "The keyphrase does not appear in the text; add it to the introduction and one subheading."
                        .to_string()
                }
            }
            DistributionState::Concentrated => {
                if ar {
                    format!(
                        "العبارة متركزة في فقرة واحدة ({}% من التكرارات)؛ وزّعها على فقرات أخرى دون حشو.",
                        self.busiest_share
                    )
                } else {
                    format!(
                        "The keyphrase is concentrated in one paragraph ({}% of its occurrences); spread it across other sections without stuffing.",
                        self.busiest_share
                    )
                }
            }
            DistributionState::Uneven => {
                if ar {
                    format!(
                        "العبارة موجودة في {}/{} من الأقسام؛ أضفها إلى قسم آخر على الأقل.",
                        self.regions_with_hit, self.regions_total
                    )
                } else {
                    format!(
                        "The keyphrase appears in {}/{} sections; add it to at least one more.",
                        self.regions_with_hit, self.regions_total
                    )
                }
            }
            DistributionState::Even => {
                if ar {
                    "العبارة موزّعة توزيعاً جيداً على أقسام النص؛ حافظ على هذا التوازن دون تكرار زائد."
                        .to_string()
                } else {
                    "The keyphrase is well distributed across the text; keep the balance without overusing it."
                        .to_string()
                }
            }
        }
    }
}

pub mod arabic;
pub mod content;
pub mod keyphrases;
pub mod score;
pub use arabic::{
    contains_phrase as contains_phrase_shared, count_phrase as count_phrase_shared,
    normalize as normalize_arabic, tokenize, word_count,
};

fn normalize(input: &str, lang: &str) -> String {
    if lang.eq_ignore_ascii_case("ar") {
        normalize_arabic(input)
    } else {
        input.to_lowercase()
    }
}

/// Whole-phrase, Unicode-aware containment. Boundaries are word boundaries so "pet" does not
/// match "petrol" and Arabic phrases match across whitespace variants.
pub fn contains_phrase(haystack_norm: &str, needle_norm: &str) -> bool {
    if needle_norm.is_empty() {
        return false;
    }
    let mut from = 0usize;
    while let Some(pos) = haystack_norm[from..].find(needle_norm) {
        let start = from + pos;
        let end = start + needle_norm.len();
        let before_ok = haystack_norm[..start]
            .chars()
            .next_back()
            .is_none_or(|c| !c.is_alphanumeric());
        let after_ok = haystack_norm[end..]
            .chars()
            .next()
            .is_none_or(|c| !c.is_alphanumeric());
        if before_ok && after_ok {
            return true;
        }
        from = start + needle_norm.chars().next().map_or(1, |c| c.len_utf8());
        if from >= haystack_norm.len() {
            break;
        }
    }
    false
}

fn count_occurrences(haystack_norm: &str, needle_norm: &str) -> usize {
    if needle_norm.is_empty() {
        return 0;
    }
    let mut count = 0usize;
    let mut from = 0usize;
    while let Some(pos) = haystack_norm[from..].find(needle_norm) {
        let start = from + pos;
        let end = start + needle_norm.len();
        let before_ok = haystack_norm[..start]
            .chars()
            .next_back()
            .is_none_or(|c| !c.is_alphanumeric());
        let after_ok = haystack_norm[end..]
            .chars()
            .next()
            .is_none_or(|c| !c.is_alphanumeric());
        if before_ok && after_ok {
            count += 1;
        }
        from = end.max(start + 1);
        if from >= haystack_norm.len() {
            break;
        }
    }
    count
}

/// Split the document into regions: paragraphs separated by blank lines, plus headings.
pub fn regions(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for raw in text.split('\n') {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let stripped = line.trim_start_matches('#').trim();
        if !stripped.is_empty() {
            out.push(stripped.to_string());
        }
    }
    out
}

pub fn count_words(text: &str) -> usize {
    text.split(|c: char| c.is_whitespace() || c == '،' || c == '؛' || c == ',' || c == ';')
        .filter(|w| w.chars().any(|c| c.is_alphanumeric()))
        .count()
}

/// The assessment itself.
pub fn assess(text: &str, keyphrase: &str, lang: &str) -> Distribution {
    let words = count_words(text);
    let key_norm = normalize(keyphrase.trim(), lang);
    let regions = regions(text);
    let total = regions.len();

    if words < MIN_WORDS || total < 2 || key_norm.is_empty() {
        return Distribution {
            state: DistributionState::NotApplicable,
            score: 0,
            regions_with_hit: 0,
            regions_total: total,
            busiest_share: 0,
            hits: 0,
            words,
        };
    }

    let mut per_region: Vec<usize> = Vec::with_capacity(total);
    for region in &regions {
        per_region.push(count_occurrences(&normalize(region, lang), &key_norm));
    }
    let hits: usize = per_region.iter().sum();
    let with_hit = per_region.iter().filter(|n| **n > 0).count();

    if hits == 0 {
        return Distribution {
            state: DistributionState::Missing,
            score: 0,
            regions_with_hit: 0,
            regions_total: total,
            busiest_share: 0,
            hits: 0,
            words,
        };
    }

    let busiest = *per_region.iter().max().unwrap_or(&0);
    let busiest_share = u8::try_from((busiest * 100) / hits).unwrap_or(100);
    let coverage = (with_hit * 100) / total;

    // Concentrated: one region carries most of the occurrences.
    // Uneven: it appears, but covers less than half of the regions.
    // Even: covers at least half and no single region dominates.
    let state = if busiest_share >= 60 {
        DistributionState::Concentrated
    } else if coverage < 50 {
        DistributionState::Uneven
    } else {
        DistributionState::Even
    };

    let coverage_u8 = u8::try_from(coverage).unwrap_or(100);
    // Documented model (see README): the score is driven by region coverage, halved for the
    // missing part so a page that covers two thirds of its sections still scores in the 80s,
    // and capped by state so a concentrated page cannot look healthy.
    let score = match state {
        DistributionState::Even => 100u8.saturating_sub((100u8.saturating_sub(coverage_u8)) / 2),
        DistributionState::Uneven => 40 + (coverage_u8 / 2).min(20),
        DistributionState::Concentrated => 35,
        _ => 0,
    };

    Distribution {
        state,
        score,
        regions_with_hit: with_hit,
        regions_total: total,
        busiest_share,
        hits,
        words,
    }
}

/// Keyphrase results for several phrases at once (primary + related + synonyms).
pub fn assess_many(text: &str, keyphrases: &[String], lang: &str) -> HashMap<String, Distribution> {
    let mut out = HashMap::new();
    for kp in keyphrases {
        let key = kp.trim().to_string();
        if key.is_empty() || out.contains_key(&key) {
            continue;
        }
        out.insert(key.clone(), assess(text, &key, lang));
    }
    out
}

/* ------------------------------------------------------------------ */
/* WebAssembly boundary — no wasm-bindgen, no extra toolchain.        */
/*                                                                     */
/* Input : three NUL-separated UTF-8 fields — text, keyphrase, lang.   */
/* Output: one UTF-8 string, NUL-separated —                           */
/*         state, score, regions_with_hit, regions_total,              */
/*         busiest_share, hits, words, recommendation                  */
/* The host frees the returned buffer with `youst_free`.               */
/* ------------------------------------------------------------------ */

/// Allocate `len` bytes the host can write into. Null when `len` is 0.
#[no_mangle]
pub extern "C" fn youst_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// Free a buffer previously returned by this module.
///
/// # Safety
/// `ptr`/`len` must be exactly what `youst_alloc` or `youst_assess` returned.
#[no_mangle]
pub unsafe extern "C" fn youst_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    // SAFETY: the caller passes the same pointer/length this module allocated.
    unsafe { drop(Vec::from_raw_parts(ptr, len, len)) }
}

fn run(input: &str) -> String {
    let parts: Vec<&str> = input.split('\u{0}').collect();
    let text = parts.first().copied().unwrap_or("");
    let keyphrase = parts.get(1).copied().unwrap_or("");
    let lang = parts.get(2).copied().unwrap_or("en");
    let d = assess(text, keyphrase, lang);
    format!(
        "{}\u{0}{}\u{0}{}\u{0}{}\u{0}{}\u{0}{}\u{0}{}\u{0}{}",
        d.state.as_str(),
        d.score,
        d.regions_with_hit,
        d.regions_total,
        d.busiest_share,
        d.hits,
        d.words,
        d.recommendation(lang),
    )
}

/// Assess one document. The returned buffer starts with a little-endian u32 payload length.
///
/// # Safety
/// `ptr`/`len` must describe a valid UTF-8 buffer allocated by `youst_alloc`. The host frees
/// the returned buffer with `youst_free(ptr, 4 + payload_len)`.
#[no_mangle]
pub unsafe extern "C" fn youst_assess(ptr: *const u8, len: usize) -> *mut u8 {
    if ptr.is_null() || len == 0 {
        return std::ptr::null_mut();
    }
    // SAFETY: the host guarantees `len` readable bytes at `ptr`.
    let input = unsafe { std::slice::from_raw_parts(ptr, len) };
    let text = String::from_utf8_lossy(input).to_string();
    let payload = run(&text).into_bytes();
    let mut framed = Vec::with_capacity(4 + payload.len());
    framed.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    framed.extend_from_slice(&payload);
    let framed_ptr = framed.as_mut_ptr();
    std::mem::forget(framed);
    framed_ptr
}

/// Batched keyphrase analysis over the same allocation contract as `youst_assess`.
///
/// Input (NUL separated): text, title, description, headings, slug, alt, lang, then one record per
/// keyphrase (`phrase`, then a `|`-separated synonym list). Output: one line per keyphrase,
/// tab separated: phrase, state, score, hits, density, inTitle, inDescription, inIntro, inHeadings,
/// inSlug, inAlt, length, recommendation. A tab/line format keeps the boundary dependency-free and
/// makes the payload readable in a failing test.
///
/// # Safety
///
/// `ptr` must point to `len` readable bytes that remain valid for the duration of the call; the
/// caller owns the bytes. The returned pointer is an allocation from `youst_alloc` and must be
/// released with `youst_free(out, 4 + length)`.
#[no_mangle]
pub unsafe extern "C" fn youst_keyphrases(ptr: *const u8, len: usize) -> *mut u8 {
    let input = unsafe { std::slice::from_raw_parts(ptr, len) };
    let raw = match std::str::from_utf8(input) {
        Ok(s) => s,
        Err(_) => return std::ptr::null_mut(),
    };
    let mut fields = raw.split('\u{0}');
    let text = fields.next().unwrap_or("");
    let title = fields.next().unwrap_or("");
    let description = fields.next().unwrap_or("");
    let headings = fields.next().unwrap_or("");
    let slug = fields.next().unwrap_or("");
    let alt = fields.next().unwrap_or("");
    let lang = fields.next().unwrap_or("en");
    let rest: Vec<&str> = fields.collect();

    let doc = keyphrases::Document {
        text,
        title,
        description,
        headings,
        slug,
        alt,
    };
    let mut specs = Vec::new();
    let mut i = 0;
    while i < rest.len() {
        let phrase = rest[i];
        let synonyms = rest.get(i + 1).copied().unwrap_or("");
        specs.push(keyphrases::KeyphraseSpec {
            phrase: phrase.to_string(),
            synonyms: synonyms
                .split('|')
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .collect(),
        });
        i += 2;
    }

    let results = keyphrases::analyse(&doc, &specs, lang);
    let mut body = String::new();
    for r in results {
        if !body.is_empty() {
            body.push('\n');
        }
        body.push_str(&format!(
            "{}\t{}\t{}\t{}\t{:.1}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}",
            r.phrase.replace(['\t', '\n'], " "),
            r.state,
            r.score,
            r.hits,
            r.density,
            r.in_title as u8,
            r.in_description as u8,
            r.in_introduction as u8,
            r.in_headings as u8,
            r.in_slug as u8,
            r.in_alt as u8,
            r.length_state,
            r.recommendation.replace(['\t', '\n'], " ")
        ));
    }
    let bytes = body.as_bytes();
    let total = 4 + bytes.len();
    let out = youst_alloc(total);
    if out.is_null() {
        return out;
    }
    unsafe {
        std::ptr::copy_nonoverlapping((bytes.len() as u32).to_le_bytes().as_ptr(), out, 4);
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out.add(4), bytes.len());
    }
    out
}

/// Content, metadata, structure, image, link and readability assessments.
///
/// Input (NUL separated): text, title, description, headings, alts, anchors, anchor hosts, lang,
/// keyphrase. The four list fields join their entries with `\u{1}`. Output: one line per assessment,
/// tab separated — id, state, score, detail, recommendation.
///
/// # Safety
///
/// `ptr` must point to `len` readable bytes valid for the call; the caller owns them. The returned
/// pointer comes from `youst_alloc` and is released with `youst_free(out, 4 + length)`.
#[no_mangle]
pub unsafe extern "C" fn youst_content(ptr: *const u8, len: usize) -> *mut u8 {
    let input = unsafe { std::slice::from_raw_parts(ptr, len) };
    let raw = match std::str::from_utf8(input) {
        Ok(s) => s,
        Err(_) => return std::ptr::null_mut(),
    };
    let mut f = raw.split('\u{0}');
    let text = f.next().unwrap_or("");
    let title = f.next().unwrap_or("");
    let description = f.next().unwrap_or("");
    let split_list = |s: &str| -> Vec<String> {
        s.split('\u{1}')
            .map(|x| x.to_string())
            .filter(|x| !x.is_empty())
            .collect()
    };
    let headings = split_list(f.next().unwrap_or(""));
    let alts = split_list(f.next().unwrap_or(""));
    let anchors = split_list(f.next().unwrap_or(""));
    let hosts = split_list(f.next().unwrap_or(""));
    let lang = f.next().unwrap_or("en");
    let keyphrase = f.next().unwrap_or("");
    let kp_norm = arabic::normalize(keyphrase);

    let doc = content::Doc {
        text,
        title,
        description,
        headings: &headings,
        alts: &alts,
        anchors: &anchors,
        anchor_hosts: &hosts,
    };
    let rows = content::run_all(&doc, &kp_norm, lang);
    let mut body = String::new();
    for r in rows {
        if !body.is_empty() {
            body.push('\n');
        }
        body.push_str(&format!(
            "{}\t{}\t{}\t{}\t{}",
            r.id,
            r.state,
            r.score,
            r.detail.replace(['\t', '\n'], " "),
            r.recommendation.replace(['\t', '\n'], " ")
        ));
    }
    let bytes = body.as_bytes();
    let out = youst_alloc(4 + bytes.len());
    if out.is_null() {
        return out;
    }
    unsafe {
        std::ptr::copy_nonoverlapping((bytes.len() as u32).to_le_bytes().as_ptr(), out, 4);
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out.add(4), bytes.len());
    }
    out
}

/// The independent score for one page: `seo` and `readability`, computed from contributions.
///
/// Input (NUL separated): lang, then one record per assessment — `id\tcategory\tscore\tstate`.
/// Output: `seo\t<score|->\t<state>\t<counted ids>\t<excluded>\nreadability\t...`. A score of `-`
/// means nothing applicable was supplied: unavailable, not perfect.
///
/// # Safety
///
/// `ptr` must point to `len` readable bytes valid for the call; the caller owns them. The returned
/// pointer comes from `youst_alloc` and is released with `youst_free(out, 4 + length)`.
#[no_mangle]
pub unsafe extern "C" fn youst_score(ptr: *const u8, len: usize) -> *mut u8 {
    let input = unsafe { std::slice::from_raw_parts(ptr, len) };
    let raw = match std::str::from_utf8(input) {
        Ok(s) => s,
        Err(_) => return std::ptr::null_mut(),
    };
    let mut fields = raw.split('\u{0}');
    let _lang = fields.next().unwrap_or("en");
    let mut contributions = Vec::new();
    for rec in fields {
        let mut parts = rec.split('\t');
        let id = parts.next().unwrap_or("");
        let category = parts.next().unwrap_or("seo");
        let score = parts
            .next()
            .unwrap_or("0")
            .parse::<f64>()
            .unwrap_or(f64::NAN);
        let state = parts.next().unwrap_or("good");
        if id.is_empty() {
            continue;
        }
        contributions.push(score::Contribution {
            id: id.to_string(),
            category: category.to_string(),
            score,
            state: state.to_string(),
        });
    }

    let mut body = String::new();
    for category in ["seo", "readability"] {
        let c = score::score_category(&contributions, category);
        if !body.is_empty() {
            body.push('\n');
        }
        let value = match c.score {
            Some(v) => v.to_string(),
            None => "-".to_string(),
        };
        body.push_str(&format!(
            "{}\t{}\t{}\t{}\t{}",
            category,
            value,
            c.state,
            c.counted.join(","),
            c.excluded.join(",").replace(['\t', '\n'], " ")
        ));
    }
    let bytes = body.as_bytes();
    let out = youst_alloc(4 + bytes.len());
    if out.is_null() {
        return out;
    }
    unsafe {
        std::ptr::copy_nonoverlapping((bytes.len() as u32).to_le_bytes().as_ptr(), out, 4);
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out.add(4), bytes.len());
    }
    out
}
