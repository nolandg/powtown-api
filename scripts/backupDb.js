const commandLineArgs = require('command-line-args');
const chalk = require('chalk');
const cron = require('cron');
const moment = require('moment');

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
  { name: 'disconnectAllUsers', type: Boolean },
  { name: 'op', type: String },
]);
const defaultOptions = {
  db: 'PostgreSQL',
  env: 'production',
  dbUser: 'prisma',
  dbName: 'prisma',
  containerName: 'postgres',
  tempFolder: './temp-folder-for-backup-db-script',
  restoreFile: false,
  restoreKey: false,
  disconnectAllUsers: false,
  op: 'once',
};
const options = { ...defaultOptions, ...passedOptions };

const dbWorker = new DbWorker(options);

const makeItSo = async () => {
  console.log(`----- Starting Database Backup at ${moment().format('YYYY-MMM-DD HH:mm:ss')} -----`);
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
  console.log(`***** Finished Database Backup at ${moment().format('YYYY-MMM-DD HH:mm:ss')} *****`);
};

const start = () => {
  // const job = new cron.CronJob('*/10 * * * * *', makeItSo);
  const job = new cron.CronJob('* * */3 * * *', makeItSo);
  job.start();
};

switch (options.op) {
  case 'once':
    makeItSo();
    break;
  case 'start':
    start();
    break;
  default:
}
