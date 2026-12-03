// Resolve Group IDs — turns friend NAMES into UUIDs inside the workflow so the
// LLM never transcribes a UUID. user_id is fixed-mapped from the webhook payload
// in the parent tool node; friend_names is the only AI-filled input.
// MATCHING LOGIC MUST STAY IDENTICAL to find-friends-match-names.js
// (Tool - Find Friends by Name) — update both together.
const trigger = $('When Executed by Another Workflow').first().json || {};
const currentUserId = trigger.user_id;

let requestedNames = trigger.friend_names;
if (typeof requestedNames === 'string') {
  const s = requestedNames.trim();
  try { requestedNames = JSON.parse(s); }
  catch (e) { requestedNames = s.split(',').map(x => x.trim()).filter(Boolean); }
}
if (!Array.isArray(requestedNames)) {
  requestedNames = (requestedNames === undefined || requestedNames === null) ? [] : [requestedNames];
}
requestedNames = requestedNames.map(n => String(n).trim()).filter(Boolean);

const friendProfiles = $('Get Friend Profiles').all()
  .map(i => i.json)
  .filter(j => j && Object.keys(j).length > 0);

// Case-insensitive: whole-query substring first, then all-tokens fallback,
// over display_name + username ("Tam", "Tamarah", "arieslash", "Tam Quarles").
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

const userIds = [currentUserId, ...matches.map(m => m.user_id)].filter(Boolean);

return [{ json: {
  user_ids: userIds,
  user_ids_string: userIds.join(','),
  matched_friends: matches,
  not_found: notFound,
  resolution_error: !currentUserId
    ? 'user_id missing - it should be fixed-mapped from the webhook payload in the parent tool node.'
    : (requestedNames.length === 0 ? 'friend_names missing or unparseable. Pass a comma-separated string of names, e.g. "Tam, Bob".' : null)
}}];
