// Capture changes by entry date. Flower-day keys remain unchanged.
function inventoryChanges(previous = {}, next = {}, sections = Object.keys(next)) {
  const changes = {};
  for (const section of sections) {
    const before = previous[section] || {};
    const after = next[section] || {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const value = Number(after[key] || 0);
      if (Number(before[key] || 0) !== value) changes[`${section}|${key}`] = value;
    }
  }
  return changes;
}

function captureInventory(flat = {}) {
  const data = { processed: {}, bulk: {}, guard: {} };
  for (const [key, value] of Object.entries(flat)) {
    const separator = key.indexOf('|');
    const section = key.slice(0, separator);
    if (separator > 0 && Object.hasOwn(data, section) && value > 0) {
      data[section][key.slice(separator + 1)] = Number(value);
    }
  }
  return data;
}

module.exports = { inventoryChanges, captureInventory };
