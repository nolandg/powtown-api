const path = require('path');
const qatch = require('await-to-js').default;
const fs = require('fs');
const AWS = require('aws-sdk');
const chalk = require('chalk');
const moment = require('moment');
const childProcess = require('child_process');
const mkdirp = require('mkdirp');

const { settings: allSettings } = require('../src/utils');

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

    console.log(chalk.blue('Starting S3 upload:'));
    console.log(chalk.gray('\tRegion: ') + chalk.magenta(this.settings.region));
    console.log(chalk.gray('\tBucket: ') + chalk.magenta(this.bucket));
    console.log(chalk.gray('\tACL: ') + chalk.magenta(this.acl));
    console.log(chalk.gray('\tKey: ') + chalk.magenta(key));
    const [error, data] = await qatch(this.s3.upload({ Key: key, Body: body, ACL: this.acl }).promise());

    if(error) {
      console.error(chalk.red.bold('############### Error Uploading to S3: ###############\n'), error);
      throw error;
    }

    console.log(chalk.green('✔️ Finished upload to S3.'));
    return data;
  }

  async downloadFromS3(destFile, key) {
    return new Promise(async (resolve, reject) => {
      console.log(chalk.blue('Starting S3 download:'));
      console.log(chalk.gray('\tRegion: ') + chalk.magenta(this.settings.region));
      console.log(chalk.gray('\tBucket: ') + chalk.magenta(this.bucket));
      console.log(chalk.gray('\tACL: ') + chalk.magenta(this.acl));
      console.log(chalk.gray('\tKey: ') + chalk.magenta(key));
      const [error, data] = await qatch(this.s3.getObject({ Key: key }).promise());

      if(error) {
        console.error(chalk.red.bold('############### Error Downloading From S3: ###############\n'), error);
        throw error;
      }
      console.log(chalk.green('✔️ Finished download from S3.'));

      console.log(chalk.gray('Saving file...'));
      mkdirp.sync(path.dirname(destFile));
      fs.writeFileSync(destFile, data.Body);

      console.log(chalk.green('✔️ Finished saving file...'));

      resolve(destFile);
    });
  }

  dumpDb(fileName) {
    const { options } = this;

    const command = `
    docker-compose exec -T ${options.containerName} \\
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
      throw error;
    }

    const stats = fs.statSync(fileName);
    const size = stats.size;
    if(size < 5000) {
      console.error(chalk.red.bold('############### Error Dumping DB: ###############\n'));
      console.error(chalk.red.bold(`Gzipped size of file is only ${chalk.red(`${size}kb`)}!`));
      throw(new Error(`Gzipped size of file is only ${size}kb!`));
    }

    console.log(chalk.green(`✔️ Finished database dump. Gzipped size: ${size}kb`));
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
       WHERE pg_stat_activity.datname = 'prisma' AND pid <Fragment> pg_backend_pid();"
    `;
    console.log(chalk.blue('Disconnecting all other users...'));
    console.log(chalk.gray(`running command: \n${chalk.italic(command)}`));
    try{
      childProcess.execSync(command, { stdio: [0, 1, 2] });
    }catch(error) {
      console.error(chalk.red.bold('############### Error Disconnecting All Users: ###############\n'), error);
      throw error;
    }

    console.log(chalk.green('✔️ Finished disconnecting all users'));
  }

  restoreFromFile(fileName) {
    const { options } = this;

    this.disconnectAllUsers();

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
      throw error;
    }

    console.log(chalk.green('✔️ Finished retoring database'));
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
    console.log(chalk.green('✔️ Finished backup.'));
    return { key, filePath, fileName, region: this.settings.region, bucket: this.bucket, gzippedSize };
  }


  cleanup() {
    const { options } = this;

    console.log(chalk.blue('Starting cleanup...'));
    console.log(chalk.gray('Removing temp folder...'));
    childProcess.execSync(`rm -rf ${options.tempFolder}`, { stdio: [0, 1, 2] });
  }
}

module.exports = { DbWorker };
