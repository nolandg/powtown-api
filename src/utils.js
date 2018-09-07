const importedSettings = require('../settings.json');

const defaultSettings = {
  origin: 'http://localhost:3000',
};

const settings = { ...defaultSettings, ...importedSettings };

const getSettings = () => settings;

module.exports = { getSettings };
