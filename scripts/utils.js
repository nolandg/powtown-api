const path = require('path');
const qatch = require('await-to-js').default;
const fs = require('fs');
const AWS = require('aws-sdk');
const chalk = require('chalk');
const moment = require('moment');
const mkdirp = require('mkdirp');
const { run, printSuccess, printError, printSectionBreak, log } = require('lapki/scriptUtils'); // eslint-disable-line import/no-extraneous-dependencies

const { settings: allSettings } = require('../src/utils');

const rootDir = path.resolve(__dirname, '../');

class DbWorker {
  constructor(options) {
    const defaultOptions = {
      db: 'PostgreSQL',
      env: 'dev',
      dbUser: 'prisma',
      dbName: 'prisma',
      containerName: 'postgres',
      tempFolder: './temp-folder-for-backup-db-script',
    };
    this.options = { ...defaultOptions, ...options };

    this.settings = allSettings.aws.s3;
    this.bucket = this.settings.privateBucket;
    this.acl = 'private';

    AWS.config.update({
      region: this.settings.region,
      accessKeyId: this.settings.accessKeyId,
      secretAccessKey: this.settings.secretAccessKey,
    });
    this.s3 = new AWS.S3({ apiVersion: '2006-03-01', params: { Bucket: this.bucket } });
  }

  async uploadToS3(sourceFile, key) {
    const body = fs.createReadStream(sourceFile);

    printSectionBreak('Starting S3 upload');
    log(`\tRegion: ${chalk.magenta(this.settings.region)}`);
    log(`\tBucket: ${chalk.magenta(this.bucket)}`);
    log(`\tACL: ${chalk.magenta(this.acl)}`);
    log(`\tKey: ${chalk.magenta(key)}`);
    const [error, data] = await qatch(this.s3.upload({ Key: key, Body: body, ACL: this.acl }).promise());

    if(error) {
      printError('Uploading to S3', error);
      throw error;
    }

    printSuccess('Finished upload to S3.');
    return data;
  }

  async downloadFromS3(destFile, key) {
    return new Promise(async (resolve, reject) => {
      printSectionBreak('Starting S3 download');
      log(`\tRegion: ${chalk.magenta(this.settings.region)}`);
      log(`\tBucket: ${chalk.magenta(this.bucket)}`);
      log(`\tACL: ${chalk.magenta(this.acl)}`);
      log(`\tKey: ${chalk.magenta(key)}`);
      const [error, data] = await qatch(this.s3.getObject({ Key: key }).promise());

      if(error) {
        printError('Downloading From S3', error);
        throw error;
      }
      printSuccess('Finished download from S3.');

      log('Saving file...');
      mkdirp.sync(path.dirname(destFile));
      fs.writeFileSync(destFile, data.Body);

      printSuccess('Finished saving file.');

      resolve(destFile);
    });
  }

  dumpDb(fileName) {
    const { options } = this;

    const command = `
    docker-compose exec -T ${options.containerName} \\
      pg_dump --username ${options.dbUser} --format=plain ${options.dbName} --clean --create \\
      | gzip > ${path.resolve(fileName)}
    `;

    const dir = path.dirname(fileName);
    log(`Ensuring ${chalk.magenta(dir)} folder exists and creating if not...`);
    mkdirp.sync(dir);

    log(`Starting database dump to file ${chalk.magenta(fileName)}...`);
    run(command, rootDir);

    const stats = fs.statSync(fileName);
    const size = Math.round(stats.size / 1000);
    if(size < 50) {
      printError('Dumping DB', `Gzipped size of file is only ${chalk.red(`${size}kb`)}!`);
      throw(new Error(`Gzipped size of file is only ${size}kb!`));
    }

    printSuccess(`Finished database dump. Gzipped size: ${size}kb`);
    return { gzippedSize: size };
  }

  disconnectAllUsers(fileName) {
    const { options } = this;

    const dbToConnectTo = 'postgres';
    const command = `
    docker-compose exec -T ${options.containerName} \\
      psql --username ${options.dbUser} --dbname ${dbToConnectTo} -c \\
      "SELECT pg_terminate_backend(pg_stat_activity.pid)
       FROM pg_stat_activity
       WHERE pg_stat_activity.datname = 'prisma' AND pid <> pg_backend_pid();"
    `;
    log('Disconnecting all other users...');
    run(command, rootDir);

    printSuccess('Finished disconnecting all users');
  }

  restoreFromFile(fileName) {
    const { options } = this;

    this.disconnectAllUsers();

    const dbToConnectTo = 'postgres';
    const command = `
    gunzip -c ${path.resolve(fileName)} | docker-compose exec -T ${options.containerName} \\
      psql --username ${options.dbUser} --dbname ${dbToConnectTo}
    `;
    log(`Starting database restore from file ${chalk.magenta(fileName)}...`);
    run(command, rootDir);

    printSuccess('Finished retoring database');
  }

  async restoreFromKey(key) {
    const { options } = this;

    const tempFile = path.join(options.tempFolder, key);
    await this.downloadFromS3(tempFile, key);
    this.restoreFromFile(tempFile);
  }

  async backup() {
    const { options } = this;

    const fileName = `${moment().format('YYYY-MMM-DD_HH-mm-ss')}.dump.gz`;
    const filePath = path.join(options.tempFolder, fileName);
    const key = path.join('database-backups', options.env, options.db, moment().format('YYYY'), moment().format('MMMM'), fileName);
    const { gzippedSize } = this.dumpDb(filePath);
    await this.uploadToS3(filePath, key);
    printSuccess('Finished backup.');
    return { key, filePath, fileName, region: this.settings.region, bucket: this.bucket, gzippedSize };
  }


  cleanup() {
    const { options } = this;

    log('Starting cleanup...');
    log('Removing temp folder...');
    run(`rm -rf ${path.resolve(options.tempFolder)}`, rootDir);
  }
}

module.exports = { DbWorker };
