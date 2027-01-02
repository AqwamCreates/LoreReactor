// Stand-in for sharp, which pulls in LGPL libvips. Transformers.js only runs in the browser here.
module.exports = function sharp() {
    throw new Error('sharp is deliberately not installed in LoreReactor.');
};
