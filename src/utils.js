const importedSettings = require('../settings.json');

const defaultSettings = {
};

const settings = { ...defaultSettings, ...importedSettings };
Object.freeze(settings);

module.exports = { settings };
