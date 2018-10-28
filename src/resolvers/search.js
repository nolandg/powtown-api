const elasticsearch = require('elasticsearch');
const qatch = require('await-to-js').default;

const es = new elasticsearch.Client({
  apiVersion: '6.3',
  host: 'localhost:9200',
  log: 'warning',
});

const search = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  const [error, result] = await qatch(es.search({
    index: 'powtown',
    body: {

    },
  }));
  if(error) reject(error);

  resolve(result);
});


module.exports = { queries: { search } };
