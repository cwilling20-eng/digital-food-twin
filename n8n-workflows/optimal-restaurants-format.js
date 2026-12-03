// Format Response — terminal node. The response ALWAYS comes from Cascade & Rank;
// the AI only contributes reason strings, with honest template fallbacks.
const base = JSON.parse(JSON.stringify($('Cascade & Rank').first().json));

let reasons = null;
try {
  const raw = ($input.first().json.output || '').replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed) && parsed.every(x => typeof x === 'string')) reasons = parsed;
} catch (e) { /* fall through to templates */ }

const PRICE_LABEL = { 1: '$', 2: '$$', 3: '$$$', 4: '$$$$' };
const template = (r) => {
  const bits = [];
  bits.push(r.member_fraction >= 1
    ? 'A ' + r.cuisine + ' pick the whole group loves'
    : (r.member_fraction > 0 ? r.cuisine + ' favorite for part of the group' : 'A well-rated ' + r.cuisine + ' option nearby'));
  if (r.rating) bits.push(r.rating + '★' + (r.review_count ? ' (' + r.review_count + ' reviews)' : ''));
  if (r.over_budget) bits.push('a step above your budget');
  else if (r.price_level) bits.push(PRICE_LABEL[r.price_level]);
  let line = bits.join(' · ');
  // Honesty rule: flagged results always carry the verify instruction; never a safety claim.
  if (r.verify_required) line += ' - confirm allergy-safe options when you order';
  else if ((r.constraint_notes || []).length) line += ' - ' + r.constraint_notes[0];
  return line;
};

(base.results || []).forEach((r, i) => {
  r.reason = (reasons && reasons[i]) ? reasons[i] : template(r);
});

delete base.ai_prompt;
return [{ json: base }];
