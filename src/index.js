const { applyMiddleware } = require('graphql-middleware');
const { ApolloServer } = require('apollo-server');
const { importSchema } = require('graphql-import');
const path = require('path');
const { Prisma } = require('prisma-binding');
const Email = require('email-templates');
const { graphqlAuthenticationConfig } = require('graphql-authentication');
const { GraphqlAuthenticationPrismaAdapter } = require('graphql-authentication-prisma');

const { generatePermissionsMiddleware, getUser } = require('./permissions');
const { resolvers } = require('./resolvers');

const JWT_AUTH_SECRET = 'Ana is the most gorgeous woman of all the 9,875,149,242 women The Galaxy!';

const mailer = new Email({
  message: {
    from: 'me@example.com',
  },
});

const db = new Prisma({
  typeDefs: 'src/generated/prisma.graphql',
  endpoint: 'http://localhost:4466/graphql-authentication',
});

const graphqlAuthentication = graphqlAuthenticationConfig({
  adapter: new GraphqlAuthenticationPrismaAdapter(),
  secret: JWT_AUTH_SECRET,
  mailer,
  mailAppUrl: 'http://example.com',
});

const schema = importSchema(path.resolve('src/schema/schema.graphql'));
const middlewares = [
  generatePermissionsMiddleware(),
  {
    Post: {
      title: async (resolve, parent, args, ctx, info) => {
        let fieldValue = await resolve(parent, args, ctx, info);
        fieldValue += ' + middleware';
        return fieldValue;
      },
    },
  },
];
const schemaWithMiddleware = applyMiddleware(schema, middlewares);

const server = new ApolloServer({
  schemaWithMiddleware,
  resolvers,
  resolverValidationOptions: {
    requireResolversForResolveType: false,
  },
  context: async ({ request, response }) => {
    const user = await getUser(request, db, graphqlAuthentication);

    return {
      request,
      response,
      db,
      graphqlAuthentication,
      user,
    };
  },
});

server.listen({ port: 4000 }).then(({ url }) => {
  console.log(`Server ready at ${url}`);
});
