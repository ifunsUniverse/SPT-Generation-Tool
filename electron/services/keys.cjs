// Classify by template ancestry, including mod-added key descendants.
function keyType(id, templates) {
  const seen = new Set();
  while (id && !seen.has(id)) {
    if (id === '5c99f98d86f7745c314214b3') return 'mechanical';
    if (id === '5c164d2286f774194c5e69fa') return 'keycard';
    seen.add(id); id = templates[id]?._parent;
  }
  return null;
}
module.exports = { keyType };
