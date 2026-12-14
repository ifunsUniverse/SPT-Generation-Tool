const PARTS = { body: 'Body', feet: 'Feet', hands: 'Hands' };
function clothingCatalog(customization, globals, locale) {
  const entries = Object.values(customization), result = [];
  for (const item of entries) {
    const props = item._props, part = Object.keys(PARTS).find(key => PARTS[key] === props?.BodyPart);
    if (item._type !== 'Item' || !part || !props.Prefab?.path || /mannequin/i.test(item._name)) continue;
    const suit = entries.find(s => s._props?.[PARTS[part]] === item._id);
    const native = globals.config?.Customization?.SavageBody?.[item._name.trim()];
    const hands = part === 'body' ? suit?._props?.Hands || native?.hands : null;
    const translated = locale[`${suit?._id || item._id} Name`] || locale[`${item._id} Name`];
    result.push({ id: item._id, part, name: translated || item._name.replace(/_/g, ' '), internalName: item._name,
      sides: props.Side || [], hands: customization[hands]?._props?.BodyPart === 'Hands' ? hands : null,
      integratedArmor: !!props.IntegratedArmorVest });
  }
  return result.sort((a,b)=>a.name.localeCompare(b.name));
}
function validateAppearance(appearance, customization) {
  if (appearance === undefined || appearance === null) return;
  if (typeof appearance !== 'object' || Array.isArray(appearance)) throw new Error('Appearance must contain clothing selections.');
  for (const [part,id] of Object.entries(appearance)) {
    if (!PARTS[part] || typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) || customization[id]?._type !== 'Item' || customization[id]?._props?.BodyPart !== PARTS[part] || !customization[id]?._props?.Prefab?.path || /mannequin/i.test(customization[id]?._name || '')) {
      throw new Error(`Choose an installed ${PARTS[part] || 'clothing'} customization.`);
    }
  }
}
module.exports = { PARTS, clothingCatalog, validateAppearance };
