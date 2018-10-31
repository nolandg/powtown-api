const elasticsearch = require('elasticsearch');
const qatch = require('await-to-js').default;

const es = new elasticsearch.Client({
  apiVersion: '6.3',
  host: 'localhost:9200',
  log: 'warning',
});

const normalizeSuggestion = s => ({
  text: s.text,
  length: s.length,
  offset: s.offset,
  options: s.options.map((o, index) => ({
    text: o.text,
    score: o.score,
    freq: o.freq,
    key: index,
  })),
});

const search = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  const { query } = args;

  const [error, result] = await qatch(es.search({
    index: 'powtown',
    type: 'post',
    body: {
      query: {
        multi_match: {
          query,
          fields: ['keywords^3', 'title^2', 'body^1'],
        },
      },
      highlight: {
        number_of_fragments: 3,
        fragment_size: 200,
        post_tags: '</strong>',
        fields: {
          title: { pre_tags: '<strong>', post_tags: '</strong>' },
          body: { pre_tags: '<strong>', post_tags: '</strong>' },
        },
      },
      suggest: {
        text: query,
        simple_phrase: {
          phrase: {
            field: 'body.trigram',
            confidence: 1,
            max_errors: 3,
            size: 1,
            gram_size: 6,
            direct_generator: [{
              field: 'body.trigram',
              suggest_mode: 'missing',
              max_edits: 2,
              prefix_length: 3,
            }],
            highlight: {
              pre_tag: '<strong>',
              post_tag: '</strong>',
            },
          },
        },
      },
      _source: ['id', 'title', 'url', 'uses', 'coverImage'],
      from: 0,
      size: 10,
    },
  }));
  if(error) { reject(error); return; }

  const normalizedResult = {
    took: result.took,
    timedOut: result.timed_out,
    hits: {
      maxScore: result.hits.max_score,
      hits: result.hits.hits.map(hit => ({
        type: hit._type,
        score: hit._score,
        doc: {
          id: hit._id,
          title: hit._source.title,
          url: hit._source.url,
          uses: hit._source.uses,
          coverImage: hit._source.coverImage,
        },
        highlight: {
          title: hit.highlight.title,
          body: hit.highlight.body,
        },
      })),
    },
    suggestions: result.suggest.simple_phrase[0].options,
  };

  resolve(normalizedResult);
});


module.exports = { queries: { search } };
