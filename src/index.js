const express = require('express');
const { applyMiddleware } = require('graphql-middleware');
const { makeExecutableSchema } = require('graphql-tools');
const { ApolloServer } = require('apollo-server-express');
const { importSchema } = require('graphql-import');
const path = require('path');
const { Prisma } = require('prisma-binding');
const Email = require('email-templates');
const { graphqlAuthenticationConfig } = require('graphql-authentication');
const { GraphqlAuthenticationPrismaAdapter } = require('graphql-authentication-prisma');
const postmark = require('postmark');
const nodemailer = require('nodemailer');
const postmarkTransport = require('nodemailer-postmark-transport');

const { getSettings } = require('./utils.js');
const { generatePermissionsMiddleware, getUser } = require('./permissions');
const { resolvers } = require('./resolvers');

const settings = getSettings();

const postmarkTransporter = nodemailer.createTransport(postmarkTransport({
  auth: {
    apiKey: settings.postmarkApiToken,
  },
}));

const mailer = new Email({
  message: {
    from: 'noland@advancedwebapps.ca',
  },
  send: false,
  transport: postmarkTransporter,
  views: {
    root: `${__dirname}/emails`,
  },
});

const db = new Prisma({
  typeDefs: 'src/generated/prisma.graphql',
  endpoint: 'http://localhost:4466/powtown-graphql-api/v1',
});

const graphqlAuthentication = graphqlAuthenticationConfig({
  adapter: new GraphqlAuthenticationPrismaAdapter(),
  secret: settings.jwtAuthSecret,
  mailer,
  tokenExchangeScheme: 'cookie', // vs 'header'
  tokenCookieName: 'lapki_auth_token',
  mailAppUrl: settings.rootUrl,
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
    origin: settings.origin,
    credentials: true,
    allowedHeaders: ['Authorization', 'Origin', 'X-Requested-With', 'Content-Type', 'Accept'],
  },
});


app.listen({ port: 4000 }, () => console.log(`Server ready at http://localhost:4000${server.graphqlPath}`));
