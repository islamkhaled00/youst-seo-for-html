//! The keyphrase feature group: one batched pass over a document for every keyphrase.
//!
//! Design rules, chosen here and documented so they can be argued with:
//! - A keyphrase is counted once per non-overlapping occurrence, synonyms included, so adding a
//!   synonym cannot inflate the count of the same words.
//! - Duplicate keyphrases (and duplicates reached through synonyms) are analysed once; the later
//!   entry is reported as `duplicate` rather than silently double counted.
//! - Per-keyphrase diagnostics never enter the aggregate; only the primary keyphrase contributes,
//!   which is why extra keyphrases cannot raise the SEO score.
//! - Not-applicable is a state, not a zero: short documents are excluded from scoring upstream.

use crate::arabic::{contains_phrase, count_any_phrase, normalize, tokenize, word_count};

/// Everything the group needs to know about one document.
pub struct Document<'a> {
    pub text: &'a str,
    pub title: &'a str,
    pub description: &'a str,
    pub headings: &'a str,
    pub slug: &'a str,
    pub alt: &'a str,
}

/// One keyphrase row: `phrase \t synonyms \t`. Empty synonyms are allowed.
pub struct KeyphraseSpec {
    pub phrase: String,
    pub synonyms: Vec<String>,
}

#[derive(Debug, PartialEq)]
pub struct KeyphraseResult {
    pub phrase: String,
    pub state: &'static str, // missing | overused | even | uneven | duplicate | not_applicable
    pub score: u32,          // 0..=100
    pub hits: usize,
    pub density: f64, // occurrences / 100 words, rounded to 1 dp by the caller
    pub in_title: bool,
    pub in_description: bool,
    pub in_introduction: bool,
    pub in_headings: bool,
    pub in_slug: bool,
    pub in_alt: bool,
    pub length_state: &'static str, // empty | short | good | long
    pub recommendation: String,
}

const MIN_WORDS: usize = 150;
const DENSITY_OK: f64 = 0.5;
const DENSITY_HIGH: f64 = 3.0;
const KP_SHORT: usize = 2;
const KP_LONG: usize = 6;

fn ar(lang: &str) -> bool {
    lang.eq_ignore_ascii_case("ar")
}

/// First paragraph of the document, normalised, used for the introduction check.
fn introduction(text_norm: &str) -> &str {
    text_norm
        .split('\n')
        .find(|line| !line.trim().is_empty())
        .unwrap_or("")
}

fn length_state_of(phrase: &str) -> &'static str {
    match tokenize(phrase).len() {
        0 => "empty",
        n if n < KP_SHORT => "short",
        n if n > KP_LONG => "long",
        _ => "good",
    }
}

fn recommendation(lang: &str, state: &str, in_title: bool, in_desc: bool, density: f64) -> String {
    let arabic = ar(lang);
    match state {
        "duplicate" => {
            if arabic {
                "هذه العبارة مكرّرة؛ تُحلَّل مرة واحدة فقط.".to_string()
            } else {
                "This keyphrase is a duplicate; it is analysed once.".to_string()
            }
        }
        "not_applicable" => {
            if arabic {
                "النص أقصر من أن يُقاس: اكتب محتوى أطول قبل الحكم.".to_string()
            } else {
                "The text is too short to assess; write more content before judging.".to_string()
            }
        }
        "missing" => {
            if arabic {
                "العبارة غير موجودة في النص؛ استخدمها في المحتوى.".to_string()
            } else {
                "The keyphrase does not appear in the text; use it in the content.".to_string()
            }
        }
        "overused" => {
            if arabic {
                format!("العبارة مكرّرة بكثافة {density:.1}%؛ قلّل التكرار حتى لا يُعدّ حشوًا.")
            } else {
                format!("The keyphrase appears at {density:.1}% density; reduce repetition so it does not read as stuffing.")
            }
        }
        _ if !in_title => {
            if arabic {
                "أضف العبارة إلى عنوان SEO.".to_string()
            } else {
                "Add the keyphrase to the SEO title.".to_string()
            }
        }
        _ if !in_desc => {
            if arabic {
                "أضف العبارة إلى وصف الميتا.".to_string()
            } else {
                "Add the keyphrase to the meta description.".to_string()
            }
        }
        "uneven" => {
            if arabic {
                "العبارة موجودة لكن توزيعها غير متوازن؛ انشرها على أقسام أكثر.".to_string()
            } else {
                "The keyphrase appears but is unevenly distributed; spread it across more sections."
                    .to_string()
            }
        }
        _ => {
            if arabic {
                "العبارة موزّعة توزيعًا جيدًا؛ حافظ على التوازن دون إفراط.".to_string()
            } else {
                "The keyphrase is well distributed; keep the balance without overusing it."
                    .to_string()
            }
        }
    }
}

/// Analyse every keyphrase in one pass over the document.
pub fn analyse(doc: &Document<'_>, specs: &[KeyphraseSpec], lang: &str) -> Vec<KeyphraseResult> {
    let text_norm = normalize(doc.text);
    let words = word_count(&text_norm);
    let intro = introduction(&text_norm).to_string();
    let title_norm = normalize(doc.title);
    let desc_norm = normalize(doc.description);
    let head_norm = normalize(doc.headings);
    let slug_norm = normalize(&doc.slug.replace(['-', '_', '/'], " "));
    let alt_norm = normalize(doc.alt);

    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::with_capacity(specs.len());

    for spec in specs {
        let phrase_norm = normalize(&spec.phrase);
        if phrase_norm.is_empty() {
            continue;
        }
        let length_state = length_state_of(&phrase_norm);

        // A keyphrase repeated outright, or reached again through its synonyms, is analysed once.
        let mut duplicate = seen.contains(&phrase_norm);
        if !duplicate {
            for synonym in &spec.synonyms {
                let syn = normalize(synonym);
                if !syn.is_empty() && seen.contains(&syn) {
                    duplicate = true;
                    break;
                }
            }
        }
        if duplicate {
            out.push(KeyphraseResult {
                phrase: spec.phrase.clone(),
                state: "duplicate",
                score: 0,
                hits: 0,
                density: 0.0,
                in_title: false,
                in_description: false,
                in_introduction: false,
                in_headings: false,
                in_slug: false,
                in_alt: false,
                length_state,
                recommendation: recommendation(lang, "duplicate", false, false, 0.0),
            });
            continue;
        }
        seen.push(phrase_norm.clone());

        let forms: Vec<String> = std::iter::once(phrase_norm.clone())
            .chain(
                spec.synonyms
                    .iter()
                    .map(|s| normalize(s))
                    .filter(|s| !s.is_empty()),
            )
            .collect();

        // One pass, longest form wins: an occurrence can never be counted twice, even when a
        // synonym covers the same words as the keyphrase.
        let hits = count_any_phrase(&text_norm, &forms);
        let matches_any = |hay: &str| forms.iter().any(|f| contains_phrase(hay, f));

        let in_title = matches_any(&title_norm);
        let in_description = matches_any(&desc_norm);
        let in_introduction = matches_any(&intro);
        let in_headings = matches_any(&head_norm);
        let in_slug = matches_any(&slug_norm);
        let in_alt = matches_any(&alt_norm);

        let density = if words == 0 {
            0.0
        } else {
            (hits as f64) * 100.0 / (words as f64)
        };

        let (state, score) = if words < MIN_WORDS {
            ("not_applicable", 0u32)
        } else if hits == 0 {
            ("missing", 0u32)
        } else if density > DENSITY_HIGH {
            ("overused", 25u32)
        } else {
            // Coverage of the checks that carry real signal, plus the density sweet spot.
            let passed = [
                in_title,
                in_description,
                in_introduction,
                in_headings,
                in_slug,
            ]
            .iter()
            .filter(|x| **x)
            .count() as u32;
            let density_factor = if density >= DENSITY_OK { 1.0 } else { 0.6 };
            let base = (passed as f64 / 5.0) * 70.0 + 30.0 * density_factor;
            let score = base.round().min(100.0) as u32;
            (if passed < 3 { "uneven" } else { "even" }, score)
        };

        out.push(KeyphraseResult {
            phrase: spec.phrase.clone(),
            state,
            score,
            hits,
            density,
            in_title,
            in_description,
            in_introduction,
            in_headings,
            in_slug,
            in_alt,
            length_state,
            recommendation: recommendation(lang, state, in_title, in_description, density),
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc<'a>(
        text: &'a str,
        title: &'a str,
        desc: &'a str,
        headings: &'a str,
        slug: &'a str,
        alt: &'a str,
    ) -> Document<'a> {
        Document {
            text,
            title,
            description: desc,
            headings,
            slug,
            alt,
        }
    }

    fn spec(phrase: &str, syn: &[&str]) -> KeyphraseSpec {
        KeyphraseSpec {
            phrase: phrase.to_string(),
            synonyms: syn.iter().map(|s| s.to_string()).collect(),
        }
    }

    // Deliberately free of the fixture keyphrase: the first version repeated "زجاجات بلاستيكية" in
    // every paragraph, which made six inserted mentions look like thirty and turned a good document
    // into "overused".
    const LONG: &str = "تُشحن العبوات المعتمدة إلى أوروبا كل أسبوع، وكل دفعة تُراجَع قبل الشحن من الإسكندرية، ويُحفظ سجل المراجعة مع البضاعة حتى يمكن تتبع كل شحنة، ويتكرر ذلك مع كل عميل جديد في السوق الأوروبية.";

    fn long_text(kp: &str, hits: usize, n: usize) -> String {
        (0..n)
            // Two LONG paragraphs per line keeps realistic density: a one-sentence paragraph made
            // eight hits look like stuffing.
            .map(|i| format!("{} {} {} {}", if i < hits { kp } else { "" }, i, LONG, LONG))
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn every_check_is_reported_for_one_keyphrase() {
        let text = long_text("زجاجات بلاستيكية", 6, 12);
        let r = analyse(
            &doc(
                &text,
                "زجاجات بلاستيكية للتصدير",
                "زجاجات بلاستيكية معتمدة",
                "زجاجات بلاستيكية",
                // An Arabic keyphrase cannot appear in an English slug; the slug must be Arabic
                // for the check to be satisfiable at all.
                "زجاجات-بلاستيكية",
                "زجاجات بلاستيكية",
            ),
            &[spec("زجاجات بلاستيكية", &[])],
            "ar",
        );
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].state, "even");
        assert!(
            r[0].in_title
                && r[0].in_description
                && r[0].in_introduction
                && r[0].in_headings
                && r[0].in_slug
                && r[0].in_alt
        );
        assert_eq!(r[0].length_state, "good"); // two words is inside the 2..=6 window
    }

    #[test]
    fn synonyms_count_once_per_occurrence() {
        let text = long_text("زجاجات بلاستيكية", 4, 12);
        let plain = analyse(
            &doc(&text, "", "", "", "", ""),
            &[spec("زجاجات بلاستيكية", &[])],
            "ar",
        );
        let with_syn = analyse(
            &doc(&text, "", "", "", "", ""),
            &[spec("زجاجات بلاستيكية", &["زجاجات بلاستيكية"])],
            "ar",
        );
        assert_eq!(plain[0].hits, with_syn[0].hits);
    }

    #[test]
    fn duplicate_keyphrases_are_reported_not_double_counted() {
        let text = long_text("PET bottles", 4, 12);
        let r = analyse(
            &doc(&text, "", "", "", "", ""),
            &[spec("PET bottles", &[]), spec("pet bottles", &[])],
            "en",
        );
        assert_eq!(r.len(), 2);
        assert_eq!(r[1].state, "duplicate");
        assert_eq!(r[1].hits, 0);
        // This fixture has no title, description, headings or slug, so only the introduction can
        // pass: "uneven" is the honest verdict, and "even" would have been a wrong expectation.
        assert_eq!(r[0].state, "uneven");
    }

    #[test]
    fn synonyms_reaching_a_seen_keyphrase_are_flagged_as_duplicate() {
        let text = long_text("PET bottles", 4, 12);
        let r = analyse(
            &doc(&text, "", "", "", "", ""),
            &[
                spec("PET bottles", &[]),
                spec("recycled plastic", &["pet bottles"]),
            ],
            "en",
        );
        assert_eq!(r[1].state, "duplicate");
    }

    #[test]
    fn overuse_is_detected() {
        let mut text = long_text("PET bottles", 0, 12);
        text.push_str(&("\n".to_string() + &"PET bottles ".repeat(40)));
        let r = analyse(
            &doc(&text, "", "", "", "", ""),
            &[spec("PET bottles", &[])],
            "en",
        );
        assert_eq!(r[0].state, "overused");
        assert!(r[0].density > 3.0, "density {}", r[0].density);
    }

    #[test]
    fn missing_and_short_documents_are_distinct() {
        let short = analyse(
            &doc("PET bottles shipped.", "", "", "", "", ""),
            &[spec("PET bottles", &[])],
            "en",
        );
        assert_eq!(short[0].state, "not_applicable");
        let none = analyse(
            &doc(&long_text("PET bottles", 0, 8), "", "", "", "", ""),
            &[spec("recycling", &[])],
            "en",
        );
        assert_eq!(none[0].state, "missing");
    }

    #[test]
    fn empty_keyphrases_are_skipped() {
        let r = analyse(
            &doc(&long_text("PET bottles", 2, 8), "", "", "", "", ""),
            &[spec("", &[]), spec("   ", &[])],
            "en",
        );
        assert!(r.is_empty());
    }

    #[test]
    fn extra_keyphrases_do_not_change_the_primary_row() {
        let text = long_text("PET bottles", 6, 12);
        let one = analyse(
            &doc(
                &text,
                "PET bottles",
                "PET bottles",
                "PET bottles",
                "pet-bottles",
                "",
            ),
            &[spec("PET bottles", &[])],
            "en",
        );
        let many = analyse(
            &doc(
                &text,
                "PET bottles",
                "PET bottles",
                "PET bottles",
                "pet-bottles",
                "",
            ),
            &[spec("PET bottles", &[]), spec("bottling line", &[])],
            "en",
        );
        assert_eq!(one[0], many[0]);
    }

    #[test]
    fn length_state_bounds() {
        assert_eq!(length_state_of(""), "empty");
        assert_eq!(length_state_of("bottles"), "short");
        assert_eq!(length_state_of("pet bottles egypt"), "good");
        assert_eq!(length_state_of(&normalize("a b c d e f g")), "long");
    }

    #[test]
    fn arabic_and_english_share_the_machinery() {
        let text = long_text("زجاجات بلاستيكية", 6, 8);
        let r = analyse(
            &doc(&text, "زجاجات بلاستيكية", "", "", "", ""),
            &[spec("زجاجات بلاستيكية", &[])],
            "ar",
        );
        assert!(r[0].in_title);
        assert!(r[0]
            .recommendation
            .chars()
            .any(|c| ('\u{0600}'..='\u{06FF}').contains(&c)));
        let en = analyse(
            &doc(
                &long_text("PET bottles", 6, 8),
                "PET bottles",
                "",
                "",
                "",
                "",
            ),
            &[spec("PET bottles", &[])],
            "en",
        );
        assert!(en[0].in_title);
        assert!(en[0].recommendation.is_ascii());
    }
}
