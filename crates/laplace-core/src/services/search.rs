//! Name matching for the explorer's filter.
//!
//! macOS stores Japanese names in NFD (`か` + U+3099) while Linux input is NFC
//! (`が`). Both sides are normalized to NFC and lower-cased before comparing.

use unicode_normalization::UnicodeNormalization;

pub fn normalize_for_search(s: &str) -> String {
    s.nfc().collect::<String>().to_lowercase()
}

/// True if `name` contains `query` after normalization. An empty query matches.
pub fn name_matches(name: &str, query: &str) -> bool {
    let q = normalize_for_search(query.trim());
    q.is_empty() || normalize_for_search(name).contains(&q)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nfd_name_matches_nfc_query() {
        let nfd_name = "\u{304B}\u{3099}\u{3063}\u{3053}\u{3046}.txt"; // が(NFD)っこう
        assert!(name_matches(nfd_name, "がっこう"));
    }

    #[test]
    fn case_insensitive_and_empty() {
        assert!(name_matches("README.md", "readme"));
        assert!(name_matches("anything", "  "));
        assert!(!name_matches("abc", "x"));
    }
}
