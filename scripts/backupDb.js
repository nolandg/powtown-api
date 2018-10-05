const path = require('path');
const qatch = require('await-to-js').default;
const fs = require('fs');
const AWS = require('aws-sdk');
const commandLineArgs = require('command-line-args');
const chalk = require('chalk');
const moment = require('moment');
const childProcess = require('child_process');
const mkdirp = require('mkdirp');

const { settings: allSettings } = require('../src/utils');

const settings = allSettings.aws.s3;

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

const bucket = settings.privateBucket;
const acl = 'private';

AWS.config.update({
  region: settings.region,
  accessKey: settings.accessKey,
  secretAccessKey: settings.secretAccessKey,
});
const s3 = new AWS.S3({ apiVersion: '2006-03-01', params: { Bucket: bucket } });

const uploadToS3 = async (sourceFile, key) => {
  const body = fs.createReadStream(sourceFile);

  console.log(chalk.blue('Starting S3 upload:'));
  console.log(chalk.gray('\tRegion: ') + chalk.magenta(settings.region));
  console.log(chalk.gray('\tBucket: ') + chalk.magenta(bucket));
  console.log(chalk.gray('\tACL: ') + chalk.magenta(acl));
  console.log(chalk.gray('\tKey: ') + chalk.magenta(key));
  const [error, data] = await qatch(s3.upload({ Key: key, Body: body, ACL: acl }).promise());

  if(error) {
    console.error(chalk.red.bold('############### Error Uploading to S3: ###############\n'), error);
    process.exit(1);
  }

  console.log(chalk.green('✔️ Finished upload to S3.'));
  return data;
};

const downloadFromS3 = (destFile, key) => new Promise(async (resolve, reject) => {
  console.log(chalk.blue('Starting S3 download:'));
  console.log(chalk.gray('\tRegion: ') + chalk.magenta(settings.region));
  console.log(chalk.gray('\tBucket: ') + chalk.magenta(bucket));
  console.log(chalk.gray('\tACL: ') + chalk.magenta(acl));
  console.log(chalk.gray('\tKey: ') + chalk.magenta(key));
  const [error, data] = await qatch(s3.getObject({ Key: key }).promise());

  if(error) {
    console.error(chalk.red.bold('############### Error Downloading From S3: ###############\n'), error);
    process.exit(1);
  }
  console.log(chalk.green('✔️ Finished download from S3.'));

  console.log(chalk.gray('Saving file...'));
  mkdirp.sync(path.dirname(destFile));
  fs.writeFileSync(destFile, data.Body);

  console.log(chalk.green('✔️ Finished saving file...'));

  resolve(destFile);
});

const dumpDb = (fileName) => {
  const command = `
    docker-compose exec ${options.containerName} \\
      pg_dump --username ${options.dbUser} --format=plain ${options.dbName} --clean --create \\
      | gzip > ${fileName}
    `;

  const dir = path.dirname(fileName);
  console.log(chalk.gray(`Ensuring ${chalk.magenta(dir)} folder exists and creating if not...`));
  mkdirp.sync(dir);

  console.log(chalk.blue(`Starting database dump to file ${chalk.magenta(fileName)}...`));
  console.log(chalk.gray(`running command: \n${chalk.italic(command)}`));
  try{
    childProcess.execSync(command, { stdio: [0, 1, 2] });
  }catch(error) {
    console.error(chalk.red.bold('############### Error Dumping DB: ###############\n'), error);
    process.exit(1);
  }

  const stats = fs.statSync(fileName);
  const size = stats.size / 1000;
  if(size < 20) {
    console.error(chalk.red.bold('############### Error Dumping DB: ###############\n'));
    console.error(chalk.red.bold(`Gzipped size of file is only ${chalk.red(`${size}kb`)}!!`));
    process.exit(1);
  }

  console.log(chalk.green(`✔️ Finished database dump. Gzipped size: ${size}kb`));
};

const disconnectAllUsers = (fileName) => {
  const dbToConnectTo = 'postgres';
  const command = `
    docker-compose exec ${options.containerName} \\
      psql --username ${options.dbUser} --dbname ${dbToConnectTo} -c \\
      "SELECT pg_terminate_backend(pg_stat_activity.pid)
       FROM pg_stat_activity
       WHERE pg_stat_activity.datname = 'prisma' AND pid <> pg_backend_pid();"
    `;
  console.log(chalk.blue('Disconnecting all other users...'));
  console.log(chalk.gray(`running command: \n${chalk.italic(command)}`));
  try{
    childProcess.execSync(command, { stdio: [0, 1, 2] });
  }catch(error) {
    console.error(chalk.red.bold('############### Error Disconnecting All Users: ###############\n'), error);
    process.exit(1);
  }

  console.log(chalk.green('✔️ Finished disconnecting all users'));
};

const restoreFromFile = (fileName) => {
  disconnectAllUsers();

  const dbToConnectTo = 'postgres';
  const command = `
    gunzip -c ${fileName} | docker-compose exec -T ${options.containerName} \\
      psql --username ${options.dbUser} --dbname ${dbToConnectTo}
    `;
  console.log(chalk.blue(`Starting database restore from file ${chalk.magenta(fileName)}...`));
  console.log(chalk.gray(`running command: \n${chalk.italic(command)}`));
  try{
    childProcess.execSync(command, { stdio: [0, 1, 2] });
  }catch(error) {
    console.error(chalk.red.bold('############### Error Restoring DB: ###############\n'), error);
    process.exit(1);
  }

  console.log(chalk.green('✔️ Finished retoring database'));
};

const restoreFromKey = async (key) => {
  const tempFile = path.join(options.tempFolder, options.restoreKey);
  await downloadFromS3(tempFile, options.restoreKey);
  restoreFromFile(tempFile);
};

const backup = async () => {
  const fileName = `${moment().format('YYYY-MMM-DD_HH-mm-ss')}.dump.gz`;
  const filePath = path.join(options.tempFolder, fileName);
  const key = path.join('database-backups', options.env, options.db, moment().format('YYYY'), moment().format('MMMM'), fileName);
  dumpDb(filePath);
  await uploadToS3(filePath, key);
  console.log(chalk.green('✔️ Finished backup.'));
};


const cleanup = () => {
  console.log(chalk.blue('Starting cleanup...'));
  console.log(chalk.gray('Removing temp folder...'));
  childProcess.execSync(`rm -rf ${options.tempFolder}`, { stdio: [0, 1, 2] });
};

const makeItSo = async () => {
  if(options.disconnectAllUsers) {
    await disconnectAllUsers();
  } else if(options.restoreFile) {
    await restoreFromFile(options.restoreFile);
  }else if(options.restoreKey) {
    await restoreFromKey(options.restoreKey);
  }else{
    await backup();
  }
  cleanup();
  console.log(chalk.green('✔️ Done.'));
};

makeItSo();
