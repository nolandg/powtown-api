const { GraphQLServer } = require('graphql-yoga');
const { Prisma } = require('prisma-binding');
const Email = require('email-templates');
const { graphqlAuthenticationConfig, getUserId } = require('graphql-authentication');
const { GraphqlAuthenticationPrismaAdapter } = require('graphql-authentication-prisma');
const { permissions } = require('./permissions');
const { resolvers } = require('./resolvers');

const JWT_AUTH_SECRET = 'Ana is the most gorgeous woman in The Galaxy.';

const mailer = new Email({
  message: {
    from: 'me@example.com',
  },
});

const graphqlAuthentication = graphqlAuthenticationConfig({
  adapter: new GraphqlAuthenticationPrismaAdapter(),
  secret: JWT_AUTH_SECRET,
  mailer,
  mailAppUrl: 'http://example.com',
});

const safelyGetUserId = (request) => {
  try { return getUserId({ request, graphqlAuthentication }); } catch(error) { return ''; }
};

const server = new GraphQLServer({
  typeDefs: 'src/schema/schema.graphql',
  resolvers,
  resolverValidationOptions: {
    requireResolversForResolveType: false,
  },
  middlewares: [permissions],
  context: reqres => ({
    ...reqres,
    db: new Prisma({
      typeDefs: 'src/generated/prisma.graphql',
      endpoint: 'http://localhost:4466/graphql-authentication',
    }),
    graphqlAuthentication,
    userId: safelyGetUserId(reqres.request),
  }),
});
server.start(() => console.log('Server is running on localhost:4000'));
