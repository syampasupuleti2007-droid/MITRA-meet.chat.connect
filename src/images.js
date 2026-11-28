const sharp = require("sharp");

const MAX_SHARED_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_SHARED_IMAGE_PIXELS = 16_000_000;
const MAX_SANITIZED_IMAGE_BYTES = 400 * 1024;
const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp"]);

class InvalidSharedImageError extends Error {}

async function sanitizeSharedImage(value) {
  if (!Buffer.isBuffer(value) && !(value instanceof Uint8Array)) {
    throw new InvalidSharedImageError("Choose a supported image file.");
  }

  const input = Buffer.from(value);
  if (input.length === 0 || input.length > MAX_SHARED_IMAGE_BYTES) {
    throw new InvalidSharedImageError("Photos must be smaller than 2 MB.");
  }

  let metadata;
  try {
    metadata = await sharp(input, {
      failOn: "error",
      limitInputPixels: MAX_SHARED_IMAGE_PIXELS,
      animated: false
    }).metadata();
  } catch (error) {
    throw new InvalidSharedImageError("This file is not a readable image.", { cause: error });
  }

  if (!ALLOWED_FORMATS.has(metadata.format) || (metadata.pages && metadata.pages > 1)) {
    throw new InvalidSharedImageError("Use a non-animated JPEG, PNG, or WebP image.");
  }
  if (!metadata.width || !metadata.height || metadata.width * metadata.height > MAX_SHARED_IMAGE_PIXELS) {
    throw new InvalidSharedImageError("This image is too large to share.");
  }

  let output;
  try {
    output = await sharp(input, {
      failOn: "error",
      limitInputPixels: MAX_SHARED_IMAGE_PIXELS,
      animated: false
    })
      .rotate()
      .resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 76, effort: 4 })
      .toBuffer();
  } catch (error) {
    throw new InvalidSharedImageError("This image could not be processed. Try another image.", { cause: error });
  }

  if (output.length > MAX_SANITIZED_IMAGE_BYTES) {
    throw new InvalidSharedImageError("This photo is still too large after compression. Choose a smaller image.");
  }

  return `data:image/webp;base64,${output.toString("base64")}`;
}

module.exports = {
  MAX_SHARED_IMAGE_BYTES,
  InvalidSharedImageError,
  sanitizeSharedImage
};
