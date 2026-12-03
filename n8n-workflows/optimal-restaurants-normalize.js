// Normalize Inputs — defaults and price_range coercion.
const t = $('When Executed by Another Workflow').first().json || {};

const lat = Number(t.lat) || 32.3182;
const long = Number(t.long) || -96.0553;
const radius = Number(t.radius) || 15000;

// Named area (optional): folded into the Places text query, which outranks the
// GPS locationBias when present. Empty -> GPS bias governs (current behavior).
const location_name = (t.location_name === undefined || t.location_name === null)
  ? '' : String(t.location_name).trim();

// price_range: accept 1-4, "$".."$$$$", or words. Anything else -> null (no filter).
let pr = t.price_range;
let maxPrice = null;
if (pr !== undefined && pr !== null && pr !== '') {
  const s = String(pr).trim().toLowerCase();
  if (/^[1-4]$/.test(s)) maxPrice = Number(s);
  else if (/^\$+$/.test(s)) maxPrice = Math.min(s.length, 4);
  else if (/(cheap|inexpensive|budget)/.test(s)) maxPrice = 1;
  else if (/(moderate|medium|mid)/.test(s)) maxPrice = 2;
  else if (/(very expensive|fine dining|fancy)/.test(s)) maxPrice = 4;
  else if (/(expensive|upscale|nice)/.test(s)) maxPrice = 3;
}

return [{ json: { lat, long, radius, max_price: maxPrice, location_name } }];
