const path = require('path');
const qatch = require('await-to-js').default;
const fs = require('fs');
const AWS = require('aws-sdk');
const { v4: makeUuid } = require('uuid');
const _ = require('lodash');
const mkdirp = require('mkdirp');
const sharp = require('sharp');

const uploadToS3 = (filePath, key, ctx, { isPublic }) => new Promise(async (reject, resolve) => {
  const settings = ctx.settings.aws.s3;
  const bucket = isPublic ? settings.publicBucket : settings.privateBucket;
  const acl = isPublic ? 'public-read' : 'private';

  AWS.config.update({
    region: settings.region,
    accessKeyId: settings.accessKeyId,
    secretAccessKey: settings.secretAccessKey,
  });

  const s3 = new AWS.S3({ apiVersion: '2006-03-01', params: { Bucket: bucket } });

  const body = fs.createReadStream(filePath);
  const [error, data] = await qatch(s3.upload({ Key: key, Body: body, ACL: acl, CacheControl: 'max-age=604800' }).promise());

  if(error) {
    console.error('Error uploading to S3: ', error);
    reject(error);
    return;
  }

  console.log('Finished upload to S3.');
  resolve(data);
});

const convertMimeTypeToFileType = (mimetype) => {
  if(mimetype.includes('image')) return 'IMAGE';
  return 'OTHER';
};

const saveFileToDb = (fileData, s3FileData, ctx, info) => {
  const { filename, mimetype, encoding, uuid } = fileData;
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
    user: { connect: { id: ctx.user.id } },
  };
  return ctx.db.mutation.createFile({ data: mutationData }, info);
};

const saveToDisk = ({ stream, path }) => new Promise(async (reject, resolve) => {
  const writeStream = fs.createWriteStream(path, {});

  try{
    stream.pipe(writeStream);
  }catch(error) {
    stream.close();
    writeStream.close();
    reject(error);
  }

  writeStream.on('finish', resolve);
});

const uploadFile = (parent, { file }, ctx, info) => new Promise(async (resolve, reject) => {
  const { stream, filename, mimetype, encoding } = await file;
  const uuid = makeUuid();
  const fileType = convertMimeTypeToFileType(mimetype);

  // Save original of any file type
  const originalFilename = `${uuid}-${filename}`;
  const originaFilePath = path.resolve('temp', originalFilename);
  // Save to disk
  const [diskError] = await qatch(saveToDisk({ stream, path: originaFilePath }));
  if(diskError) { reject(diskError); return; }
  // Upload to S3
  const [s3Error, s3FileData] = await qatch(uploadToS3(originaFilePath, `uploads/${uuid}/${filename}`, ctx, { isPublic: true }));
  if(s3Error) { reject(s3Error); return; }
  // Save to database
  const [dbError, dbFile] = await qatch(saveFileToDb({ filename, mimetype, encoding, uuid }, s3FileData, ctx, info));
  if(dbError) { reject(dbError); return; }

  // Save different sizes of images
  if(fileType === 'IMAGE') {
    const quality = 80;
    const input = fs.readSync(originaFilePath);
    // Small
    const [error, buffer] = await qatch(sharp(input).resize({ width }).jpeg({ quality }).toBuffer());
    if(error) reject(error);
  }
});

const transformOneFileArg = async (arg, parent, ctx) => {
  if(!arg) return arg;

  if(arg.upload) {
    const file = arg.upload;
    const [uploadError, dbFile] = await qatch(uploadFile(parent, { file }, ctx, '{id}'));
    if(uploadError) throw uploadError;
    arg.connect = { id: dbFile.id };
  } else if(arg.oneFileConnection) {
    arg = arg.oneFileConnection;
  }

  delete arg.oneFileConnection;
  delete arg.upload;
  return arg;
};

const transformManyFilesArg = async (arg, parent, ctx) => {
  if(!arg) return arg;

  // Start with existing connections
  let connections = _.get(arg, 'manyFilesConnection.connect', []);
  // Add new connections by uploading the files and grabbing their IDs
  if(arg.uploads) {
    const uploadPromises = arg.uploads.map(file => uploadFile(parent, { file }, ctx, '{id}'));

    const [error, dbFiles] = await qatch(Promise.all(uploadPromises));
    if(error) throw error;
    connections = [...connections, ...dbFiles.map(({ id }) => ({ id }))];
  }

  arg = {
    ...arg.manyFilesConnection,
    connect: connections,
  };

  return arg;
};

const resolverWithFiles = (mutation, { oneFields = [], manyFields = [], connectUser = false }) => (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  for(let fieldName of oneFields) { // eslint-disable-line
    const [transformError, result] = await qatch(transformOneFileArg(args.data[fieldName], parent, ctx));
    if(transformError) { reject(transformError); return; }
    args.data[fieldName] = result;
  }
  for(let fieldName of manyFields) { // eslint-disable-line
    const [transformError, result] = await qatch(transformManyFilesArg(args.data[fieldName], parent, ctx));
    if(transformError) { reject(transformError); return; }
    args.data[fieldName] = result;
  }

  if(connectUser) {
    args.data.user = {
      connect: { id: ctx.user.id },
    };
  }

  const [dbError, doc] = await qatch(ctx.db.mutation[mutation](args, info));

  if(dbError) {
    reject(dbError);
  }else{
    resolve(doc);
  }
});

module.exports = { resolverWithFiles, mutations: { uploadFile } };
