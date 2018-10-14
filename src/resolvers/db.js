const qatch = require('await-to-js').default;
const { DbWorker } = require('../../scripts/utils');

const backupDb = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  const dbWorker = new DbWorker(args.options);
  const [error, response] = await qatch(dbWorker.backup());
  if(error) reject(error);
  else resolve(response);
});

const restoreDb = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  const dbWorker = new DbWorker(args.options);
  if(!args.restoreKey) reject(new Error('No restoreKey supplied to database restore mutation. This must be a valid S3 object key.'));
  const [error] = await qatch(dbWorker.restoreFromKey(args.restoreKey));
  if(error) reject(error);
  else resolve({ ok: true });
});

module.exports = { mutations: { backupDb, restoreDb } };
