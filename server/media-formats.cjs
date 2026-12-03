'use strict';

// Shared by the file picker, recursive scanner and import validator.
const IMAGE_EXTENSIONS = Object.freeze([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'tiff',
  'tif',
  'avif',
  'heic',
  'heif',
  'bmp',
]);
const VIDEO_EXTENSIONS = Object.freeze(['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi']);
const MEDIA_EXTENSIONS = Object.freeze([...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS]);
const images = new Set(IMAGE_EXTENSIONS);
const videos = new Set(VIDEO_EXTENSIONS);
const MAX_FILE_BYTES = 2 * 1024 ** 3;
const MIME_TYPES = Object.freeze({
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  tiff: 'image/tiff',
  tif: 'image/tiff',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
});
function fileKind(extension) {
  return images.has(extension) ? 'image' : videos.has(extension) ? 'video' : null;
}
module.exports = { MEDIA_EXTENSIONS, MIME_TYPES, MAX_FILE_BYTES, fileKind };
