const STICKERS = Object.freeze([
  Object.freeze({ id: "wave", label: "Wave hello" }),
  Object.freeze({ id: "heart", label: "Heart" }),
  Object.freeze({ id: "sparkle", label: "Sparkles" }),
  Object.freeze({ id: "coffee", label: "Coffee break" }),
  Object.freeze({ id: "plant", label: "Little plant" }),
  Object.freeze({ id: "rainbow", label: "Rainbow" })
]);

function getSticker(id) {
  return STICKERS.find((sticker) => sticker.id === id);
}

module.exports = { STICKERS, getSticker };
