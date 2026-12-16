//! The independent RankMadar scoring contract.
//!
//! Weights are defined here and nowhere else. Each assessment contributes at most once, and only
//! when it is *applicable*: `not_applicable`, `needs_site`, `unsupported` and `unavailable` are
//! excluded from both numerator and denominator. A set with no applicable contribution returns an
//! explicit `unavailable` state instead of a perfect score — an unmeasured page is not a good page.
//!
//! Two categories are scored separately: SEO and readability. Per-keyphrase diagnostics never enter
//! either score, so extra keyphrases cannot inflate the result.

/// Documented weights. They are relative, not absolute: the score is a weighted mean, so changing a
/// weight changes how much that assessment can move the result, never the 0..100 range.
pub const SEO_WEIGHTS: &[(&str, f64)] = &[
    ("keyphraseDistribution", 2.0),
    ("title", 2.0),
    ("description", 1.5),
    ("contentLength", 1.5),
    ("h1", 1.0),
    ("emptyHeadings", 0.5),
    ("images", 1.0),
    ("links", 1.0),
];

pub const READABILITY_WEIGHTS: &[(&str, f64)] = &[("readability", 1.0)];

#[derive(Debug, Clone, PartialEq)]
pub struct Contribution {
    pub id: String,
    pub category: String, // "seo" | "readability"
    pub score: f64,
    pub state: String, // good | ok | bad | missing | not_applicable | needs_site | unsupported | unavailable
}

#[derive(Debug, Clone, PartialEq)]
pub struct CategoryScore {
    pub score: Option<u32>,  // None when nothing applicable was supplied
    pub state: &'static str, // scored | unavailable
    pub weighted_by: f64,
    pub counted: Vec<String>,
    pub excluded: Vec<String>,
}

fn weight_for(category: &str, id: &str) -> Option<f64> {
    let table = if category == "readability" {
        READABILITY_WEIGHTS
    } else {
        SEO_WEIGHTS
    };
    table.iter().find(|(k, _)| *k == id).map(|(_, w)| *w)
}

fn excluded_state(state: &str) -> bool {
    matches!(
        state,
        "not_applicable" | "needs_site" | "unsupported" | "unavailable"
    )
}

/// Score one category. A duplicate identifier is counted once — the first contribution wins, which
/// is how a replaced legacy assessment cannot contribute twice.
pub fn score_category(contributions: &[Contribution], category: &str) -> CategoryScore {
    let mut seen: Vec<String> = Vec::new();
    let mut counted = Vec::new();
    let mut excluded = Vec::new();
    let mut weighted = 0.0;
    let mut total_weight = 0.0;

    for c in contributions.iter().filter(|c| c.category == category) {
        let id = c.id.as_str();
        if seen.iter().any(|s| s == id) {
            excluded.push(format!("{id}:duplicate"));
            continue;
        }
        seen.push(id.to_string());

        if excluded_state(&c.state) {
            excluded.push(format!("{id}:{}", c.state));
            continue;
        }
        if !(0.0..=100.0).contains(&c.score) || c.score.is_nan() {
            excluded.push(format!("{id}:invalid"));
            continue;
        }
        let Some(weight) = weight_for(category, id) else {
            // An assessment with no documented weight cannot move the score; saying so is better
            // than inventing a weight for it.
            excluded.push(format!("{id}:unweighted"));
            continue;
        };
        counted.push(id.to_string());
        weighted += c.score * weight;
        total_weight += weight;
    }

    if total_weight == 0.0 {
        return CategoryScore {
            score: None,
            state: "unavailable",
            weighted_by: 0.0,
            counted,
            excluded,
        };
    }
    let value = (weighted / total_weight).round().clamp(0.0, 100.0) as u32;
    CategoryScore {
        score: Some(value),
        state: "scored",
        weighted_by: total_weight,
        counted,
        excluded,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(id: &str, cat: &str, score: f64, state: &str) -> Contribution {
        Contribution {
            id: id.into(),
            category: cat.into(),
            score,
            state: state.into(),
        }
    }

    #[test]
    fn weighted_mean_of_applicable_assessments() {
        let s = score_category(
            &[
                c("title", "seo", 90.0, "good"),
                c("description", "seo", 60.0, "ok"),
            ],
            "seo",
        );
        // (90*2 + 60*1.5) / 3.5 = 270 / 3.5 = 77.14 → 77. My first expectation said 81, which
        // was simply wrong arithmetic on my part, not a fault in the formula.
        assert_eq!(s.score, Some(77));
        assert_eq!(s.state, "scored");
        assert_eq!(s.counted.len(), 2);
    }

    #[test]
    fn not_applicable_and_needs_site_leave_the_denominator() {
        let s = score_category(
            &[
                c("title", "seo", 80.0, "good"),
                c("images", "seo", 0.0, "needs_site"),
                c("h1", "seo", 0.0, "not_applicable"),
            ],
            "seo",
        );
        assert_eq!(s.score, Some(80));
        assert_eq!(s.excluded.len(), 2);
    }

    #[test]
    fn no_applicable_assessment_is_unavailable_not_perfect() {
        let s = score_category(&[c("images", "seo", 100.0, "needs_site")], "seo");
        assert_eq!(s.score, None);
        assert_eq!(s.state, "unavailable");
    }

    #[test]
    fn a_duplicate_identifier_counts_once() {
        let s = score_category(
            &[
                c("title", "seo", 90.0, "good"),
                c("title", "seo", 10.0, "bad"),
            ],
            "seo",
        );
        assert_eq!(s.score, Some(90));
        assert!(s.excluded.iter().any(|e| e.contains("duplicate")));
    }

    #[test]
    fn invalid_scores_are_dropped() {
        let s = score_category(
            &[
                c("title", "seo", 140.0, "good"),
                c("description", "seo", 70.0, "ok"),
            ],
            "seo",
        );
        assert_eq!(s.score, Some(70));
        assert!(s.excluded.iter().any(|e| e.contains("invalid")));
    }

    #[test]
    fn unweighted_assessment_cannot_move_the_score() {
        let s = score_category(
            &[
                c("title", "seo", 90.0, "good"),
                c("siteWideChecks", "seo", 0.0, "good"),
            ],
            "seo",
        );
        assert_eq!(s.score, Some(90));
        assert!(s.excluded.iter().any(|e| e.contains("unweighted")));
    }

    #[test]
    fn categories_are_scored_separately() {
        let rows = [
            c("title", "seo", 90.0, "good"),
            c("readability", "readability", 40.0, "bad"),
        ];
        assert_eq!(score_category(&rows, "seo").score, Some(90));
        assert_eq!(score_category(&rows, "readability").score, Some(40));
    }

    #[test]
    fn deterministic_and_bounded() {
        let rows = vec![
            c("title", "seo", 100.0, "good"),
            c("description", "seo", 100.0, "good"),
            c("contentLength", "seo", 100.0, "good"),
            c("h1", "seo", 100.0, "good"),
            c("emptyHeadings", "seo", 100.0, "good"),
            c("images", "seo", 100.0, "good"),
            c("links", "seo", 100.0, "good"),
            c("keyphraseDistribution", "seo", 100.0, "good"),
        ];
        let a = score_category(&rows, "seo");
        let b = score_category(&rows, "seo");
        assert_eq!(a.score, b.score);
        assert_eq!(a.score, Some(100));
        let zero = score_category(&[c("title", "seo", 0.0, "missing")], "seo");
        assert_eq!(zero.score, Some(0));
    }

    #[test]
    fn extra_keyphrases_are_not_a_category_contribution() {
        // Per-keyphrase rows have no weight and no category entry, so they cannot move either score.
        let s = score_category(
            &[
                c("title", "seo", 80.0, "good"),
                c("keyphrase:pricing", "seo", 100.0, "good"),
            ],
            "seo",
        );
        assert_eq!(s.score, Some(80));
    }
}
