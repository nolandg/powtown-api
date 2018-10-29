const elasticsearch = require('elasticsearch');
const { Prisma } = require('prisma-binding');
const qatch = require('await-to-js').default;
const chalk = require('chalk');
const moment = require('moment');
const cron = require('cron');


const stateRecordName = 'elasticsearch-worker-state';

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

const getState = async () => {
  // await db.mutation.deleteAppSetting({ where: { name: stateRecordName } });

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
    index: 'powtown',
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
    resolve();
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
    resolve();
  }, reject);
});

const unindexDeletes = async ({ maxRows }) => new Promise(async (resolve, reject) => {

});

const indexNewUpsertsJob = () => {
  console.log(chalk.blue('Starting job to index new upserts...'));
  indexNewUpserts({ maxRows: 999 }).then(
    (state) => {
      console.log(chalk.green('✔️ Done.'));
    },
    (error) => {
      console.error(chalk.red(error));
      console.error(chalk.red('✖️ Failed 😞'));
    },
  );
};

const upsertJob = new cron.CronJob('* * * * * *', indexNewUpsertsJob);

upsertJob.start();
