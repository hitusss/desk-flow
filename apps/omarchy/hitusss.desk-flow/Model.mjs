// Only accept the small display model, not the app's library or raw device data.
export function decode(line) {
  if (line.length > 1024 * 1024) return null
  try {
    const s = JSON.parse(line)
    const label = v => typeof v === 'string' && v.length > 0 && v.length <= 100
    const item = v => label(v.id) && label(v.name)
    const height = v => Number.isFinite(v) && v >= s.limits.min && v <= s.limits.max
    if (typeof s.foreground !== 'boolean' || typeof s.simulated !== 'boolean' ||
        !(s.error === null || (typeof s.error === 'string' && s.error.length <= 300))) return null
    if (s.desk === null) return { desk: null, error: s.error }
    if (!label(s.desk) || !Number.isFinite(s.limits.min) || !Number.isFinite(s.limits.max) ||
        s.limits.min <= 0 || s.limits.max > 1000 || !height(s.height) ||
        !(s.busy === null || label(s.busy)) ||
        !Array.isArray(s.presets) || s.presets.length > 500 || !s.presets.every(p => item(p) && height(p.heightCm)) ||
        !Array.isArray(s.flows) || s.flows.length > 100 || !s.flows.every(item)) return null
    const run = s.session
    if (run !== null && (!label(run.name) || !label(run.step) || typeof run.loop !== 'boolean' ||
        !['running', 'paused', 'positioning', 'complete'].includes(run.phase) ||
        !Number.isInteger(run.seconds) || run.seconds < 0 || run.seconds > 86400)) return null
    return s
  } catch (_) {
    return null
  }
}

// Keep markup out of labels passed to shell components, even on older shells.
export function buttonLabel(text) {
  return text.replace(/</g, '‹').replace(/>/g, '›').replace(/[\r\n]/g, ' ')
}
