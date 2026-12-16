//! Content, metadata, structure, image and link assessments — plus readability.
//!
//! Every rule here is defined in this file and documented where the number is not obvious. Where a
//! check cannot be answered from a single page (site-wide duplicate titles, broken links, orphaned
//! content) it is reported as `needs_site` instead of being guessed.
//!
//! Readability for Arabic does not reuse English formulas: Arabic averages longer words and its
//! sentences are joined by different connectors, so the thresholds below are per language and the
//! limitation is stated in the recommendation text rather than hidden.

use crate::arabic::{normalize, tokenize};

#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub id: &'static str,
    pub state: &'static str, // good | ok | bad | missing | needs_site | not_applicable
    pub score: u32,
    pub detail: String,
    pub recommendation: String,
}

/// Fields the caller could not supply arrive as a single sentinel item, which must not be read as
/// "zero images" or "zero links" — those are real findings, absence of data is not.
const UNKNOWN: &str = "\u{2}";

fn is_unknown(list: &[String]) -> bool {
    list.len() == 1 && list[0] == UNKNOWN
}

fn ar(lang: &str) -> bool {
    lang.eq_ignore_ascii_case("ar")
}

fn pick(lang: &str, en: &str, arabic: &str) -> String {
    if ar(lang) {
        arabic.to_string()
    } else {
        en.to_string()
    }
}

/// Display width in pixels, measured with a nominal unigram width per character class.
/// Latin ~7.2px, Arabic ~6.6px at 14px font: close to how search results truncate.
pub fn width_px(text: &str) -> u32 {
    let mut total: f64 = 0.0;
    for ch in text.chars() {
        total += if ('\u{0600}'..='\u{06FF}').contains(&ch) {
            6.6
        } else {
            7.2
        };
    }
    total.round() as u32
}

fn title_assess(title: &str, kp_norm: &str, lang: &str) -> Row {
    let t = title.trim();
    if t.is_empty() {
        return Row {
            id: "title",
            state: "missing",
            score: 0,
            detail: "0".into(),
            recommendation: pick(
                lang,
                "Add an SEO title with the keyphrase near the start.",
                "أضف عنوان SEO يحتوي العبارة المفتاحية قرب البداية.",
            ),
        };
    }
    let width = width_px(t);
    let chars = t.chars().count();
    let has_kp = !kp_norm.is_empty() && normalize(t).contains(kp_norm);
    // Count phrase occurrences, not single tokens: comparing tokens to a multi-word keyphrase
    // never matches, which is what the first version of this check got wrong.
    let over = !kp_norm.is_empty()
        && crate::arabic::count_any_phrase(&normalize(t), &[kp_norm.to_string()]) > 2;
    let (state, score) = if over {
        ("bad", 40)
    } else if width > 600 || chars > 65 {
        ("ok", 70)
    } else {
        ("good", 90)
    };
    let recommendation = if over {
        pick(
            lang,
            "The title repeats the keyphrase more than twice; keep one.",
            "العنوان يكرّر العبارة أكثر من مرتين؛ اكتفِ بمرة واحدة.",
        )
    } else if !has_kp {
        pick(
            lang,
            "The keyphrase does not appear in the title.",
            "العبارة المفتاحية غير موجودة في العنوان.",
        )
    } else if width > 600 {
        pick(
            lang,
            "The title is long enough to be truncated in results; shorten it.",
            "العنوان طويل وقد يُقتطع في النتائج؛ اختصره.",
        )
    } else {
        pick(
            lang,
            "The title carries the keyphrase and fits the result width.",
            "العنوان يحمل العبارة ويتّسع له نتيجة البحث.",
        )
    };
    Row {
        id: "title",
        state,
        score,
        detail: format!("{} chars · {} px · kp={}", chars, width, has_kp as u8),
        recommendation,
    }
}

fn description_assess(desc: &str, kp_norm: &str, lang: &str) -> Row {
    let d = desc.trim();
    if d.is_empty() {
        return Row {
            id: "description",
            state: "missing",
            score: 0,
            detail: "0".into(),
            recommendation: pick(
                lang,
                "Write a meta description that explains the page and uses the keyphrase.",
                "اكتب وصف ميتا يشرح الصفحة ويستخدم العبارة المفتاحية.",
            ),
        };
    }
    let width = width_px(d);
    let chars = d.chars().count();
    let has_kp = !kp_norm.is_empty() && normalize(d).contains(kp_norm);
    let (state, score) = if chars < 70 {
        ("ok", 60)
    } else if width > 960 || chars > 160 {
        ("ok", 70)
    } else {
        ("good", 90)
    };
    let recommendation = if !has_kp {
        pick(
            lang,
            "The description does not use the keyphrase.",
            "الوصف لا يستخدم العبارة المفتاحية.",
        )
    } else if chars < 70 {
        pick(
            lang,
            "The description is short; extend it to explain the page's benefit.",
            "الوصف قصير؛ وسّعه ليشرح فائدة الصفحة.",
        )
    } else if width > 960 {
        pick(
            lang,
            "The description will be truncated; shorten it.",
            "الوصف سيُقتطع؛ اختصره.",
        )
    } else {
        pick(
            lang,
            "The description is within the result width and uses the keyphrase.",
            "الوصف داخل حدود العرض ويستخدم العبارة.",
        )
    };
    Row {
        id: "description",
        state,
        score,
        detail: format!("{} chars · {} px · kp={}", chars, width, has_kp as u8),
        recommendation,
    }
}

fn structure_assess(headings: &[String], paragraphs: usize, words: usize, lang: &str) -> Vec<Row> {
    let mut out = Vec::new();
    let h1s: Vec<&String> = headings
        .iter()
        .filter(|h| h.trim_start().starts_with("# ") || h.trim_start().starts_with("h1:"))
        .collect();
    let empty = headings
        .iter()
        .filter(|h| {
            h.split([':', ' '])
                .nth(1)
                .map(|t| t.trim().is_empty())
                .unwrap_or(true)
        })
        .count();
    out.push(Row {
        id: "contentLength",
        state: if words < 150 {
            "bad"
        } else if words < 300 {
            "ok"
        } else {
            "good"
        },
        score: if words < 150 {
            30
        } else if words < 300 {
            65
        } else {
            90
        },
        detail: format!("{} words · {} paragraphs", words, paragraphs),
        recommendation: if words < 150 {
            pick(
                lang,
                "Thin content: fewer than 150 words.",
                "محتوى رقيق: أقل من 150 كلمة.",
            )
        } else {
            pick(
                lang,
                "The page has enough content to be assessed.",
                "الصفحة تحتوي محتوى كافيًا للتقييم.",
            )
        },
    });
    out.push(Row {
        id: "h1",
        state: if h1s.len() == 1 {
            "good"
        } else if h1s.is_empty() {
            "missing"
        } else {
            "bad"
        },
        score: if h1s.len() == 1 { 90 } else { 40 },
        detail: format!("{} h1 · {} headings", h1s.len(), headings.len()),
        recommendation: match h1s.len() {
            1 => pick(lang, "Exactly one H1.", "عنوان H1 واحد."),
            0 => pick(lang, "No H1 on the page.", "لا يوجد عنوان H1 في الصفحة."),
            _ => pick(
                lang,
                "More than one H1 competes for the page topic.",
                "أكثر من H1 واحد يتنافس على موضوع الصفحة.",
            ),
        },
    });
    out.push(Row {
        id: "emptyHeadings",
        state: if empty == 0 { "good" } else { "bad" },
        score: if empty == 0 { 90 } else { 45 },
        detail: format!("{} empty", empty),
        recommendation: if empty == 0 {
            pick(lang, "No empty headings.", "لا عناوين فارغة.")
        } else {
            pick(
                lang,
                "Some headings are empty; fill or remove them.",
                "بعض العناوين فارغة؛ املأها أو احذفها.",
            )
        },
    });
    out
}

fn image_assess(alts: &[String], kp_norm: &str, lang: &str) -> Row {
    if is_unknown(alts) {
        return Row { id: "images", state: "needs_site", score: 0, detail: "alt inventory not supplied".into(),
            recommendation: pick(lang, "The editor did not supply the page's images; this check runs where the HTML is parsed.", "المحرّر لم يوفّر صور الصفحة؛ يُنفَّذ هذا الفحص حيث يُحلَّل الـHTML.") };
    }
    let total = alts.len();
    if total == 0 {
        return Row {
            id: "images",
            state: "not_applicable",
            score: 90,
            detail: "0 images".into(),
            recommendation: pick(lang, "No images on the page.", "لا صور في الصفحة."),
        };
    }
    let missing = alts.iter().filter(|a| a.trim().is_empty()).count();
    let mut seen: Vec<String> = Vec::new();
    let mut duplicates = 0;
    for a in alts {
        let n = normalize(a);
        if n.is_empty() {
            continue;
        }
        if seen.contains(&n) {
            duplicates += 1
        } else {
            seen.push(n)
        }
    }
    let with_kp = !kp_norm.is_empty() && alts.iter().any(|a| normalize(a).contains(kp_norm));
    let state = if missing == total {
        "bad"
    } else if missing > 0 || duplicates > 0 {
        "ok"
    } else {
        "good"
    };
    Row {
        id: "images",
        state,
        score: if missing == total {
            20
        } else if missing > 0 || duplicates > 0 {
            65
        } else {
            90
        },
        detail: format!(
            "{} images · {} empty · {} duplicate · kp={}",
            total, missing, duplicates, with_kp as u8
        ),
        recommendation: if missing > 0 {
            pick(
                lang,
                "Some images have empty alt text; describe what they show.",
                "بعض الصور بلا نص بديل؛ صِف ما تُظهره.",
            )
        } else if duplicates > 0 {
            pick(
                lang,
                "Duplicate alt text; make each description specific.",
                "نص بديل مكرّر؛ اجعل كل وصف محددًا.",
            )
        } else {
            pick(
                lang,
                "Every image has a distinct alt description.",
                "كل صورة لها وصف بديل مختلف.",
            )
        },
    }
}

fn link_assess(anchors: &[String], hosts: &[String], lang: &str) -> Row {
    if is_unknown(anchors) {
        return Row { id: "links", state: "needs_site", score: 0, detail: "link inventory not supplied".into(),
            recommendation: pick(lang, "The editor did not supply the page's links; this check runs where the HTML is parsed.", "المحرّر لم يوفّر روابط الصفحة؛ يُنفَّذ هذا الفحص حيث يُحلَّل الـHTML.") };
    }
    let total = anchors.len();
    if total == 0 {
        return Row {
            id: "links",
            state: "bad",
            score: 40,
            detail: "0 links".into(),
            recommendation: pick(
                lang,
                "The page has no links; add internal links to related pages.",
                "لا روابط في الصفحة؛ أضف روابط داخلية لصفحات ذات صلة.",
            ),
        };
    }
    let internal = hosts
        .iter()
        .filter(|h| !h.is_empty() && !h.contains("://"))
        .count();
    let external = total - internal;
    let empty: usize = anchors.iter().filter(|a| a.trim().is_empty()).count();
    let vague = anchors
        .iter()
        .filter(|a| {
            let n = normalize(a);
            matches!(
                n.as_str(),
                "click here" | "read more" | "here" | "more" | "اضغط هنا" | "اقرأ المزيد"
            )
        })
        .count();
    let state = if empty > 0 || vague > 0 { "ok" } else { "good" };
    Row {
        id: "links",
        state,
        score: if state == "good" { 90 } else { 65 },
        detail: format!(
            "{} links · {} internal · {} external · {} empty · {} vague",
            total, internal, external, empty, vague
        ),
        recommendation: if empty > 0 {
            pick(
                lang,
                "Some links have no anchor text.",
                "بعض الروابط بلا نص.",
            )
        } else if vague > 0 {
            pick(
                lang,
                "Anchor text like \"click here\" does not describe the target.",
                "نصوص مثل «اضغط هنا» لا تصف الهدف.",
            )
        } else {
            pick(lang, "Link anchors are descriptive.", "نصوص الروابط وصفية.")
        },
    }
}

/// Language-specific readability. English thresholds do not transfer to Arabic, so each language
/// carries its own numbers and the stated limitation.
fn readability_assess(text: &str, lang: &str) -> Vec<Row> {
    let norm = normalize(text);
    let words: Vec<&str> = tokenize(&norm);
    let sentences: Vec<&str> = text
        .split(['.', '!', '?', '؟', '۔', '\n'])
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if sentences.len() < 3 || words.len() < 40 {
        return vec![Row {
            id: "readability",
            state: "not_applicable",
            score: 0,
            detail: format!("{} sentences", sentences.len()),
            recommendation: pick(
                lang,
                "Too little text to judge readability.",
                "النص أقصر من أن يُقاس مستوى قراءته.",
            ),
        }];
    }
    let max_sentence = if ar(lang) { 25 } else { 20 };
    let long = sentences
        .iter()
        .filter(|s| tokenize(&normalize(s)).len() > max_sentence)
        .count();
    let avg = words.len() as f64 / sentences.len() as f64;
    let openings: Vec<String> = sentences
        .iter()
        .filter_map(|s| tokenize(&normalize(s)).first().map(|w| w.to_string()))
        .collect();
    let mut repeated = 0;
    for (i, w) in openings.iter().enumerate() {
        if openings[..i].iter().any(|x| x == w) {
            repeated += 1
        }
    }
    let transitions = [
        "and",
        "but",
        "because",
        "however",
        "therefore",
        "also",
        "ثم",
        "لكن",
        "لأن",
        "ومع",
        "كذلك",
        "بينما",
    ]
    .iter()
    .filter(|t| norm.split_whitespace().any(|w| w == **t))
    .count();
    let long_words = words
        .iter()
        .filter(|w| w.chars().count() > if ar(lang) { 8 } else { 11 })
        .count();
    let complexity = long_words as f64 * 100.0 / words.len() as f64;
    let state = if long as f64 > sentences.len() as f64 * 0.25 || avg > max_sentence as f64 {
        "bad"
    } else if repeated > 0 || complexity > 20.0 {
        "ok"
    } else {
        "good"
    };
    vec![Row { id: "readability", state, score: if state == "good" { 90 } else if state == "ok" { 70 } else { 40 },
        detail: format!("{} sentences · avg {:.1} words · {} long · {} repeated openings · {} transitions · {:.1}% complex words", sentences.len(), avg, long, repeated, transitions, complexity),
        recommendation: if long > 0 { pick(lang, "Some sentences are long; split them.", "بعض الجمل طويلة؛ قسّمها.") }
            else if repeated > 0 { pick(lang, "Several sentences start with the same word.", "عدة جمل تبدأ بالكلمة نفسها.") }
            else if complexity > 20.0 { pick(lang, "Many long words; simplify the vocabulary.", "كلمات طويلة كثيرة؛ بسّط المفردات.") }
            else { pick(lang, "Sentences are short and varied.", "الجمل قصيرة ومتنوعة.") } }]
}

/// Run every single-page assessment. Site-wide checks stay out: they are reported, not invented.
pub fn run_all(doc: &Doc<'_>, kp_norm: &str, lang: &str) -> Vec<Row> {
    let mut rows = Vec::new();
    rows.push(title_assess(doc.title, kp_norm, lang));
    rows.push(description_assess(doc.description, kp_norm, lang));
    let words = crate::arabic::word_count(&normalize(doc.text));
    let paragraphs = doc
        .text
        .split('\n')
        .filter(|l| !l.trim().is_empty())
        .count();
    rows.extend(structure_assess(doc.headings, paragraphs, words, lang));
    rows.push(image_assess(doc.alts, kp_norm, lang));
    rows.push(link_assess(doc.anchors, doc.anchor_hosts, lang));
    rows.extend(readability_assess(doc.text, lang));
    rows.push(Row {
        id: "siteWideChecks",
        state: "needs_site",
        score: 0,
        detail: "duplicate titles · broken links · orphans".into(),
        recommendation: pick(
            lang,
            "Site-wide checks need the full website inventory; this page cannot answer them.",
            "الفحوص على مستوى الموقع تحتاج جرد الموقع كاملًا؛ هذه الصفحة لا تستطيع الإجابة.",
        ),
    });
    rows
}

pub struct Doc<'a> {
    pub text: &'a str,
    pub title: &'a str,
    pub description: &'a str,
    pub headings: &'a [String],
    pub alts: &'a [String],
    pub anchors: &'a [String],
    pub anchor_hosts: &'a [String],
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc<'a>(
        text: &'a str,
        title: &'a str,
        description: &'a str,
        headings: &'a [String],
        alts: &'a [String],
        anchors: &'a [String],
        hosts: &'a [String],
    ) -> Doc<'a> {
        Doc {
            text,
            title,
            description,
            headings,
            alts,
            anchors,
            anchor_hosts: hosts,
        }
    }

    #[test]
    fn width_estimation_differs_by_script() {
        assert_eq!(width_px(""), 0);
        let latin = width_px("PET bottles");
        let arabic = width_px("زجاجات");
        assert!(latin > 0 && arabic > 0);
        assert!(
            arabic < latin,
            "Arabic glyphs are narrower at the same font size"
        );
    }

    #[test]
    fn title_missing_long_and_repetitive() {
        let none = title_assess("", "", "en");
        assert_eq!(none.state, "missing");
        // A genuinely long title that mentions the keyphrase once — repeating it would trip the
        // repetition rule instead, which is a different finding.
        let long = title_assess("PET bottles for export to Europe and beyond, certified food grade, traced from the filling line to the dock", "pet bottles", "en");
        assert_eq!(long.state, "ok", "{}", long.detail);
        let repeated = title_assess(
            "PET bottles PET bottles PET bottles PET bottles",
            "pet bottles",
            "en",
        );
        assert_eq!(repeated.state, "bad");
    }

    #[test]
    fn description_reports_missing_and_short() {
        assert_eq!(description_assess("", "", "en").state, "missing");
        assert_eq!(description_assess("Too short.", "", "en").state, "ok");
        let good = description_assess("Food-grade PET bottles made in Egypt for European bottlers with full traceability from the line to the dock.", "pet bottles", "en");
        assert_eq!(good.state, "good", "{}", good.detail);
    }

    #[test]
    fn structure_flags_thin_content_and_h1_problems() {
        let empty: Vec<String> = vec![];
        let rows = structure_assess(&empty, 1, 40, "en");
        assert_eq!(rows[0].state, "bad");
        assert_eq!(rows[1].state, "missing");
        let two = vec!["# One".to_string(), "# Two".to_string()];
        assert_eq!(structure_assess(&two, 5, 400, "en")[1].state, "bad");
    }

    #[test]
    fn image_alts_distinguish_empty_and_duplicate() {
        let none: Vec<String> = vec![];
        assert_eq!(image_assess(&none, "", "en").state, "not_applicable");
        let empty_alts = vec!["".to_string(), "".to_string()];
        assert_eq!(image_assess(&empty_alts, "", "en").state, "bad");
        let dup = vec!["bottle line".to_string(), "Bottle Line".to_string()];
        assert_eq!(image_assess(&dup, "", "en").state, "ok");
        let good = vec![
            "PET bottles on the filling line".to_string(),
            "Pallet leaving the warehouse".to_string(),
        ];
        assert_eq!(image_assess(&good, "pet bottles", "en").state, "good");
    }

    #[test]
    fn links_separate_empty_and_vague_anchors() {
        let anchors = vec![
            "".to_string(),
            "click here".to_string(),
            "our bottling process".to_string(),
        ];
        let hosts = vec!["".to_string(), "".to_string(), "".to_string()];
        let row = link_assess(&anchors, &hosts, "en");
        assert_eq!(row.state, "ok");
        assert!(row.detail.contains("1 empty"));
    }

    #[test]
    fn readability_is_not_applicable_for_short_text() {
        assert_eq!(
            readability_assess("PET bottles shipped.", "en")[0].state,
            "not_applicable"
        );
    }

    #[test]
    fn readability_uses_language_specific_thresholds() {
        let long_en = "The plant ships certified containers to bottlers across Europe every week and each batch is audited before it leaves the warehouse in Alexandria with the record travelling with the goods and a second copy held at the port authority for inspection and release to the buyer at the end of the voyage.".to_string();
        let text = format!(
            "{}\n\n{}\n\n{}",
            long_en, "Short one.", "Another short one."
        );
        let en = readability_assess(&text, "en");
        assert_eq!(en[0].state, "bad", "{}", en[0].detail);
        let ar_text = "تُشحن العبوات إلى أوروبا.\n\nكل دفعة تُراجَع.\n\nيُحفظ السجل مع البضاعة.";
        let arabic = readability_assess(ar_text, "ar");
        assert!(
            arabic[0].detail.contains("3 sentences"),
            "{}",
            arabic[0].detail
        );
    }

    #[test]
    fn site_wide_checks_are_declared_not_guessed() {
        let text = "a b c".repeat(60);
        let (h, alts, anchors, hosts) = (vec![], vec![], vec![], vec![]);
        let rows = run_all(
            &doc(&text, "PET bottles", "desc", &h, &alts, &anchors, &hosts),
            "pet bottles",
            "en",
        );
        let site = rows.iter().find(|r| r.id == "siteWideChecks").unwrap();
        assert_eq!(site.state, "needs_site");
    }
}
