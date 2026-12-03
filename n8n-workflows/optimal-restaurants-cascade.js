// Cascade & Rank — pool, honestly risk-classify, gate, relax, rank.
// PHILOSOPHY: keyword-level avoidance is real; result-level allergy safety is
// NOT verifiable from Places data. Results from risk-associated searches are
// DOWN-RANKED and FLAGGED for menu verification — never claimed "filtered safe".
const plans = $('Plan Searches').all().map(i => i.json);

const planErr = plans.find(p => p.plan_error);
if (planErr) {
  return [{ json: { status: 'error', message: planErr.plan_error, friend_resolution: planErr.friend_resolution, results: [], ai_prompt: 'NONE' } }];
}

const ctx = plans[0];
const searches = plans.filter(p => p.cuisine);

if (ctx.all_eliminated || searches.length === 0) {
  return [{ json: {
    status: 'no_matches',
    message: 'Every candidate cuisine was avoided because of the group\'s allergies/dislikes: ' +
      (ctx.eliminated_cuisines || []).map(e => e.cuisine + ' (' + e.because.join(', ') + ')').join('; ') +
      '. No restaurants were searched. Consider asking the group for another cuisine they enjoy.',
    eliminated: ctx.eliminated_cuisines || [],
    suggest_widening: [],
    results: [], ai_prompt: 'NONE'
  }}];
}

// HTTP results arrive in the same item order as the searches that produced them.
const responses = $input.all().map(i => i.json);
const PRICE = { PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 };

// Expected Places types per search keyword — spots text-search noise (a BBQ
// joint surfacing in the "japanese" search) so it can be honestly relabeled
// instead of inheriting the cuisine's group-preference weight and risk flags.
const KEYWORD_TYPES = {
  japanese: ['japanese_restaurant','sushi_restaurant','asian_restaurant','ramen_restaurant','asian_fusion_restaurant'],
  sushi: ['sushi_restaurant','japanese_restaurant'],
  mexican: ['mexican_restaurant','tex_mex_restaurant','taco_restaurant','burrito_restaurant'],
  italian: ['italian_restaurant','pizza_restaurant'],
  chinese: ['chinese_restaurant','asian_restaurant'],
  thai: ['thai_restaurant','asian_restaurant'],
  vietnamese: ['vietnamese_restaurant','asian_restaurant'],
  korean: ['korean_restaurant','asian_restaurant'],
  bbq: ['barbecue_restaurant'],
  seafood: ['seafood_restaurant'],
  steakhouse: ['steak_house']
};

const pool = new Map();
responses.forEach((resp, idx) => {
  const search = searches[idx];
  if (!search) return;
  for (const p of (resp && resp.places) || []) {
    const key = p.id || ((p.displayName && p.displayName.text) + '|' + p.formattedAddress);
    const types = p.types || [];
    const specific = types.filter(t => t.endsWith('_restaurant') && t !== 'restaurant');
    const expected = KEYWORD_TYPES[search.keyword] || [];

    // Relabel noise: no type overlap with the searched cuisine -> honest label
    // from its own primaryType, no inherited preference weight. Risk is cleared
    // ONLY for clearly-different specific cuisines (BBQ, Mexican); generic
    // format types (buffet, fast food) can't prove they don't serve the risky
    // cuisine, so they keep the verify flag.
    const GENERIC_TYPES = ['buffet_restaurant','family_restaurant','fast_food_restaurant','american_restaurant','bar_and_grill','meal_takeaway_restaurant','brunch_restaurant','breakfast_restaurant'];
    const isNoise = expected.length > 0 && specific.length > 0 && !specific.some(t => expected.includes(t));
    const genericOnly = specific.length > 0 && specific.every(t => GENERIC_TYPES.includes(t));
    const entry = {
      id: key,
      name: (p.displayName && p.displayName.text) || 'Unknown',
      address: p.formattedAddress || null,
      summary: (p.editorialSummary && p.editorialSummary.text) || '',
      latitude: p.location ? p.location.latitude : null,
      longitude: p.location ? p.location.longitude : null,
      rating: typeof p.rating === 'number' ? p.rating : null,
      review_count: p.userRatingCount || 0,
      price_level: PRICE[p.priceLevel] || null,
      types: types,
      primary_type: p.primaryType || null,
      cuisine: isNoise
        ? ((p.primaryType || specific[0]).replace(/_restaurant$/, '').replace(/_/g, ' '))
        : search.keyword,
      member_fraction: isNoise ? 0 : search.fraction,
      risk_because: (isNoise && !genericOnly) ? [] : (search.risk_because || [])
    };
    const existing = pool.get(key);
    if (!existing || entry.member_fraction > existing.member_fraction) pool.set(key, entry);
  }
});

// Geographic sanity filter: named-area searches have no hard API bound (we
// don't geocode the name), so drop anything absurdly far from the user's GPS.
// 500km keeps any plausible same-region named area (e.g. Clear Lake TX at
// ~270km) and kills continental leaks (Clear Lake, Manitoba at ~1900km).
const MAX_NAMED_KM = 500;
const kmBetween = (aLat, aLng, bLat, bLng) => {
  const R = 6371, toR = d => d * Math.PI / 180;
  const dLat = toR(bLat - aLat), dLng = toR(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(aLat)) * Math.cos(toR(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// Safety net (hard drop): clearly-banned KINDS of places, matched on Places
// types, name, AND editorial summary. This is best-effort risk reduction —
// Places metadata is provably incomplete, which is why surviving risky-search
// results are still flagged (below) instead of being presented as safe.
const bans = ctx.active_bans || [];
const eliminatedResults = [];
let candidates = [...pool.values()].filter(r => {
  if (ctx.location_name && r.latitude !== null && r.longitude !== null) {
    const km = kmBetween(ctx.lat, ctx.long, r.latitude, r.longitude);
    if (km > MAX_NAMED_KM) {
      eliminatedResults.push({ name: r.name, because: 'outside the search region (' + Math.round(km) + ' km away)' });
      return false;
    }
  }
  const hay = (r.name + ' ' + r.summary).toLowerCase();
  const hit = bans.find(b =>
    b.types.some(t => r.types.includes(t) || r.primary_type === t) ||
    b.names.some(n => new RegExp('\\b' + n + '\\b').test(hay))
  );
  if (hit) { eliminatedResults.push({ name: r.name, because: hit.because.join(', ') }); return false; }
  return true;
});

// Gates with honest relaxation. Missing price_level is KEPT (unknown != over budget).
const maxPrice = ctx.max_price || null;
const gate = (minRating, usePrice) => candidates.filter(r =>
  (minRating === null || (r.rating !== null && r.rating >= minRating)) &&
  (!usePrice || r.price_level === null || r.price_level <= maxPrice)
);

const relaxations = [];
let survivors = gate(4.0, !!maxPrice);
if (survivors.length < 3) { survivors = gate(3.5, !!maxPrice); if (survivors.length) relaxations.push('rating lowered to 3.5+'); }
if (survivors.length < 3 && maxPrice) { survivors = gate(3.5, false); if (survivors.length) relaxations.push('price range ignored (over-budget results are tagged)'); }
if (survivors.length < 3) { survivors = gate(null, false); if (survivors.length) relaxations.push('rating gate removed'); }

// RANK: lower-risk cuisines FIRST (no risk flag beats risk flag), then group
// preference weight, then rating, then review count.
survivors.sort((a, b) =>
  ((a.risk_because.length ? 1 : 0) - (b.risk_because.length ? 1 : 0)) ||
  (b.member_fraction - a.member_fraction) ||
  ((b.rating || 0) - (a.rating || 0)) ||
  (b.review_count - a.review_count));

const allergies = ctx.allergies || [];
const top = survivors.slice(0, 5).map(r => {
  const verify_required = r.risk_because.length > 0;
  const notes = [];
  if (verify_required) notes.push(
    r.cuisine + ' spots commonly serve foods related to the group\'s ' + r.risk_because.join('/') +
    ' allergy - confirm allergy-safe options when you order.');
  for (const a of allergies) notes.push('Group allergy: ' + a + ' - final safety is a menu-level check, not a restaurant-level one.');
  if ((ctx.unmapped_constraints || []).length) notes.push('Group avoids: ' + ctx.unmapped_constraints.join(', ') + ' - worth checking the menu.');
  return {
    ...r,
    verify_required,
    over_budget: !!(maxPrice && r.price_level !== null && r.price_level > maxPrice),
    price_unknown: r.price_level === null,
    constraint_notes: notes
  };
});

if (top.length === 0) {
  return [{ json: {
    status: 'no_matches',
    message: 'No spots matched all your criteria nearby. Want me to loosen the rating bar or the price range?',
    eliminated: ctx.eliminated_cuisines || [],
    eliminated_results: eliminatedResults,
    suggest_widening: ['rating', 'price'],
    relaxations_applied: relaxations,
    results: [], ai_prompt: 'NONE'
  }}];
}

// Honest strategy text: says what the code DID (avoided searches, flagged
// residual risk) — never claims results were verified safe.
const avoided = []
  .concat((ctx.eliminated_cuisines || []).map(e => e.cuisine + ' (' + e.because.join(', ') + ')'))
  .concat((ctx.trimmed_keywords || []).flatMap(t => t.removed.map(k => k + ' (' + t.because.join(', ') + ')')));
const flaggedCuisines = [...new Set(top.filter(r => r.verify_required).map(r => r.cuisine))];
const search_strategy =
  (avoided.length ? 'Steered away from searching: ' + avoided.join(', ') + '. ' : '') +
  (flaggedCuisines.length
    ? flaggedCuisines.join(', ') + ' results are included but NOT verified allergy-safe - they are flagged to confirm when ordering.'
    : 'No residual-risk cuisines in these results.');

const aiPayload = {
  group_allergies: allergies,
  restaurants: top.map(r => ({
    name: r.name, cuisine: r.cuisine, verify_required: r.verify_required,
    member_fraction: r.member_fraction, rating: r.rating, review_count: r.review_count,
    price_level: r.price_level, over_budget: r.over_budget
  }))
};

return [{ json: {
  status: 'ok',
  group_summary: {
    group_size: ctx.group_size,
    searched_area: ctx.location_name ? 'near ' + ctx.location_name + ' (as requested)' : 'near your current location',
    cuisines_searched: searches.map(s => s.keyword + ' (' + Math.round(s.fraction * 100) + '% of group)'),
    search_strategy: search_strategy,
    eliminated: ctx.eliminated_cuisines || [],
    trimmed_keywords: ctx.trimmed_keywords || [],
    unverifiable_constraints: ctx.unmapped_constraints || [],
    friend_resolution: ctx.friend_resolution,
    menu_verification: 'Restaurant-level data cannot confirm allergy safety. Final check happens at the menu - use the NomMigo menu scanner at the restaurant to check dishes against the group\'s allergies.'
  },
  relaxations_applied: relaxations,
  eliminated_results: eliminatedResults,
  results: top,
  ai_prompt: JSON.stringify(aiPayload)
}}];
