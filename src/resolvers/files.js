const path = require('path');
const qatch = require('await-to-js').default;
const fs = require('fs');
const AWS = require('aws-sdk');
const { v4: uuid } = require('uuid');
const _ = require('lodash');
const mkdirp = require('mkdirp');

const uploadToS3 = async (filePath, key, ctx, { isPublic }) => {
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
    throw error;
  }

  console.log('Finished upload to S3.');
  return data;
};

const convertMimeTypeToFileType = (mimetype) => {
  if(mimetype.includes('image')) return 'IMAGE';
  return 'OTHER';
};

const saveFileToDb = async (fileData, s3FileData, ctx, info) => {
  const { filename, mimetype, encoding, fileUuid } = fileData;
  const type = convertMimeTypeToFileType(mimetype);
  const { ETag: etag, Location: location, Key: s3Key, VersionId: s3VersionId, Bucket: s3Bucket } = s3FileData;

  const mutationData = {
    filename,
    uuid: fileUuid,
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

const uploadFile = (parent, { file }, ctx, info) => new Promise(async (resolve, reject) => {
  const { stream, filename, mimetype, encoding } = await file;
  const tempFolder = path.join('temp');
  file.uuid = uuid();
  const tempFilePath = path.join(tempFolder, file.uuid);
  const key = `uploads/${file.uuid}/${filename}`;

  mkdirp.sync(path.dirname(tempFilePath));
  const writeStream = fs.createWriteStream(tempFilePath, { });

  try{
    stream.pipe(writeStream);
  }catch(error) {
    console.error(error);
    stream.close();
    writeStream.close();
    reject(error);
  }

  writeStream.on('finish', async () => {
    console.log('Finished file upload to server, now uploading to S3...');
    const s3FileData = await uploadToS3(tempFilePath, key, ctx, { isPublic: true });
    const [error, dbFile] = await qatch(
      saveFileToDb({ filename, mimetype, encoding, fileUuid: file.uuid }, s3FileData, ctx, info),
    );
    if(error) {
      console.error('Error saving file to database: ', error);
      reject(error);
    }
    resolve(dbFile);
  });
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
