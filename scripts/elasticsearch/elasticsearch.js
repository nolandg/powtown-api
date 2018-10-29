const elasticsearch = require('elasticsearch');
const { Prisma } = require('prisma-binding');
const qatch = require('await-to-js').default;
const chalk = require('chalk');
const moment = require('moment');
// const cron = require('cron');
const commandLineArgs = require('command-line-args');

const options = {
  resetState: 'false',
  startJobs: 'false',
  initIndex: 'false',
  ...commandLineArgs([
    { name: 'resetState', alias: 'r', type: String },
    { name: 'startJobs', alias: 's', type: String },
    { name: 'initIndex', alias: 'i', type: String },
  ]),
};

options.resetState = !!(options.resetState === 'true');
options.startJobs = !!(options.startJobs === 'true');
options.initIndex = !!(options.initIndex === 'true');

const stateRecordName = 'elasticsearch-worker-state';
const indexName = 'powtown';

const es = new elasticsearch.Client({
  apiVersion: '6.3',
  host: 'localhost:9200',
  log: 'warning',
});

const db = new Prisma({
  typeDefs: '../../src/generated/prisma.graphql',
  endpoint: 'http://localhost:4466/powtown-graphql-api/v1',
});


const createNewState = () => db.mutation.createAppSetting({ data: {
  name: stateRecordName,
  title: 'Elasticsearch Worker State',
  description: 'Stores state information for the worker that keeps elasticsearch in sync with Postgres DB.',
  value: {
    lastCheckForUpserts: moment('1970-01-01T00:00:00'),
    lastCheckForDeletes: moment('1970-01-01T00:00:00'),
  },
} }, '{value}');

const resetState = async () => {
  console.log(chalk.yellow('Resetting state...'));

  await qatch(db.mutation.deleteAppSetting({ where: { name: stateRecordName } }));
  const [error] = await qatch(createNewState());

  if(error) {
    console.error(chalk.red(error));
    console.error(chalk.red('✖️ Failed 😞'));
    return;
  }

  console.log(chalk.green('✔️ Done.'));
};

const getState = async () => {
  let [error, result] = await qatch(db.query.appSetting({ where: { name: stateRecordName } }, '{value}'));
  if(error) throw error;

  if(!result) {
    console.log(chalk.yellow('No worker state found in database, creating new state...'));
    [error, result] = await qatch(createNewState());
    if(error) throw error;
  }

  const state = result.value;
  return state;
};

const findNewUpsertedPosts = async ({ maxRows, state }) => {
  const [error, posts] = await qatch(db.query.posts(
    {
      where: { updatedAt_gt: state.lastCheckForUpserts },
      orderBy: 'updatedAt_ASC',
      first: maxRows,
    },
    '{id, title, url, bodyHtml, summary, keywords, uses, coverImage {location}, updatedAt}',
  ));
  if(error) throw error;

  return posts;
};

const indexPost = async (post) => {
  const { id, title, url, bodyHtml, summary, keywords, uses, coverImage } = post;

  return es.index({
    index: indexName,
    type: 'post',
    id,
    body: {
      title, url, body: bodyHtml, summary, keywords, uses, coverImage: coverImage ? coverImage.location : '',
    },
  });
};

const updateLastCheckForUpserts = async (date) => {
  const [error] = await qatch(db.mutation.updateAppSetting({
    where: { name: stateRecordName },
    data: { value: { lastCheckForUpserts: date } },
  }, '{value}'));

  if(error) throw error;
};

const indexNewUpserts = async ({ maxRows }) => new Promise(async (resolve, reject) => {
  const [stateError, state] = await qatch(getState());
  if(stateError) { reject(stateError); return; }

  const posts = await findNewUpsertedPosts({ state, maxRows });
  if(!posts || !posts.length) {
    console.log(chalk.blue('No new upserts found, nothing to do.'));
    resolve({ indexedCount: 0 });
    return;
  }
  console.log(chalk.blue(`Found ${posts.length} posts to be indexed.`));

  const promises = posts.map((post, index) => {
    console.log(chalk.gray(`    • Indexing ${index + 1}/${posts.length}: "${post.title}" last updated on ${moment(post.updatedAt).format('MMM DD, YYYY')} at ${moment(post.updatedAt).format('HH:mm:ss')} (${post.bodyHtml.length} characters)...`));
    return indexPost(post);
  });
  Promise.all(promises).then(async () => {
    console.log(chalk.green('Finished indexing new upserts.'));
    await updateLastCheckForUpserts(posts[posts.length - 1].updatedAt);
    console.log(chalk.green('Updated lastCheckForUpserts state in database.'));

    resolve({ indexedCount: posts.length });
  }, reject);
});


const indexNewUpsertsJob = () => {
  console.log(chalk.blue('Starting job to index new upserts...'));

  const maxRows = 10;
  const intervalMinutes = 1;

  indexNewUpserts({ maxRows }).then(
    (result) => {
      console.log(chalk.green(`✔️ Done. Indexed ${result.indexedCount} rows.`));
      if(result.indexedCount === maxRows) {
        console.log(chalk.blue('There may be more upserts to index, starting job again in 5 seconds...'));
        setTimeout(indexNewUpsertsJob, 1e3);
      }else{
        console.log(chalk.magenta(`Starting again in ${intervalMinutes} minutes.`));
        setTimeout(indexNewUpsertsJob, intervalMinutes * 60 * 1000); // run again in N-minutes
      }
    },
    (error) => {
      console.error(chalk.red(error));
      console.error(chalk.red('✖️ Failed 😞'));
    },
  );
};

const deleteIndex = async () => {
  console.log(chalk.blue('Deleting index...'));
  const [error] = await qatch(es.indices.delete({ index: indexName }));
  if(error) {
    console.log(chalk.yellow('Error deleting index, probably doesn\'t exist anyway.'));
  }
};

const initIndex = async () => new Promise(async (resolve, reject) => {
  console.log(chalk.blue('Initializing index...'));
  deleteIndex();

  const [error, result] = await qatch(es.indices.create({
    index: indexName,
    body: {
      number_of_shards: 1,
      number_of_replicas: 1,
      settings: {
        analysis: {
          analyzer: {
            default: {
              tokenizer: 'standard',
              filter: ['standard', 'lowercase', 'default_stemmer'],
            },
          },
          filter: {
            default_stemmer: {
              type: 'stemmer',
              name: 'english',
            },
          },
        },
      },
    },
  }));
  if(error) { reject(error); return; }

  resolve();
});

if(options.resetState) {
  resetState();
}

if(options.initIndex) {
  initIndex().then((result) => {
    console.log(chalk.green('✔️ Done creating index.'));
  }).catch((error) => {
    console.error(error);
    console.error(chalk.red('✖️ Failed 😞'));
  });
}

if(options.startJobs) {
  console.log(chalk.blue('Starting jobs...'));
  indexNewUpsertsJob();
  // const upsertJob = new cron.CronJob('* */3 * * * *', indexNewUpsertsJob);
  // upsertJob.start();
}
