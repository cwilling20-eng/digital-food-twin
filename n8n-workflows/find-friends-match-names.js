// friend_names arrives as a string (JSON array or CSV) from the AI-filled input.
// Accept real arrays, JSON strings, CSV, or a single bare name; trim everything.
let requestedNames = $('When Executed by Another Workflow').first().json.friend_names;
if (typeof requestedNames === 'string') {
  const s = requestedNames.trim();
  try { requestedNames = JSON.parse(s); }
  catch (e) { requestedNames = s.split(',').map(x => x.trim()).filter(Boolean); }
}
if (!Array.isArray(requestedNames)) {
  requestedNames = (requestedNames === undefined || requestedNames === null) ? [] : [requestedNames];
}
requestedNames = requestedNames.map(n => String(n).trim()).filter(Boolean);

// LOUD failure instead of a silent all-empty result (the RUN A bug):
// an empty list here means the input never arrived, not "no match".
if (requestedNames.length === 0) {
  return [{ json: {
    error: 'friend_names missing or unparseable. Pass a comma-separated string, e.g. "Tam, Bob". Retry the tool call with that format.',
    matched_friends: [], not_found: [], matched_user_ids: []
  }}];
}

const friendProfiles = $('Get Friend Profiles').all()
  .map(i => i.json)
  .filter(j => j && Object.keys(j).length > 0);

// Case-insensitive matching, two passes per name:
// 1. whole-query substring of display_name or username ("Tam", "Tamarah", "arieslash")
// 2. fallback: every whitespace token appears somewhere ("Tam Quarles")
const matches = [];
const notFound = [];

for (const name of requestedNames) {
  const q = name.toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  const haystack = (f) => ((f.display_name || '') + ' ' + (f.username || '')).toLowerCase();

  const match =
    friendProfiles.find(f => haystack(f).includes(q)) ||
    friendProfiles.find(f => tokens.every(t => haystack(f).includes(t)));

  if (match) {
    matches.push({ requested_name: name, user_id: match.id, display_name: match.display_name, username: match.username });
  } else {
    notFound.push(name);
  }
}

return [{ json: { matched_friends: matches, not_found: notFound, matched_user_ids: matches.map(m => m.user_id) } }];
