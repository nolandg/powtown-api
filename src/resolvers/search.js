const elasticsearch = require('elasticsearch');
const qatch = require('await-to-js').default;
const _ = require('lodash');

const es = new elasticsearch.Client({
  apiVersion: '6.3',
  host: 'localhost:7229',
  log: 'warning',
});

const titleSuggestions = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  const { query } = args;

  const [error, result] = await qatch(es.search({
    index: 'powtown',
    type: 'post',
    body: {
      suggest: {
        titleSuggest: {
          prefix: query,
          completion: {
            field: 'titleSuggest',
            fuzzy: {
              fuzziness: 2,
            },
          },
        },
      },
      // query: {
      //   match: {
      //     title: query,
      //   },
      // },
      // highlight: {
      //   number_of_fragments: 1,
      //   fragment_size: 200,
      //   fields: {
      //     title: { pre_tags: '<strong>', post_tags: '</strong>' },
      //   },
      // },
      // _source: ['id', 'title', 'url', 'uses'],
      // from: 0,
      // size: 5,
    },
  }));
  if (error) { reject(error); return; }

  const suggestions = _.get(result, 'suggest.titleSuggest[0].options', []);

  const normalizedResult = suggestions.map(s => ({
    id: s._id,
    ...s._source,
  }));

  resolve(normalizedResult);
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
        fields: {
          title: { pre_tags: '<strong>', post_tags: '</strong>' },
          body: { pre_tags: '<strong>', post_tags: '</strong>' },
        },
      },
      suggest: {
        text: query,
        titleSuggest: {
          prefix: query,
          completion: {
            field: 'titleSuggest',
            fuzzy: {
              fuzziness: 2,
            },
          },
        },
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
  if (error) { reject(error); return; }

  const normalizedResult = {
    queryString: query,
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
          title: hit.highlight ? hit.highlight.title : [''],
          body: hit.highlight ? hit.highlight.body : [''],
        },
      })),
    },
    suggestions: result.suggest.simple_phrase[0].options,
    completions: {
      text: result.suggest.titleSuggest[0].text,
      options: result.suggest.titleSuggest[0].options.map(o => ({
        ...o._source,
        id: o._id,
        _completionText: o.text,
      })),
    },
  };

  console.log(normalizedResult);
  resolve(normalizedResult);
});


module.exports = { queries: { search, titleSuggestions } };
