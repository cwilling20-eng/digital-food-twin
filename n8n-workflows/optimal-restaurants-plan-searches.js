// Plan Searches — STEP 1 of the cascade: eliminate cuisines at the SEARCH stage.
// Banned cuisines are never queried; unmapped constraints pass through as notes.
const dna = $('Get Group DNA').first().json || {};
const inputs = $('Normalize Inputs').first().json || {};

if (dna.error || !dna.group_size) {
  return [{ json: {
    plan_error: dna.error || 'Group DNA returned no members.',
    friend_resolution: dna.friend_resolution || null
  }}];
}

const norm = s => String(s || '').toLowerCase().trim().replace(/\s+/g, ' ');

// mode 'substring' (default): term appears anywhere in the constraint string.
// mode 'word': term matches as a whole word ("nut" won't hit "doughnut").
// mode 'exact': constraint must BE the term ("cheese" won't hit "blue cheese").
const CONSTRAINT_MAP = [
  { terms: ['shellfish','shrimp','crab','lobster','prawn','crawfish'],
    keywords: ["seafood","sushi","poke","cajun"],
    cuisines: ['seafood','sushi','sushi-japanese','cajun'],
    types: ['seafood_restaurant','sushi_restaurant'],
    names: ['seafood','sushi','poke','oyster','crab','shrimp','crawfish','lobster','boil'] },
  { terms: ['fish','seafood'],
    keywords: ["seafood","sushi","fish","poke"],
    cuisines: ['seafood','sushi','sushi-japanese'],
    types: ['seafood_restaurant','sushi_restaurant'],
    names: ['seafood','fish','sushi','poke','oyster'] },
  { terms: ['gluten','wheat'],
    keywords: ["italian","pizza","pasta","ramen"],
    cuisines: ['italian','pizza'],
    types: ['italian_restaurant','pizza_restaurant','ramen_restaurant','bakery'],
    names: ['pizza','pizzeria','pasta','noodle','ramen','bakery','bagel'] },
  { terms: ['peanut','nut','nuts'], mode: 'word',
    keywords: ["thai","vietnamese","pho"],
    cuisines: ['thai','vietnamese'],
    types: ['thai_restaurant','vietnamese_restaurant'],
    names: ['thai','pho'] },
  { terms: ['soy'], mode: 'word',
    keywords: ["japanese","sushi","chinese","korean","ramen","hibachi"],
    cuisines: ['japanese','sushi-japanese','chinese','korean'],
    types: ['japanese_restaurant','sushi_restaurant','chinese_restaurant','korean_restaurant'],
    names: ['sushi','ramen','hibachi','wok'] },
  { terms: ['dairy','lactose','milk','cheese'], mode: 'exact',
    keywords: ["pizza"],
    cuisines: ['pizza'],
    types: ['pizza_restaurant'],
    names: ['pizza','pizzeria'] },
  { terms: ['beef'], mode: 'word',
    keywords: ["steakhouse","burger"],
    cuisines: ['steakhouse'],
    types: ['steak_house','hamburger_restaurant'],
    names: ['steakhouse','steak','burger'] },
  { terms: ['red meat'],
    keywords: ["steakhouse","bbq","burger","barbecue"],
    cuisines: ['steakhouse','bbq'],
    types: ['steak_house','hamburger_restaurant','barbecue_restaurant'],
    names: ['steakhouse','steak','burger','bbq','barbecue','smokehouse'] },
  { terms: ['vegetarian','vegan','no meat'],
    keywords: ["steakhouse","bbq","wings","burger"],
    cuisines: ['steakhouse','bbq'],
    types: ['steak_house','barbecue_restaurant','hamburger_restaurant'],
    names: ['steakhouse','bbq','smokehouse','wings'] }
];

const constraints = [
  ...(dna.hard_constraints && dna.hard_constraints.all_allergies || []),
  ...(dna.hard_constraints && dna.hard_constraints.all_restrictions || []),
  ...(dna.hard_constraints && dna.hard_constraints.all_never_eat || []),
  ...(dna.soft_preferences && dna.soft_preferences.combined_dislikes || [])
].map(norm).filter(Boolean);

const hits = (row, c) => row.terms.some(t => {
  if (row.mode === 'exact') return c === t;
  if (row.mode === 'word') return new RegExp('\\b' + t + '\\b').test(c);
  return c.includes(t);
});

const activeBans = [];
const mappedTerms = new Set();
for (const row of CONSTRAINT_MAP) {
  const matched = constraints.filter(c => hits(row, c));
  if (matched.length) {
    activeBans.push({ because: [...new Set(matched)], keywords: row.keywords || [], cuisines: row.cuisines, types: row.types, names: row.names });
    matched.forEach(m => mappedTerms.add(m));
  }
}
const unmappedConstraints = [...new Set(constraints.filter(c => !mappedTerms.has(c)))];

// Keyword-level elimination: a cuisine slug expands to one or more SEARCH
// KEYWORDS; bans remove keywords, not whole slugs. 'sushi-japanese' with a
// shellfish allergy loses 'sushi' but keeps 'japanese' (ramen/teriyaki/katsu
// stay reachable). A cuisine is eliminated only when ALL its keywords are banned.
const KEYWORD_EXPANSION = { 'sushi-japanese': ['sushi', 'japanese'] };
const expand = slug => KEYWORD_EXPANSION[slug] || [slug.replace(/-/g, ' ')];

// Places request body per search. Geographic bounding:
// - no named area: locationRestriction RECTANGLE at GPS+radius (hard bound —
//   searchText restriction only supports rectangles, not circles)
// - named area: we don't know its coordinates (no geocoding), so soft bias +
//   regionCode US; the cascade adds a 500km distance sanity filter.
const placesBody = (keyword) => {
  const body = {
    textQuery: keyword + ' restaurant' + (inputs.location_name ? ' ' + inputs.location_name : ''),
    includedType: 'restaurant',
    regionCode: 'US',
    maxResultCount: 20
  };
  if (inputs.location_name) {
    body.locationBias = { circle: { center: { latitude: inputs.lat, longitude: inputs.long }, radius: inputs.radius } };
  } else {
    const dLat = inputs.radius / 111320;
    const dLng = inputs.radius / (111320 * Math.cos(inputs.lat * Math.PI / 180));
    body.locationRestriction = { rectangle: {
      low:  { latitude: inputs.lat - dLat, longitude: inputs.long - dLng },
      high: { latitude: inputs.lat + dLat, longitude: inputs.long + dLng }
    } };
  }
  return body;
};

const bannedKeywords = new Set(activeBans.flatMap(b => b.keywords || []));
const keywordBecause = kw => [...new Set(activeBans.filter(b => (b.keywords || []).includes(kw)).flatMap(b => b.because))];

const splitCuisine = c => {
  const all = expand(c.cuisine);
  const kept = all.filter(k => !bannedKeywords.has(k));
  const removed = all.filter(k => bannedKeywords.has(k));
  return { ...c, keywords_all: all, keywords_kept: kept, keywords_removed: removed,
    because: [...new Set(removed.flatMap(keywordBecause))] };
};

// Candidate cuisines: shared first (fraction 1.0); if thin, fill from member favorites.
const shared = (dna.soft_preferences && dna.soft_preferences.shared_favorite_cuisines) || [];
const counts = {};
(dna.members || []).forEach(m => (m.favorite_cuisines || []).forEach(c => { counts[c] = (counts[c] || 0) + 1; }));
const groupSize = dna.group_size || 1;

const sharedCand = shared.map(c => ({ cuisine: c, fraction: 1 }));
const extras = Object.entries(counts)
  .filter(([c]) => !shared.includes(c))
  .sort((a, b) => b[1] - a[1])
  .map(([c, n]) => ({ cuisine: c, fraction: n / groupSize }));

const sharedSplit = sharedCand.map(splitCuisine);
const extrasSplit = extras.map(splitCuisine);

const eliminated = sharedSplit.concat(extrasSplit)
  .filter(c => c.keywords_kept.length === 0)
  .map(c => ({ cuisine: c.cuisine, because: c.because }));
const trimmed = sharedSplit.concat(extrasSplit)
  .filter(c => c.keywords_kept.length > 0 && c.keywords_removed.length > 0)
  .map(c => ({ cuisine: c.cuisine, removed: c.keywords_removed, kept: c.keywords_kept, because: c.because }));

// Fallthrough: whenever the SURVIVING shared list is thin — whether shared was
// small to begin with or elimination emptied it — fill from individual favorites.
let surviving = sharedSplit.filter(c => c.keywords_kept.length > 0);
if (surviving.length < 2) {
  surviving = surviving.concat(extrasSplit.filter(c => c.keywords_kept.length > 0));
}
surviving = surviving.slice(0, 3);

// One search item per surviving (cuisine, keyword), capped at 4 queries total.
// risk_because: if this cuisine had sibling keywords trimmed (sushi trimmed from
// sushi-japanese), its surviving keyword's results carry that risk — they get
// down-ranked and flagged for menu verification, never presented as filtered-safe.
const searchItems = surviving
  .flatMap(c => c.keywords_kept.map(k => ({
    cuisine: c.cuisine, fraction: c.fraction, keyword: k,
    risk_because: c.keywords_removed.length ? c.because : []
  })))
  .slice(0, 4);

const shape = c => ({
  cuisine: c.cuisine,
  fraction: c.fraction,
  keyword: c.keyword,
  places_body: c.keyword ? placesBody(c.keyword) : null,
  trimmed_keywords: trimmed,
  lat: inputs.lat, long: inputs.long, radius: inputs.radius,
  location_name: inputs.location_name || '',
  max_price: inputs.max_price,
  active_bans: activeBans,
  eliminated_cuisines: eliminated,
  unmapped_constraints: unmappedConstraints,
  group_size: groupSize,
  friend_resolution: dna.friend_resolution || null,
  allergies: (dna.hard_constraints && dna.hard_constraints.all_allergies) || []
});

if (searchItems.length === 0) {
  return [{ json: { ...shape({ cuisine: null, fraction: 0, keyword: null }), all_eliminated: true } }];
}
return searchItems.map(c => ({ json: shape(c) }));
