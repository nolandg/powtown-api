const elasticsearch = require('elasticsearch');
const { Prisma } = require('prisma-binding');
const qatch = require('await-to-js').default;
const chalk = require('chalk');
const moment = require('moment');
const path = require('path');
// const cron = require('cron');
const commandLineArgs = require('command-line-args');

const options = {
  resetState: false,
  startJobs: false,
  initIndex: false,
  clean: false,
  ...commandLineArgs([
    { name: 'resetState', alias: 'r', type: Boolean },
    { name: 'startJobs', alias: 's', type: Boolean },
    { name: 'initIndex', alias: 'i', type: Boolean },
    { name: 'clean', alias: 'c', type: Boolean },
  ]),
};

const stateRecordName = 'elasticsearch-worker-state';
const indexName = 'powtown';

const es = new elasticsearch.Client({
  apiVersion: '6.3',
  host: 'localhost:7229',
  log: 'warning',
});

const db = new Prisma({
  typeDefs: path.resolve(__dirname, '../../src/generated/prisma.graphql'),
  endpoint: 'http://localhost:4466/powtown-graphql-api/v1',
});


const createNewState = () => db.mutation.createAppSetting({
  data: {
    name: stateRecordName,
    title: 'Elasticsearch Worker State',
    description: 'Stores state information for the worker that keeps elasticsearch in sync with Postgres DB.',
    value: {
      lastCheckForUpserts: moment('1970-01-01T00:00:00'),
      lastCheckForDeletes: moment('1970-01-01T00:00:00'),
    },
  }
}, '{value}');

const resetState = async () => {
  console.log(chalk.yellow('Resetting state...'));

  await qatch(db.mutation.deleteAppSetting({ where: { name: stateRecordName } }));
  const [error] = await qatch(createNewState());

  if (error) {
    console.error(chalk.red(error));
    console.error(chalk.red('✖️ Failed 😞'));
    return;
  }

  console.log(chalk.green('✔️ Done.'));
};

const getState = async () => {
  let [error, result] = await qatch(db.query.appSetting({ where: { name: stateRecordName } }, '{value}'));
  if (error) throw error;

  if (!result) {
    console.log(chalk.yellow('No worker state found in database, creating new state...'));
    [error, result] = await qatch(createNewState());
    if (error) throw error;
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
  if (error) throw error;

  return posts;
};

const indexPost = async (post) => {
  const { id, title, url, bodyHtml, summary, keywords, uses, coverImage } = post;
  const titleSuggest = { input: title };

  return es.index({
    index: indexName,
    type: 'post',
    id,
    body: {
      title, titleSuggest, url, body: bodyHtml, summary, keywords, uses, coverImage: coverImage ? coverImage.location : '',
    },
  });
};

const updateLastCheckForUpserts = async (date) => {
  const [error] = await qatch(db.mutation.updateAppSetting({
    where: { name: stateRecordName },
    data: { value: { lastCheckForUpserts: date } },
  }, '{value}'));

  if (error) throw error;
};

const indexNewUpserts = async ({ maxRows }) => new Promise(async (resolve, reject) => {
  const [stateError, state] = await qatch(getState());
  if (stateError) { reject(stateError); return; }

  const posts = await findNewUpsertedPosts({ state, maxRows });
  if (!posts || !posts.length) {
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
  console.log(chalk.bgBlue(`[${moment().format('MMM DD, YYYY HH:mm:ss')}]`) + chalk.blue(' Starting job to index new upserts...'));

  const maxRows = 30;
  const intervalMinutes = 5;

  indexNewUpserts({ maxRows }).then(
    (result) => {
      console.log(chalk.green(`✔️ Done. Indexed ${result.indexedCount} rows.`));
      if (result.indexedCount === maxRows) {
        console.log(chalk.blue('There may be more upserts to index, starting job again in 5 seconds...'));
        setTimeout(indexNewUpsertsJob, 5e3);
      } else {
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
  if (error) {
    console.log(chalk.yellow('Error deleting index, probably doesn\'t exist anyway.'));
  }
};

const initIndex = async () => new Promise(async (resolve, reject) => {
  console.log(chalk.blue('Initializing index...'));
  deleteIndex();

  const [error] = await qatch(es.indices.create({
    index: indexName,
    body: {
      settings: {
        index: {
          number_of_shards: 1,
          number_of_replicas: 1,
        },
        analysis: {
          analyzer: {
            default: {
              tokenizer: 'standard',
              filter: ['standard', 'lowercase', 'default_stemmer'],
            },
            trigram: {
              type: 'custom',
              tokenizer: 'standard',
              filter: ['standard', 'shingle'],
            },
            reverse: {
              type: 'custom',
              tokenizer: 'standard',
              filter: ['standard', 'reverse'],
            },
          },
          filter: {
            default_stemmer: {
              type: 'stemmer',
              name: 'english',
            },
            shingle: {
              type: 'shingle',
              min_shingle_size: 2,
              max_shingle_size: 4,
            },
          },
        },

      },
      mappings: {
        post: {
          properties: {
            titleSuggest: {
              type: 'completion',
            },


            body: {
              type: 'text',
              fields: {
                trigram: {
                  type: 'text',
                  analyzer: 'trigram',
                },
                reverse: {
                  type: 'text',
                  analyzer: 'reverse',
                },
              },
            },
          },
        },
      },
    },
  }));
  if (error) { reject(error); return; }

  resolve();
});

const clean = async () => new Promise(async (resolve, reject) => {
  await resetState();
  await initIndex();
  await indexNewUpsertsJob();
});

if (options.clean) {
  clean().then((result) => {
    console.log(chalk.green('✔️ Done cleaning.'));
  }).catch((error) => {
    console.error(error);
    console.error(chalk.red('✖️ Failed 😞'));
  });
}

if (options.resetState) {
  resetState();
}

if (options.initIndex) {
  initIndex().then((result) => {
    console.log(chalk.green('✔️ Done creating index.'));
  }).catch((error) => {
    console.error(error);
    console.error(chalk.red('✖️ Failed 😞'));
  });
}

if (options.startJobs) {
  console.log(chalk.blue('Starting jobs...'));
  indexNewUpsertsJob();
  // const upsertJob = new cron.CronJob('* */3 * * * *', indexNewUpsertsJob);
  // upsertJob.start();
}
