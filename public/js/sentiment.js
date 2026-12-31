/**
 * StockPilot AI — tiny local news-sentiment engine.
 *
 * Not an LLM: a transparent lexicon scorer for headlines. It looks for
 * positive/negative financial words and flips them when a negation
 * ("did not surge", "no growth") precedes them. Scores run -1..1.
 */

const POSITIVE = new Set([
  'surge', 'surges', 'surged', 'surging', 'rally', 'rallies', 'rallied', 'beat', 'beats', 'beaten',
  'record', 'upgrade', 'upgrades', 'upgraded', 'profit', 'profits', 'profitable', 'growth', 'grow', 'grows',
  'strong', 'stronger', 'soar', 'soars', 'soared', 'jump', 'jumps', 'jumped', 'gain', 'gains', 'gained',
  'rise', 'rises', 'rose', 'rising', 'buyback', 'dividend', 'dividends', 'optimism', 'outperform', 'wins',
  'win', 'winning', 'bullish', 'robust', 'expansion', 'breakthrough', 'approval', 'approved', 'boom',
  'booming', 'tops', 'topped', 'exceeds', 'exceeded', 'lifted', 'boost', 'boosted', 'rebound', 'rebounds',
  'rebounded', 'momentum', 'breakout', 'uptrend', 'upgrade', 'target', 'raised', 'highs', 'best', 'hit',
]);

const NEGATIVE = new Set([
  'plunge', 'plunges', 'plunged', 'plunging', 'slump', 'slumps', 'slumped', 'miss', 'misses', 'missed',
  'downgrade', 'downgrades', 'downgraded', 'lawsuit', 'probe', 'probes', 'recall', 'recalls', 'recalled',
  'layoff', 'layoffs', 'cut', 'cuts', 'cutting', 'warning', 'loss', 'losses', 'weak', 'weakens', 'weakened',
  'bearish', 'decline', 'declines', 'declined', 'drop', 'drops', 'dropped', 'tumble', 'tumbles', 'tumbled',
  'bankruptcy', 'fraud', 'investigation', 'fine', 'fined', 'antitrust', 'selloff', 'crash', 'crashes',
  'crashed', 'halt', 'halted', 'suffer', 'suffers', 'suffered', 'disappointing', 'disappointed', 'crisis',
  'sink', 'sinks', 'sank', 'collapse', 'collapses', 'collapsed', 'slump', 'slashed', 'slashes', 'slash', 'downgrades',
  'slowdown', 'slow', 'shrinking', 'shrank', 'concerns', 'fears', 'lawsuits', 'penalty', 'rebuff', 'rejected',
  'rejects', 'underperform', 'downtrend', 'breakdown', 'scandal', 'default', 'shortfall', 'deficit',
]);

/** Multi-word phrases that carry a strong tone on their own. */
const PHRASES = [
  { re: /\b(beat(s|ing)?\s+(expectations|estimates|forecasts)|top(s|ped)?\s+(expectations|estimates|forecasts)|exceed(s|ed)?\s+(expectations|estimates|forecasts))\b/g, w: 1 },
  { re: /\b(record\s+(high|profit|revenue)|all[- ]time\s+high|strong\s+(demand|growth|earnings)|raised\s+guidance|upgrade[sd]?|buyback|dividend\s+hike|blockbuster|breakout|price\s+target\s+(raised|hiked|lifted))\b/g, w: 1 },
  { re: /\b(profit\s+warning|earnings\s+miss|miss(es|ed)?\s+(expectations|estimates|forecasts)|guidance\s+(cut|lowered|slashed)|cut\s+guidance|loss[- ]making|lawsuit|antitrust\s+(probe|suit|fine)|fraud|bankruptcy|recall|layoffs?|shortfall|scandal|investigation|regulatory\s+(probe|probe|review)|downgrade[sd]?|price\s+target\s+(cut|slashed|lowered))\b/g, w: -1 },
];

const NEGATIONS = new Set([
  'not', 'no', 'never', 'without', 'hardly', 'barely', 'isnt', 'arent', 'wasnt', 'werent', 'dont', 'doesnt',
  'didnt', 'wont', 'cant', 'couldnt', 'shouldnt', 'isn’t', 'doesn’t', 'didn’t', 'won’t', 'can’t', 'not',
]);

const NEGATION_WINDOW = 2;

/** Score one piece of text: -1 (very negative) .. +1 (very positive). */
export function scoreText(text) {
  const raw = String(text || '').toLowerCase();
  if (!raw.trim()) return 0;

  let score = 0;

  // 1) phrases first
  for (const { re, w } of PHRASES) {
    const matches = raw.match(re);
    if (matches) score += matches.length * w * 1.5;
  }

  // 2) individual words, with negation flipping the polarity
  const tokens = raw
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let lastNegation = -Infinity;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (NEGATIONS.has(token) || NEGATIONS.has(token.replace(/'/g, ''))) {
      lastNegation = i;
      continue;
    }
    const positive = POSITIVE.has(token);
    const negative = NEGATIVE.has(token);
    if (!positive && !negative) continue;
    const base = positive ? 1 : -1;
    const negated = i - lastNegation <= NEGATION_WINDOW && lastNegation > -Infinity;
    score += negated ? -base * 0.75 : base;
  }

  return Math.max(-1, Math.min(1, score / 3));
}

/** Per-headline tone: 'bullish' | 'bearish' | 'neutral'. */
export function sentimentLabel(score) {
  if (score > 0.12) return 'bullish';
  if (score < -0.12) return 'bearish';
  return 'neutral';
}

/**
 * Summarise a list of news items.
 * Returns { items (with .score + .tone), positive, negative, neutral, avg, label }.
 */
export function sentimentSummary(items) {
  const list = (items || []).filter((n) => n && typeof n.title === 'string');
  const scored = list.map((n) => {
    const score = scoreText(n.title);
    return { ...n, score, tone: sentimentLabel(score) };
  });
  const positive = scored.filter((n) => n.tone === 'bullish').length;
  const negative = scored.filter((n) => n.tone === 'bearish').length;
  const neutral = scored.length - positive - negative;
  const avg = scored.length ? scored.reduce((sum, n) => sum + n.score, 0) / scored.length : 0;
  const label = avg > 0.15 ? 'Positive' : avg < -0.15 ? 'Negative' : 'Neutral';
  return { items: scored, positive, negative, neutral, avg, label, tone: label === 'Positive' ? 'up' : label === 'Negative' ? 'down' : 'flat' };
}