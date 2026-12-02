// core/05_config.js — turns the injected REGISTRY (config/, sources/, partners/) into runtime lookups.
// REGISTRY is provided by the host: lib/core.mjs (local) or prepended as a constant by n8n/build.py.
function trackCfg(id) { const t = REGISTRY.tracks[id]; if (!t) throw new Error('unknown track ' + id); return t; }
function sourceById(id) { return REGISTRY.sources.find((s) => s.id === id) || null; }
function partnerById(id) { return id ? REGISTRY.partners[id] || null : null; }
function enabledSources(filter) { return REGISTRY.sources.filter((s) => s.enabled !== false && (!filter || filter(s))); }

// Legacy CONFIG object (shape of the v1 common.js) so the existing n8n glue (change detection, ClickUp sync,
// digest, SAM filter) keeps working unchanged. Values now come from config/tracks/license.json.
const CONFIG = (() => {
  const L = trackCfg('license'), f = L.filters, e = L.eligibility, g = REGISTRY.pipeline.global_filters || {};
  return {
    AUTO_CURATE: !!L.auto_curate,
    RECIPIENT: REGISTRY.pipeline.recipient,
    TRUSTED_SENDERS: ['@gjh-inc.com', 'sam.gov', '@gsa.gov', 'ebuy.gsa.gov', '@sewp.nasa.gov', '@naspovaluepoint.org', '@fedbid.com', 'gov', 'mil'],
    ALWAYS_KEEP_SENDERS: g.always_keep_senders || ['@gjh-inc.com'],
    EXCLUDED_SENDERS: g.always_drop_senders || [],
    OUR_BRANDS: e.our_brands || [],
    KNOWN_AGENCIES: e.known_agencies || [],
    OUR_SETASIDES: e.our_setasides || [''],
    OUR_VEHICLES: e.our_vehicles || [],
    NAICS_PRIMARY: e.naics_primary || [],
    NAICS_SECONDARY: e.naics_secondary || [],
    PSC_LICENSE: e.psc_license || [],
    SOLICIT_RE: re(f.solicit_re),
    LICENSE_RE: re(f.license_re),
    STRONG_LICENSE_RE: re(f.strong_license_re),
    EXCL_MARKETING_RE: re(f.exclude_marketing_re),
    EXCL_AWARD_RE: re(f.exclude_award_re),
    EXCL_SCOPE_RE: re(f.exclude_scope_re),
    LABOR_ONLY_RE: /\b(software development|agile|programmers?|custom development|developer support|application development support)\b/i,
    VEHICLE_RE: /\b(gsa|mas|fss|schedule 70|sewp|naspo|ites|cio-sp\d?|ebuy)\b/i,
    W: L.scoring.weights,
  };
})();
