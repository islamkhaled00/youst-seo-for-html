// Behaviour, not structure: each case is a sentence about the product requirement.

use youst_keyphrase_distribution::*;

fn text_of(n: usize, with_keyphrase: bool) -> String {
    let filler = "The plant ships certified containers to bottlers across Europe every week. \
                  Each batch is audited before it leaves the warehouse in Alexandria.";
    let mut parts = Vec::new();
    parts.push("PET bottles for export".to_string());
    for i in 0..n {
        let line = if with_keyphrase && i % 2 == 0 {
            format!("PET bottles line {} — {}", i, filler)
        } else {
            format!("Line {} — {}", i, filler)
        };
        parts.push(line);
    }
    parts.join("\n\n")
}

#[test]
fn evenly_distributed_keyphrase_scores_well() {
    let d = assess(&text_of(8, true), "PET bottles", "en");
    assert_eq!(d.state, DistributionState::Even, "{:?} in {:?}", d.state, d);
    assert!(d.score >= 80, "score {}", d.score);
    assert!(d.regions_with_hit * 2 >= d.regions_total);
}

#[test]
fn concentrated_keyphrase_is_flagged() {
    let mut text = String::from("PET bottles PET bottles PET bottles\n\n");
    text.push_str(&"PET bottles are made here and shipped abroad in certified containers every week.\n\n".repeat(6));
    text.push_str(&"The warehouse is in Alexandria and the office is in Cairo.\n\n".repeat(6));
    let d = assess(&text, "PET bottles", "en");
    assert_eq!(d.state, DistributionState::Concentrated, "{:?}", d);
    assert!(d.busiest_share >= 60);
    assert!(d.score <= 40);
}

#[test]
fn missing_keyphrase_is_reported_not_scored() {
    let d = assess(&text_of(8, false), "PET bottles", "en");
    assert_eq!(d.state, DistributionState::Missing);
    assert_eq!(d.score, 0);
    assert_eq!(d.hits, 0);
}

#[test]
fn short_content_is_not_applicable_not_failed() {
    let d = assess("PET bottles\n\nShort page about PET bottles.", "PET bottles", "en");
    assert_eq!(d.state, DistributionState::NotApplicable);
    assert!(d.recommendation("en").contains("too short"));
    assert!(d.recommendation("ar").contains("أقصر"));
}

#[test]
fn whole_phrase_matching_does_not_match_substrings() {
    let text = text_of(8, false).replace("containers", "petrochemicals");
    let d = assess(&text, "pet", "en");
    assert_eq!(d.state, DistributionState::Missing, "pet must not match petrochemicals");
}

#[test]
fn arabic_normalisation_folds_alef_and_diacritics_but_not_ta_marbuta() {
    assert_eq!(normalize_arabic("زُجَاجَاتٌ"), "زجاجات");
    assert_eq!(normalize_arabic("أحمد"), "احمد");
    assert_eq!(normalize_arabic("مصنـــع"), "مصنع");
    // ta marbuta stays: folding it would merge "شركة" with "شركه" only by luck, and other pairs wrongly.
    assert_eq!(normalize_arabic("شركة"), "شركة");
}

#[test]
fn arabic_distribution_is_measured_on_arabic_text() {
    let filler = "المصنع يورّد عبوات معتمدة إلى أوروبا، وكل دفعة تُراجَع قبل الشحن من الإسكندرية.";
    let mut parts = vec!["زجاجات بلاستيكية للتصدير".to_string()];
    for i in 0..8 {
        if i % 2 == 0 {
            parts.push(format!("زجاجات بلاستيكية — {} {}", i, filler));
        } else {
            parts.push(format!("خط {} — {}", i, filler));
        }
    }
    let d = assess(&parts.join("\n\n"), "زجاجات بلاستيكية", "ar");
    assert_eq!(d.state, DistributionState::Even, "{:?}", d);
    assert!(d.recommendation("ar").contains("توزيعاً جيداً"));
}

#[test]
fn arabic_keyphrase_with_diacritics_matches_plain_text() {
    let filler = "المصنع يورّد عبوات معتمدة إلى أوروبا، وكل دفعة تُراجَع قبل الشحن من الإسكندرية.";
    let text = format!("{}\n\n{}", format!("زُجَاجَات بلاستيكية — {}", filler).repeat(4), filler.repeat(4));
    let d = assess(&text, "زجاجات بلاستيكية", "ar");
    assert_ne!(d.state, DistributionState::Missing, "normalisation must bridge the diacritics");
}

#[test]
fn several_keyphrases_are_assessed_independently() {
    let text = text_of(8, true);
    let kps = vec!["PET bottles".to_string(), "recycling".to_string()];
    let out = assess_many(&text, &kps, "en");
    assert_eq!(out.len(), 2);
    assert_ne!(out["PET bottles"].state, DistributionState::Missing);
    assert_eq!(out["recycling"].state, DistributionState::Missing);
}

#[test]
fn duplicating_a_keyphrase_does_not_duplicate_work() {
    let kps = vec!["PET bottles".to_string(), "PET bottles".to_string(), "  ".to_string()];
    let out = assess_many(&text_of(6, true), &kps, "en");
    assert_eq!(out.len(), 1);
}

#[test]
fn score_stays_inside_the_documented_range() {
    for with in [true, false] {
        for n in [2usize, 4, 8, 20] {
            let d = assess(&text_of(n, with), "PET bottles", "en");
            assert!(d.score <= 100, "score {} at n={} with={}", d.score, n, with);
        }
    }
}
