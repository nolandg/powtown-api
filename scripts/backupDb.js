const commandLineArgs = require('command-line-args');
const chalk = require('chalk');

const { DbWorker } = require('./utils');

const passedOptions = commandLineArgs([
  { name: 'db', type: String },
  { name: 'env', type: String },
  { name: 'dbUser', type: String },
  { name: 'dbName', type: String },
  { name: 'containerName', type: String },
  { name: 'tempFolder', type: String },
  { name: 'restoreFile', type: String },
  { name: 'restoreKey', type: String },
  { name: 'disconnectAllUsers', type: String },
]);
const defaultOptions = {
  db: 'PostgreSQL',
  env: 'dev',
  dbUser: 'prisma',
  dbName: 'prisma',
  containerName: 'postgres',
  tempFolder: './temp-folder-for-backup-db-script',
  restoreFile: false,
  restoreKey: false,
  disconnectAllUsers: false,
};
const options = { ...defaultOptions, ...passedOptions };

const dbWorker = new DbWorker(options);

const makeItSo = async () => {
  if(options.disconnectAllUsers) {
    await dbWorker.disconnectAllUsers();
  } else if(options.restoreFile) {
    await dbWorker.restoreFromFile(options.restoreFile);
  }else if(options.restoreKey) {
    await dbWorker.restoreFromKey(options.restoreKey);
  }else{
    await dbWorker.backup();
  }
  dbWorker.cleanup();
  console.log(chalk.green('✔️ Done.'));
};

makeItSo();
