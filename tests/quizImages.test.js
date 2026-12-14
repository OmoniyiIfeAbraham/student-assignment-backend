const test = require('node:test');
const assert = require('node:assert/strict');
const { imagesFromRequest, MAX_IMAGE_SIZE } = require('../routes/Assignments/imageStorage');

test('question image upload rejects spoofed types and oversized files', () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  assert.equal(imagesFromRequest({ files: { images: { mimetype: 'image/png', data: png, size: png.length } } }).length, 1);
  assert.throws(() => imagesFromRequest({ files: { images: { mimetype: 'image/png', data: Buffer.from('not a png'), size: 9 } } }), /Images must be/);
  assert.throws(() => imagesFromRequest({ files: { images: { mimetype: 'image/png', data: png, size: MAX_IMAGE_SIZE + 1 } } }), /Images must be/);
});
