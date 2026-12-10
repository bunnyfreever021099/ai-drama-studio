/**
 * Thai speech duration estimator for vertical drama dialogue lines.
 * Strips tone marks, silent characters (ทัณฑฆาต), stage cues, and speaker prefixes,
 * counts spoken Thai + English syllables, and estimates speaking duration in seconds.
 */

const THAI_CLUSTER_PREFIX =
	'(?:[กขคตปผพ][รลว]|ห[งญนมยรลว]|อย|[จซศส]ร|ทร)';
const THAI_ONSET = `(?:${THAI_CLUSTER_PREFIX}|[ก-ฮ])`;

// Composite Thai vowel syllables wrapping an initial onset (counted as 1 syllable)
const COMPOSITE_SYLLABLE_RE = new RegExp(
	`เ${THAI_ONSET}(?:ียะ|ีย|ือะ|ือ|าะ|า|ิ|ี|ึ|ื|็|ะ)|[แโ]${THAI_ONSET}(?:็|ะ)`,
	'g'
);

// Single explicit Thai vowel markers (remaining after composite pass)
const SINGLE_THAI_VOWEL_RE = /[ะัาำิีึืุู็เแโไใฤฦ]/g;

// Post-onset 'อ' functioning as vowel -อ (e.g. รอ, บอก, ก่อน, หรอก)
const OR_VOWEL_RE = new RegExp(`${THAI_ONSET}อ(?![ะัาำิีึืุู็เแโไใ])`, 'g');

// Thai bare consonant run (for words without written vowels like คน, ผม, สบาย, ถนน)
const THAI_CONSONANT_RUN_RE = /[ก-ฮ]+/g;

// True consonant clusters that count as 1 onset rather than 2 implicit syllables
const TRUE_CLUSTER_START_RE = new RegExp(`^${THAI_CLUSTER_PREFIX}`);

/**
 * Strip stage directions `[...]` / `(...)` and leading speaker names like `คิน: `.
 * @param {string} text
 * @returns {string}
 */
export function cleanSpokenText(text) {
	if (!text) return '';
	return String(text)
		.replace(/\[[^\]]*\]/g, ' ')
		.replace(/\([^)]*\)/g, ' ')
		.replace(/^\s*[^\n:：]{1,28}[:：]\s*/u, '')
		.trim();
}

/**
 * Count implicit-vowel Thai syllables inside a consonant run that sits in position (isAfterVowel, hasFollowingVowel).
 * @param {string} run
 * @param {boolean} isAfterVowel
 * @param {boolean} hasFollowingVowel
 * @returns {number}
 */
function countImplicitSyllables(run, isAfterVowel, hasFollowingVowel) {
	if (!run) return 0;

	if (!isAfterVowel && !hasFollowingVowel) {
		// Standalone vowelless Thai word like คน, ผม (1), ถนน (2)
		if (run.length <= 2) return 1;
		return Math.max(1, Math.ceil(run.length / 2));
	}

	if (!isAfterVowel && hasFollowingVowel) {
		// Word-initial consonants before the first explicit vowel
		if (run.length <= 1) return 0; // Single onset
		if (run.length === 2) {
			return TRUE_CLUSTER_START_RE.test(run) ? 0 : 1; // e.g. กร in กรุง (0) vs สว in สวัสดี (1)
		}
		return Math.ceil((run.length - 1) / 2);
	}

	if (isAfterVowel && hasFollowingVowel) {
		// Inter-vocalic consonants (1st may be coda of prior syllable, last 1-2 are onset of next)
		if (run.length <= 2) return 0;
		const inner = run.slice(1);
		if (inner.length === 2 && TRUE_CLUSTER_START_RE.test(inner)) return 0;
		return Math.max(1, Math.floor(inner.length / 2));
	}

	// Trailing consonants after the final explicit vowel (isAfterVowel && !hasFollowingVowel)
	if (run.length <= 2) return 0;
	return Math.floor((run.length - 1) / 2);
}

/**
 * Count approximate spoken syllables in Thai (and mixed English/digits) dialogue.
 * @param {string} text
 * @returns {number}
 */
export function countThaiSyllables(text) {
	const cleaned = cleanSpokenText(text);
	if (!cleaned) return 0;

	// Normalize: remove silent consonant + optional short vowel + thanthakhat (์),
	// and remove Thai tone marks (่ ้ ๊ ๋) + yamakkhan/nikhahit
	const normalized = cleaned
		.replace(/[ก-ฮ][\u0E31\u0E34-\u0E3A\u0E47-\u0E4B]?\u0E4C/g, '')
		.replace(/[\u0E48-\u0E4E]/g, '');

	let syllables = 0;

	// Process Thai script runs separately from Latin/digit tokens
	const thaiMatches = normalized.match(/[\u0E01-\u0E5B]+/g) ?? [];
	for (const word of thaiMatches) {
		// 1. Handle เ-อ / เ-อ(ะ) words like เธอ, เจอ, เผลอ, เหรอ where อ is part of the vowel
		let remaining = word.replace(
			new RegExp(`เ(${THAI_ONSET})อ(?:ะ)?(?=$|[ก-ฮเแโไใฤฦ])`, 'g'),
			() => {
				syllables += 1;
				return '|';
			}
		);

		// 2. Handle composite leading+following vowel syllables (e.g. เ-ีย, เ-ือ, เ-า)
		remaining = remaining.replace(COMPOSITE_SYLLABLE_RE, () => {
			syllables += 1;
			return '|';
		});

		// 3. Handle explicit single Thai vowels
		remaining = remaining.replace(SINGLE_THAI_VOWEL_RE, () => {
			syllables += 1;
			return '|';
		});

		// 4. Inside remaining consonant chunks, count -อ vowels (like ก่อน, รอ, หรอก) and implicit syllables
		const rawParts = remaining.split('|');
		for (let i = 0; i < rawParts.length; i++) {
			const chunk = rawParts[i].trim();
			if (!chunk) continue;

			// If preceded by a vowel, the leading consonant may be a coda; avoid eating the onset of -อ
			const candidateForOr = i > 0 && chunk.length >= 3 ? chunk.slice(1) : chunk;
			const leadingCoda = i > 0 && chunk.length >= 3 ? chunk.slice(0, 1) : '';

			const afterOr = candidateForOr.replace(OR_VOWEL_RE, () => {
				syllables += 1;
				return '|';
			});

			const rebuilt = leadingCoda + afterOr;
			const subParts = rebuilt.split('|');
			for (let j = 0; j < subParts.length; j++) {
				const sub = subParts[j].trim();
				if (!sub) continue;

				const isAfterVowel = i > 0 || j > 0;
				const hasFollowingVowel = i < rawParts.length - 1 || j < subParts.length - 1;
				const runs = sub.match(THAI_CONSONANT_RUN_RE) ?? [];
				for (const run of runs) {
					syllables += countImplicitSyllables(run, isAfterVowel, hasFollowingVowel);
				}
			}
		}
	}

	// Count English words / numbers if dialogue mixes English or digits
	const nonThaiTokens = normalized
		.replace(/[\u0E00-\u0E7F]/g, ' ')
		.match(/[a-zA-Z]+|\d+/g);
	if (nonThaiTokens) {
		for (const token of nonThaiTokens) {
			if (/^\d+$/.test(token)) {
				syllables += Math.max(1, token.length);
			} else {
				const groups = token.toLowerCase().match(/[aeiouy]+/g);
				syllables += Math.max(1, groups ? groups.length : 1);
			}
		}
	}

	return syllables;
}

/**
 * Normalize any shot duration value to a whole-integer number of seconds (>= 1).
 * @param {unknown} value
 * @param {number} [fallback=3]
 * @returns {number}
 */
export function normalizeDurationSeconds(value, fallback = 3) {
	const parsed = Number(value);
	if (Number.isFinite(parsed) && parsed > 0) {
		return Math.max(1, Math.round(parsed));
	}
	const parsedFallback = Number(fallback);
	if (Number.isFinite(parsedFallback) && parsedFallback > 0) {
		return Math.max(1, Math.round(parsedFallback));
	}
	return 3;
}

/**
 * Estimate Thai speaking duration in whole seconds for a shot's dialogue.
 * @param {string | null | undefined} text
 * @param {{
 *   silentDuration?: number,
 *   syllablesPerSecond?: number,
 *   minDuration?: number,
 *   maxDuration?: number
 * }} [options]
 * @returns {number}
 */
export function estimateSpeechDuration(text, options = {}) {
	const {
		silentDuration = 3,
		syllablesPerSecond = 3.6,
		minDuration = 2,
		maxDuration = 15
	} = options;

	const cleaned = cleanSpokenText(text ?? '');
	if (!cleaned) {
		return normalizeDurationSeconds(silentDuration, 3);
	}

	const syllables = countThaiSyllables(cleaned);
	if (syllables <= 0) {
		return normalizeDurationSeconds(silentDuration, 3);
	}

	const dramaticPauses = (cleaned.match(/\.{2,}|…|[!?！？\n]/g) ?? []).length;
	const clauseBreaks = (cleaned.match(/[,，]|(?:\s{1,})/g) ?? []).length;
	const pauseSeconds = dramaticPauses * 0.35 + Math.min(clauseBreaks, 6) * 0.15;

	const rawSeconds = syllables / syllablesPerSecond + pauseSeconds + 0.4;
	const clamped = Math.min(maxDuration, Math.max(minDuration, rawSeconds));
	return Math.max(1, Math.round(clamped));
}
