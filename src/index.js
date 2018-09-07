const express = require('express');
const cors = require('cors');
const { applyMiddleware } = require('graphql-middleware');
const { makeExecutableSchema } = require('graphql-tools');
const { ApolloServer } = require('apollo-server-express');
// const { ApolloServer } = require('apollo-server');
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
  endpoint: 'http://localhost:4466/powtown-graphql-api/v1',
});

const graphqlAuthentication = graphqlAuthenticationConfig({
  adapter: new GraphqlAuthenticationPrismaAdapter(),
  secret: JWT_AUTH_SECRET,
  mailer,
  mailAppUrl: 'http://example.com',
  tokenExchangeScheme: 'cookie', // vs 'header'
  tokenCookieName: 'lapki_auth_token',
});

const typeDefs = importSchema(path.resolve('src/schema/schema.graphql'));
const schema = makeExecutableSchema({
  typeDefs,
  resolvers,
  resolverValidationOptions: {
    requireResolversForResolveType: false,
  },
});
const permissionsMiddleware = generatePermissionsMiddleware();
const testMiddleware = {
  Post: {
    title: async (resolve, parent, args, ctx, info) => {
      let fieldValue = await resolve(parent, args, ctx, info);
      fieldValue += '';
      return fieldValue;
    },
  },
};
const schemaWithMiddleware = applyMiddleware(schema, permissionsMiddleware, testMiddleware);

const server = new ApolloServer({
  schema: schemaWithMiddleware,
  context: async ({ req: request, res: response }) => {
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

const app = express();

server.applyMiddleware({
  app,
  cors: {
    origin: 'http://localhost:3000',
    credentials: true,
    allowedHeaders: ['Authorization', 'Origin', 'X-Requested-With', 'Content-Type', 'Accept'],
  },
});


app.listen({ port: 4000 }, () => console.log(`Server ready at http://localhost:4000${server.graphqlPath}`));
