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

// Save the selected flower column under the actual inventory entry date.
function flowerDayCapture(data, sections, flowerDay, previous = {}) {
  const changes = {};
  for (const section of sections) {
    const matches = (key) => section === 'processed' ? key.split(':')[0] === String(flowerDay) :
      key.split(':')[1] === String(flowerDay) || key.split(':')[1] === 'FN';
    for (const key of new Set([...Object.keys(previous[section] || {}), ...Object.keys(data[section] || {})])) {
      if (matches(key)) changes[`${section}|${key}`] = Number(data[section]?.[key] || 0);
    }
  }
  return changes;
}

function selectFlowerDay(data, day) {
  return {
    processed: Object.fromEntries(Object.entries(data.processed || {}).filter(([key]) => key.split(':')[0] === String(day))),
    bulk: Object.fromEntries(Object.entries(data.bulk || {}).filter(([key]) => key.split(':')[1] === String(day))),
    guard: Object.fromEntries(Object.entries(data.guard || {}).filter(([key]) => key.split(':')[1] === String(day))),
  };
}

function previousFlowerDay(date) {
  const previous = new Date(`${date}T12:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.getUTCDate();
}

module.exports = { inventoryChanges, captureInventory, flowerDayCapture, selectFlowerDay, previousFlowerDay };
