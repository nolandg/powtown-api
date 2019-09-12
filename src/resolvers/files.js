const path = require('path');
const qatch = require('await-to-js').default;
const fs = require('fs');
const AWS = require('aws-sdk');
const { v4: makeUuid } = require('uuid');
const _ = require('lodash');
// const mkdirp = require('mkdirp');
const sharp = require('sharp');
const getUri = require('get-uri');

const uploadToS3 = (filePathOrBuffer, key, ctx, { isPublic }) => new Promise(async (resolve, reject) => {
  const settings = ctx.settings.aws.s3;
  const bucket = isPublic ? settings.publicBucket : settings.privateBucket;
  const acl = isPublic ? 'public-read' : 'private';

  AWS.config.update({
    region: settings.region,
    accessKeyId: settings.accessKeyId,
    secretAccessKey: settings.secretAccessKey,
  });

  const s3 = new AWS.S3({ apiVersion: '2006-03-01', params: { Bucket: bucket } });

  let contentType = 'application/octet-stream';
  const lcKey = key.toLowerCase();
  if (_.endsWith(lcKey, '.pdf')) contentType = 'application/pdf';
  if (_.endsWith(lcKey, '.doc')) contentType = 'application/msword';
  if (_.endsWith(lcKey, '.docx')) contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (_.endsWith(lcKey, '.png')) contentType = 'image/png';
  if (_.endsWith(lcKey, '.jpg')) contentType = 'image/jpeg';
  if (_.endsWith(lcKey, '.jpeg')) contentType = 'image/jpeg';
  if (_.endsWith(lcKey, '.csv')) contentType = 'text/csv';


  const body = typeof filePathOrBuffer === 'string' ? fs.createReadStream(filePathOrBuffer) : filePathOrBuffer;

  const [error, data] = await qatch(s3.upload({
    Key: key,
    Body: body,
    ACL: acl,
    CacheControl: 'max-age=604800',
    ContentType: contentType,
  }).promise());

  if (error) {
    console.log('Error uploading to S3: ', error);
    reject(error);
    return;
  }

  console.log(`Finished upload to S3 of key "${key}".`);
  resolve(data);
});

const convertMimeTypeToFileType = (mimetype) => {
  if (mimetype.includes('image')) return 'IMAGE';
  return 'OTHER';
};

const saveFileToDb = (fileData, s3FileData, ctx, info) => {
  const { filename, mimetype, encoding, uuid, id } = fileData;
  const type = convertMimeTypeToFileType(mimetype);
  const { ETag: etag, Location: location, Key: s3Key, VersionId: s3VersionId, Bucket: s3Bucket } = s3FileData;

  const mutationData = {
    filename,
    uuid,
    mimetype,
    encoding,
    etag,
    location,
    s3Key,
    s3VersionId,
    s3Bucket,
    options: {},
    type,
    user: !id ? { connect: { id: ctx.user.id } } : undefined,
  };

  if (id) return ctx.db.mutation.updateFile({ where: { id }, data: mutationData }, info);
  return ctx.db.mutation.createFile({ data: mutationData }, info);
};

const saveToDisk = ({ stream, outPath }) => new Promise(async (reject, resolve) => {
  const writeStream = fs.createWriteStream(outPath, {});

  try {
    stream.pipe(writeStream);
  } catch (error) {
    stream.close();
    writeStream.close();
    reject(error);
  }

  writeStream.on('finish', resolve);
});

const buildS3Key = (uuid, filename, variant) => `uploads/${uuid}/${variant}/${filename}`;

const uploadResizedImageToS3 = ({ inputBuffer, options, key, ctx }) => new Promise(async (resolve, reject) => {
  const quality = 85;

  // Resize image
  const [error, buffer] = await qatch(sharp(inputBuffer).resize(options).jpeg({ quality }).toBuffer());
  if (error) { reject(error); return; }

  // Upload to S3
  const [s3Error, s3FileData] = await qatch(uploadToS3(buffer, key, ctx, { isPublic: true }));
  if (s3Error) { reject(s3Error); }

  resolve(s3FileData);
});

const saveFile = (file, ctx, info) => new Promise(async (resolve, reject) => {
  const { stream, filename, mimetype, encoding } = await file;
  const uuid = file.uuid || makeUuid();
  const fileType = convertMimeTypeToFileType(mimetype);

  // Save original of any file type
  const originalFilename = `${uuid}-${filename}`;
  const originaFilePath = path.resolve('temp', originalFilename);
  // Save to disk
  const [diskError] = await qatch(saveToDisk({ stream, outPath: originaFilePath }));
  if (diskError) { reject(diskError); return; }
  // Upload to S3
  const [s3Error, s3FileData] = await qatch(uploadToS3(originaFilePath, buildS3Key(uuid, filename, 'original'), ctx, { isPublic: true }));
  if (s3Error) { reject(s3Error); return; }
  // Save to database
  const [dbError, dbFile] = await qatch(saveFileToDb({ filename, mimetype, encoding, uuid, id: file.id }, s3FileData, ctx, info));
  if (dbError) { reject(dbError); return; }

  // Save different sizes of images
  if (fileType === 'IMAGE') {
    const input = fs.readFileSync(originaFilePath);
    const sizes = [
      { variant: 'small-thumb', options: { height: 50 } },
      { variant: 'thumb', options: { height: 100 } },
      { variant: 'x-small', options: { width: 300 } },
      { variant: 'small', options: { width: 500 } },
      { variant: 'medium', options: { width: 700 } },
      { variant: 'large', options: { width: 1000 } },
      { variant: 'x-large', options: { width: 1500 } },
      { variant: 'xx-large', options: { width: 2000 } },
    ];
    const uploadPromises = sizes.map(size => uploadResizedImageToS3({
      inputBuffer: input,
      options: size.options,
      key: buildS3Key(uuid, filename, size.variant),
      ctx,
    }));
    const [sizesError, s3FileDatas] = await qatch(Promise.all(uploadPromises));
    if (sizesError) { reject(sizesError); return; }

    const dbFileSizesValue = {};
    sizes.forEach((size, i) => {
      dbFileSizesValue[size.variant] = {
        width: size.options.width,
        height: size.options.height,
        location: s3FileDatas[i].Location,
      };
    });

    const [dbSizesError] = await qatch(ctx.db.mutation.updateFile({ where: { id: dbFile.id }, data: { sizes: dbFileSizesValue } }, '{id}'));
    if (dbSizesError) { reject(dbSizesError); return; }
  }

  resolve(dbFile);
});

const getStreamFromUri = uri => new Promise(async (resolve, reject) => {
  getUri(uri, (error, stream) => {
    if (error) reject(error);
    else resolve(stream);
  });
});

const resaveAllImages = (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  const [fetchError, dbFiles] = await qatch(ctx.db.query.files({ where: { type: 'IMAGE' } }, '{id, filename, mimetype, encoding, location, uuid}'));
  if (fetchError) { reject(fetchError); return; }

  const errors = [];
  let completedCount = 0;

  console.log(`Found ${dbFiles.length} files.`);

  for (const dbFile of dbFiles) { //eslint-disable-line
    const stream = await getStreamFromUri(dbFile.location);
    const [uploadError] = await qatch(saveFile({ ...dbFile, stream }, ctx, '{id}')); // eslingt-disable-line
    if (uploadError) {
      errors.push(uploadError);
      console.error(`Error uploading "${dbFile.filename}": `, uploadError);
    } else {
      completedCount += 1;
      console.log(`Finished uploading ${completedCount} files`);
    }
  }

  console.log(`Finished with ${errors.length} errors.`);
  resolve({ completedCount, errorCount: errors.length });
});

const uploadFile = (parent, { file }, ctx, info) => saveFile(file, ctx, info);

const transformOneFileArg = async (arg, parent, ctx) => {
  if (!arg) return arg;

  if (arg.upload) {
    const file = arg.upload;
    const [uploadError, dbFile] = await qatch(uploadFile(parent, { file }, ctx, '{id}'));
    if (uploadError) throw uploadError;
    arg.connect = { id: dbFile.id };
  } else if (arg.oneFileConnection) {
    arg = arg.oneFileConnection;
  }

  delete arg.oneFileConnection;
  delete arg.upload;
  return arg;
};

const transformManyFilesArg = async (arg, parent, ctx) => {
  if (!arg) return arg;

  // Start with existing connections
  let connections = _.get(arg, 'manyFilesConnection.connect', []);
  // Add new connections by uploading the files and grabbing their IDs
  if (arg.uploads) {
    const uploadPromises = arg.uploads.map(file => uploadFile(parent, { file }, ctx, '{id}'));

    const [error, dbFiles] = await qatch(Promise.all(uploadPromises));
    if (error) throw error;
    connections = [...connections, ...dbFiles.map(({ id }) => ({ id }))];
  }

  arg = {
    ...arg.manyFilesConnection,
    connect: connections,
  };

  return arg;
};

const resolverWithFiles = (mutation, { oneFields = [], manyFields = [], connectUser = false }) => (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  for (let fieldName of oneFields) { // eslint-disable-line
    const [transformError, result] = await qatch(transformOneFileArg(args.data[fieldName], parent, ctx));
    if (transformError) { reject(transformError); return; }
    args.data[fieldName] = result;
  }
  for (let fieldName of manyFields) { // eslint-disable-line
    const [transformError, result] = await qatch(transformManyFilesArg(args.data[fieldName], parent, ctx));
    if (transformError) { reject(transformError); return; }
    args.data[fieldName] = result;
  }

  if (connectUser) {
    args.data.user = {
      connect: { id: ctx.user.id },
    };
  }

  const [dbError, doc] = await qatch(ctx.db.mutation[mutation](args, info));

  if (dbError) {
    reject(dbError);
  } else {
    resolve(doc);
  }
});

module.exports = { resolverWithFiles, mutations: { uploadFile, resaveAllImages }, uploadToS3 };
