'use strict';
const yauzl = require('yauzl');
const { createHash } = require('node:crypto');

module.exports = function readZip(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      const entries = new Map();
      const fail = (error) => {
        zip.close();
        reject(error);
      };
      zip.on('error', fail);
      zip.on('entry', (entry) => {
        zip.openReadStream(entry, (error, stream) => {
          if (error) return fail(error);
          const hash = createHash('sha256');
          let size = 0;
          stream.on('data', (bytes) => {
            hash.update(bytes);
            size += bytes.length;
          });
          stream.on('error', fail);
          stream.on('end', () => {
            entries.set(entry.fileName, { hash: hash.digest('hex'), size });
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => resolve(entries));
      zip.readEntry();
    });
  });
};
