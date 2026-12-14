//! Shared Arabic/English language processing.
//!
//! These rules are defined here rather than copied from any third-party engine: folding choices
//! are justified by what they must *not* merge (ta marbuta is kept, because folding it would
//! collapse distinct words), and the phrase matcher works on normalised text so a keyphrase with
//! diacritics still matches the same keyphrase written without them.

const TATWEEL: char = '\u{0640}';

/// True for the harakat block and the superscript alef, which carry pronunciation only.
fn is_diacritic(ch: char) -> bool {
    // harakat (064B–0652), the shadda/tatweel-adjacent marks above them, and superscript alef
    matches!(ch, '\u{064B}'..='\u{065F}' | '\u{0670}')
}

/// Fold a character to its comparison form, or `None` when it should be dropped.
fn fold(ch: char) -> Option<char> {
    if ch == TATWEEL || is_diacritic(ch) {
        return None;
    }
    Some(match ch {
        // alef with madda / hamza above / hamza below → bare alef
        '\u{0622}' | '\u{0623}' | '\u{0625}' => '\u{0627}',
        // alef maqsura and farsi yeh → ya
        '\u{0649}' | '\u{06CC}' => '\u{064A}',
        // farsi/urdu keheh → kaf, so Persian text does not silently miss a match
        '\u{06A9}' => '\u{0643}',
        // Arabic comma/semicolon/question marks → their ASCII counterparts
        '\u{060C}' => ',',
        '\u{061B}' => ';',
        '\u{061F}' => '?',
        other => other,
    })
}

/// Normalise text for comparison: fold, drop diacritics and tatweel, collapse whitespace.
pub fn normalize(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_space = false;
    for ch in input.chars() {
        let Some(folded) = fold(ch) else { continue };
        if folded.is_whitespace() || folded == '\u{00A0}' {
            if !prev_space && !out.is_empty() {
                out.push(' ');
            }
            prev_space = true;
            continue;
        }
        prev_space = false;
        for lower in folded.to_lowercase() {
            out.push(lower);
        }
    }
    out.trim_end().to_string()
}

/// Split normalised text into words. Arabic punctuation is already folded to ASCII by `normalize`.
pub fn tokenize(normalised: &str) -> Vec<&str> {
    normalised
        .split(|c: char| {
            c.is_whitespace()
                || matches!(
                    c,
                    ',' | ';' | '?' | '!' | '.' | ':' | '"' | '\'' | '(' | ')' | '[' | ']'
                )
        })
        .filter(|w| !w.is_empty())
        .collect()
}

/// Word count over normalised text.
pub fn word_count(normalised: &str) -> usize {
    tokenize(normalised).len()
}

/// Whole-phrase containment on normalised text, with word boundaries.
pub fn contains_phrase(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() || haystack.is_empty() {
        return false;
    }
    let hay: Vec<char> = haystack.chars().collect();
    let ndl: Vec<char> = needle.chars().collect();
    let boundary = |ch: char| ch.is_whitespace() || ch.is_ascii_punctuation();
    let mut i = 0;
    while i + ndl.len() <= hay.len() {
        if hay[i..i + ndl.len()] == ndl[..] {
            let before_ok = i == 0 || boundary(hay[i - 1]);
            let after = i + ndl.len();
            let after_ok = after == hay.len() || boundary(hay[after]);
            if before_ok && after_ok {
                return true;
            }
        }
        i += 1;
    }
    false
}

/// Count non-overlapping whole-phrase occurrences.
pub fn count_phrase(haystack_norm: &str, needle_norm: &str) -> usize {
    if needle_norm.is_empty() {
        return 0;
    }
    let hay = tokenize(haystack_norm);
    let ndl = tokenize(needle_norm);
    if ndl.is_empty() || ndl.len() > hay.len() {
        return 0;
    }
    let mut hits = 0;
    let mut i = 0;
    while i + ndl.len() <= hay.len() {
        if hay[i..i + ndl.len()] == ndl[..] {
            hits += 1;
            i += ndl.len();
        } else {
            i += 1;
        }
    }
    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tatweel_and_diacritics_are_dropped() {
        // ta marbuta survives normalisation, so the expected form keeps it
        assert_eq!(normalize("زجـــاجَة"), "زجاجة");
        assert_eq!(normalize("مُحَمَّد"), "محمد");
    }

    #[test]
    fn alef_and_hamza_variants_fold() {
        assert_eq!(normalize("أحمد"), normalize("احمد"));
        assert_eq!(normalize("إنتاج"), normalize("انتاج"));
        assert_eq!(normalize("آلة"), normalize("الة"));
    }

    #[test]
    fn alef_maqsura_folds_but_ta_marbuta_is_kept() {
        assert_eq!(normalize("مصطفى"), normalize("مصطفي"));
        // ta marbuta must survive: folding it would merge different words
        assert_ne!(normalize("شركة"), normalize("شركه"));
    }

    #[test]
    fn arabic_punctuation_folds_to_ascii() {
        assert_eq!(normalize("زجاج، بلاستيك"), "زجاج, بلاستيك");
        assert_eq!(normalize("لماذا؟"), "لماذا?");
    }

    #[test]
    fn whole_word_matching_rejects_prefixes() {
        assert!(contains_phrase("pet bottles for export", "pet bottles"));
        assert!(!contains_phrase("petrol bottles", "pet"));
        // and it rejects the reverse case too: a keyphrase must not match inside a longer word
        assert!(!contains_phrase("flowmeter", "flow"));
    }

    #[test]
    fn phrase_matching_survives_diacritics_asymmetry() {
        let hay = normalize("زُجاجات بلاستيكية للتصدير");
        assert!(contains_phrase(&hay, &normalize("زجاجات بلاستيكية")));
    }

    #[test]
    fn counting_is_non_overlapping() {
        let hay = normalize("زجاج زجاج زجاج");
        assert_eq!(count_phrase(&hay, &normalize("زجاج")), 3);
        let hay2 = normalize("a a a a");
        assert_eq!(count_phrase(&hay2, "a a"), 2);
    }

    #[test]
    fn mixed_language_tokenizes_both_scripts() {
        let hay = normalize("PET bottles زجاجات بلاستيكية mixed");
        let words = tokenize(&hay);
        assert_eq!(
            words.len(),
            5,
            "PET bottles زجاجات بلاستيكية mixed → 5 words"
        );
        assert!(words.contains(&"bottles"));
        assert!(words.contains(&"بلاستيكية"));
        assert_eq!(word_count(&hay), 5);
    }

    #[test]
    fn empty_and_missing_inputs_are_inert() {
        assert_eq!(normalize(""), "");
        assert!(!contains_phrase("", "x"));
        assert_eq!(count_phrase("hello", ""), 0);
        assert_eq!(word_count(""), 0);
    }
}
/// Count non-overlapping occurrences of any of several forms in one pass.
///
/// A single scan is what prevents double counting: when a keyphrase and one of its synonyms both
/// match at the same position, the longest form wins and the cursor moves past it, so one piece of
/// text can never contribute two hits.
pub fn count_any_phrase(haystack_norm: &str, forms: &[String]) -> usize {
    let hay = tokenize(haystack_norm);
    let needles: Vec<Vec<&str>> = forms
        .iter()
        .map(|f| tokenize(f))
        .filter(|t| !t.is_empty())
        .collect();
    if hay.is_empty() || needles.is_empty() {
        return 0;
    }
    let mut i = 0;
    let mut hits = 0;
    while i < hay.len() {
        let mut matched = 0;
        for needle in &needles {
            if needle.len() <= hay.len() - i && hay[i..i + needle.len()] == needle[..] {
                matched = matched.max(needle.len());
            }
        }
        if matched > 0 {
            hits += 1;
            i += matched;
        } else {
            i += 1;
        }
    }
    hits
}

#[cfg(test)]
mod count_any_tests {
    use super::*;

    #[test]
    fn overlapping_forms_count_once() {
        let hay = normalize("زجاجات بلاستيكية للتصدير");
        let forms = vec![normalize("زجاجات بلاستيكية"), normalize("زجاجات")];
        assert_eq!(count_any_phrase(&hay, &forms), 1);
        let en = normalize("pet bottles for export");
        let f = vec![normalize("pet bottles"), normalize("pet")];
        assert_eq!(count_any_phrase(&en, &f), 1);
    }

    #[test]
    fn separate_occurrences_still_count() {
        let hay = normalize("pet bottles and more pet bottles");
        let f = vec![normalize("pet bottles")];
        assert_eq!(count_any_phrase(&hay, &f), 2);
    }
}
